"""How far ahead could the threshold GLM have seen each held-out event?

Re-runs the model (trained without the holdouts) on the weather and demand *forecasts* that existed N days before
each hour: Open-Meteo's archived earlier model runs (previous_dayN) and NYISO's archived load forecasts (isolf,
issued daily for that day plus 5 more). Past NYISO's horizon, demand is estimated from the forecast weather, the same
way the live site does it.
"""
import io
import json
import os
import sys
import urllib.request
import zipfile

import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression, PoissonRegressor

sys.path.insert(0, os.path.dirname(__file__))
from data import FEATURES, TZ, hinge_features  # noqa: E402

OUT = os.path.join(os.path.dirname(__file__), "out")
CACHE = os.path.join(OUT, "cache")
os.makedirs(CACHE, exist_ok=True)
UA = {"User-Agent": "powerback-model/1.0"}
LEADS = list(range(0, 8))


def get(url, name):
    p = os.path.join(CACHE, name)
    if not os.path.exists(p):
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
            open(p, "wb").write(r.read())
    return open(p, "rb").read()


# ---------- training (same split as train.py) ----------
df = pd.read_pickle(os.path.join(OUT, "hourly.pkl"))
okdf = df[df.ok]
loc = okdf.index.tz_convert(TZ)
HOLD = {"windstorm": ("2026-11-24", "2026-11-29"), "heatwave": ("2026-07-01", "2026-07-08")}
inm = lambda a, b, L=loc: (L >= pd.Timestamp(a, tz=TZ)) & (L < pd.Timestamp(b, tz=TZ))
train = ~(inm(*HOLD["windstorm"]) | inm(*HOLD["heatwave"]) | inm("2026-07-08", "2026-07-11"))
tr = okdf[train]

LOADF = ["load", "load_max24", "load_mean72", "load_hi72"]
BASE = ["temp", "feels", "temp_max24", "temp_mean72", "heat_dh72"]
Z = lambda d: np.column_stack([d[BASE], d[BASE] ** 2, np.eye(24)[d.hour.astype(int)], d.weekend])
imputers = {c: LinearRegression().fit(Z(tr[tr[c].notna()]), tr.loc[tr[c].notna(), c]) for c in LOADF}

def fill_load(X):
    X = X.copy()
    for c in LOADF:
        m = X[c].isna()
        if m.any():
            X.loc[m, c] = imputers[c].predict(Z(X[m]))
    return X

glm = PoissonRegressor(alpha=0.01, max_iter=5000).fit(hinge_features(fill_load(tr[FEATURES])), tr.n)

# ---------- archived forecasts ----------
VARS = {"temperature_2m": "temp", "apparent_temperature": "feels", "precipitation": "precip", "snowfall": "snow", "wind_gusts_10m": "gust"}


def openmeteo_prev(start, end):
    hourly = ",".join(f"{v}_previous_day{n}" if n else v for v in VARS for n in LEADS)
    url = (f"https://previous-runs-api.open-meteo.com/v1/forecast?latitude=40.78&longitude=-73.97&hourly={hourly}"
           f"&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=GMT&start_date={start}&end_date={end}")
    d = json.loads(get(url, f"om_{start}_{end}.json"))
    t = pd.to_datetime(d["hourly"]["time"]).tz_localize("UTC")
    out = {}
    for n in LEADS:
        out[n] = pd.DataFrame({VARS[v]: d["hourly"][f"{v}_previous_day{n}" if n else v] for v in VARS}, index=t).astype(float)
    return out


def isolf_month(yyyymm):
    raw = get(f"http://mis.nyiso.com/public/csv/isolf/{yyyymm}01isolf_csv.zip", f"isolf_{yyyymm}.zip")
    z = zipfile.ZipFile(io.BytesIO(raw))
    rows = []
    for name in z.namelist():
        issued = pd.Timestamp(name[:8])
        f = pd.read_csv(z.open(name))
        ts = pd.to_datetime(f["Time Stamp"], format="%m/%d/%Y %H:%M").dt.tz_localize(TZ, ambiguous="NaT", nonexistent="NaT")
        rows.append(pd.DataFrame({"issued": issued.date(), "ts": ts, "mw": f["N.Y.C."]}))
    return pd.concat(rows).dropna()


def features_at_lead(wx, load_fc, lead, index):
    """Same features as data.py, built from a lead-N forecast series."""
    w = wx[lead].copy()
    w.index = w.index.floor("h")
    f = pd.DataFrame(index=w.index)
    for c in ["temp", "feels", "precip", "snow", "gust"]:
        f[c] = w[c]
    r = lambda s, n, fn: getattr(s.rolling(n, min_periods=max(1, n // 2)), fn)()
    f["temp_max24"], f["temp_min24"], f["temp_mean72"] = r(w.temp, 24, "max"), r(w.temp, 24, "min"), r(w.temp, 72, "mean")
    f["heat_dh72"], f["heat_dh24"] = r((w.temp - 80).clip(lower=0), 72, "sum"), r((w.temp - 80).clip(lower=0), 24, "sum")
    f["cold_dh72"] = r((32 - w.temp).clip(lower=0), 72, "sum")
    f["precip_3h"], f["precip_24h"], f["precip_72h"] = r(w.precip, 3, "sum"), r(w.precip, 24, "sum"), r(w.precip, 72, "sum")
    f["snow_24h"], f["snow_72h"] = r(w.snow, 24, "sum"), r(w.snow, 72, "sum")
    f["gust_max3"], f["gust_max24"] = r(w.gust, 3, "max"), r(w.gust, 24, "max")
    # Demand: the NYISO forecast issued `lead` days before each hour's local date, if NYISO's horizon reaches it.
    L = pd.Series(np.nan, index=f.index)
    if lead <= 5:
        local_day = f.index.tz_convert(TZ).date
        want = pd.Series([d - pd.Timedelta(days=lead) for d in pd.to_datetime(local_day)], index=f.index).dt.date
        lf = load_fc.assign(h=load_fc.ts.dt.tz_convert("UTC")).set_index(["issued", "h"]).mw
        lf = lf[~lf.index.duplicated()]
        L = pd.Series([lf.get((i, t), np.nan) for i, t in zip(want, f.index)], index=f.index)
    f["load"] = L
    f["load_max24"], f["load_mean72"] = r(L, 24, "max"), r(L, 72, "mean")
    f["load_hi72"] = r((L - 9000).clip(lower=0), 72, "sum")
    f = f.reindex(index)
    loc = f.index.tz_convert(TZ)
    f["hour"], f["dow"], f["weekend"] = loc.hour, loc.day_of_week, (loc.day_of_week >= 5).astype(int)
    for c in ["temp", "feels", "precip", "snow", "gust"]:
        f[c] = f[c].interpolate(limit=6)
    W = [c for c in FEATURES if not c.startswith("load")]
    out = f[FEATURES].copy()
    out.loc[out[W].isna().any(axis=1), LOADF] = 0  # rows with missing weather get dropped later; keep the imputer happy
    out = fill_load(out.fillna({c: out[c].median() for c in W}) if False else out.dropna(subset=W).pipe(lambda x: x)).reindex(index)
    return out


results = {}
for name, (a, b) in HOLD.items():
    s = (pd.Timestamp(a) - pd.Timedelta(days=4)).strftime("%Y-%m-%d")
    e = (pd.Timestamp(b) - pd.Timedelta(days=1)).strftime("%Y-%m-%d")
    wx = openmeteo_prev(s, e)
    months = sorted({s[:7].replace("-", ""), e[:7].replace("-", ""), (pd.Timestamp(s) - pd.Timedelta(days=6)).strftime("%Y%m")})
    load_fc = pd.concat([isolf_month(m) for m in months])
    m = inm(a, b)
    idx, actual = okdf.index[m], okdf.n[m]
    days = pd.Series(idx.tz_convert(TZ).date, index=idx)
    res = {"actual": actual.groupby(days).sum().astype(int).to_dict()}
    # What the same model says with the weather that actually happened (lead 0 = observed, not forecast).
    res["observed"] = pd.Series(glm.predict(hinge_features(fill_load(okdf.loc[m, FEATURES]))), index=idx).groupby(days).sum().round().to_dict()
    for lead in LEADS:
        X = features_at_lead(wx, load_fc, lead, idx)
        ok = X.notna().all(axis=1)
        p = pd.Series(np.nan, index=idx)
        p[ok] = glm.predict(hinge_features(X[ok]))
        res[f"lead{lead}"] = p.groupby(days).sum(min_count=1).round().to_dict()
        res[f"gust{lead}"] = X.gust_max24.groupby(days).max().round().to_dict()
        res[f"tmax{lead}"] = X.temp_max24.groupby(days).max().round().to_dict()
        res[f"load{lead}"] = X.load.groupby(days).max().round().to_dict()
    # The normal level: same model, same dates, typical weather = training median by hour of week.
    t = pd.DataFrame(res).fillna(-1)
    print("\n", name)
    print(t.to_string())
    results[name] = {k: {str(d): v for d, v in col.items()} for k, col in res.items()}
json.dump(results, open(os.path.join(OUT, "backtest.json"), "w"), indent=1, default=float)

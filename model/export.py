"""Export everything the site needs to run the threshold GLM forecast into data/model/outage-model.json.

Run after data.py, train.py, backtest.py and spatial.py:
  model/.venv/bin/python model/export.py
"""
import json
import os
import sys
from datetime import datetime, timezone

import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression, PoissonRegressor

sys.path.insert(0, os.path.dirname(__file__))
from data import FEATURES, TZ, hinge_features  # noqa: E402

HERE = os.path.dirname(__file__)
OUT = os.path.join(HERE, "out")
DEST = os.path.join(HERE, "..", "data", "model", "outage-model.json")

df = pd.read_pickle(os.path.join(OUT, "hourly.pkl"))
df = df[df.ok]
loc = df.index.tz_convert(TZ)
day = pd.Series(loc.date, index=df.index)
glm = json.load(open(os.path.join(OUT, "glm_full.json")))

# Demand stand-in past NYISO's forecast horizon (and for its archive gaps): linear in weather and hour.
LOADF = ["load", "load_max24", "load_mean72", "load_hi72"]
BASE = ["temp", "feels", "temp_max24", "temp_mean72", "heat_dh72"]
Z = lambda d: np.column_stack([d[BASE], d[BASE] ** 2, np.eye(24)[d.hour.astype(int)], d.weekend])
impute = {}
for c in LOADF:
    ok = df[c].notna()
    m = LinearRegression().fit(Z(df[ok]), df.loc[ok, c])
    impute[c] = {"intercept": float(m.intercept_), "lin": m.coef_[:5].tolist(), "sq": m.coef_[5:10].tolist(), "hour": m.coef_[10:34].tolist(), "weekend": float(m.coef_[34])}

def fill(X):
    X = X.copy()
    for c in LOADF:
        mm = X[c].isna()
        if mm.any():
            fit = LinearRegression().fit(Z(df[df[c].notna()]), df.loc[df[c].notna(), c])
            X.loc[mm, c] = fit.predict(Z(X[mm]))
    return X

# Out-of-sample daily error: leave-one-month-out refits of the same GLM.
H = hinge_features(fill(df[FEATURES]))
cols = list(glm["coef"])
months = loc.month
cvp = pd.Series(np.nan, index=df.index)
for mo in sorted(set(months)):
    a, b = months != mo, months == mo
    g = PoissonRegressor(alpha=glm["alpha"], max_iter=5000).fit(H[a][cols], df.n[a])
    cvp[b] = g.predict(H[b][cols])
daily = pd.DataFrame({"actual": df.n.groupby(day).sum(), "pred": cvp.groupby(day).sum()})
daily = daily[(daily.index > daily.index.min()) & (daily.index < daily.index.max())]
ratio = np.log((daily.actual + 1) / (daily.pred + 1))
q = {k: float(np.exp(ratio.quantile(v))) for k, v in {"p10": 0.1, "p25": 0.25, "p50": 0.5, "p75": 0.75, "p90": 0.9}.items()}
within80 = float(((ratio >= np.log(q["p10"])) & (ratio <= np.log(q["p90"]))).mean())
normal_day = float(daily.actual.median())
dow = pd.Series(pd.to_datetime(daily.index).dayofweek, index=daily.index)
normal_by_dow = [float(daily.actual[dow == d].median()) for d in range(7)]  # Mon..Sun
thr = 2 * normal_day
hi, flag = daily.actual >= thr, daily.pred >= thr
skill = {"threshold": thr, "elevated_days": int(hi.sum()), "caught": int((hi & flag).sum()), "false_alarms": int((flag & ~hi).sum()),
         "days": int(len(daily)), "spearman": float(daily.actual.rank().corr(daily.pred.rank()))}
print("band", {k: round(v, 2) for k, v in q.items()}, "within80", round(within80, 2), "skill", skill)

areas = json.load(open(os.path.join(OUT, "area_shares.json")))
bt = json.load(open(os.path.join(OUT, "backtest.json")))
res = pd.read_pickle(os.path.join(OUT, "results.pkl"))["res"]

model = {
    "version": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
    "trained": {"hours": glm["trained_hours"], "through": glm["trained_through"], "from": str(df.index.min())},
    "glm": {"intercept": glm["intercept"], "coef": glm["coef"]},
    "impute": impute,
    "band": q, "within80": within80, "normal_day": normal_day, "normal_by_dow": normal_by_dow, "skill": skill,
    "areas": {"keys": areas["areas"], "regimes": areas["regimes"], "groups": areas["groups"], "shares": areas["shares"], "eval": areas["eval"]},
    "backtest": bt,
    "holdout": res[res.model.str.contains("GLM")][["set", "actual", "predicted", "ratio", "daily_r"]].to_dict("records"),
}
os.makedirs(os.path.dirname(DEST), exist_ok=True)
json.dump(model, open(DEST, "w"), separators=(",", ":"))
print("wrote", DEST, os.path.getsize(DEST), "bytes")

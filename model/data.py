"""Build the hourly modelling frame: Con Edison outages that started each hour, plus weather and demand features.

Everything is in New York local time. Features are exogenous only (no lagged outage counts), so the same model
can run on a weather and demand forecast.
"""
import os
import numpy as np
import pandas as pd
import psycopg

TZ = "America/New_York"


def db_url():
    url = os.environ.get("DATABASE_URL")
    if not url:
        env = os.path.join(os.path.dirname(__file__), "..", ".env")
        for line in open(env):
            if line.startswith("DATABASE_URL="):
                url = line.split("=", 1)[1].strip()
    return url


def load_raw():
    with psycopg.connect(db_url()) as c:
        snaps = pd.read_sql("SELECT generated_at FROM pb_snapshots WHERE utility='coned' ORDER BY 1", c)
        eps = pd.read_sql("SELECT first_seen, cust_peak FROM pb_episodes WHERE utility='coned'", c)
        wx = pd.read_sql("SELECT ts, temp_f, feels_f, precip_in, snow_in, gust_mph FROM pb_weather_hourly WHERE NOT forecast ORDER BY ts", c)
        load = pd.read_sql("SELECT ts, zone, mw FROM pb_load ORDER BY ts", c)
    return snaps, eps, wx, load


def hourly(snaps, eps, wx, load):
    first_snap = snaps.generated_at.min()
    # Outages already on the map at the first snapshot are backlog, not new starts.
    eps = eps[eps.first_seen > first_snap]
    start = (first_snap + pd.Timedelta(hours=6)).ceil("h")
    end = snaps.generated_at.max().floor("h")
    idx = pd.date_range(start, end, freq="h", inclusive="left")

    hour = lambda s: s.dt.floor("h")
    y = eps.groupby(hour(eps.first_seen)).agg(n=("cust_peak", "size"), cust=("cust_peak", "sum")).reindex(idx, fill_value=0)

    # Poller coverage: an hour with no snapshot, or the hour after a gap, can't be trusted (starts pile up).
    cov = snaps.groupby(hour(snaps.generated_at)).size().reindex(idx, fill_value=0)
    gap = snaps.generated_at.diff() > pd.Timedelta(minutes=60)
    after_gap = set(hour(snaps.generated_at[gap]))
    ok = (cov > 0) & ~pd.Series(idx.isin(list(after_gap)), index=idx)

    w = wx.set_index(hour(wx.ts)).drop(columns="ts")
    w = w[~w.index.duplicated()].reindex(pd.date_range(idx[0] - pd.Timedelta(days=4), idx[-1], freq="h"))
    w = w.interpolate(limit=3)
    L = load.assign(h=hour(load.ts)).pivot_table(index="h", columns="zone", values="mw").reindex(w.index)

    f = pd.DataFrame(index=w.index)
    f["temp"], f["feels"], f["precip"], f["snow"], f["gust"] = w.temp_f, w.feels_f, w.precip_in, w.snow_in, w.gust_mph
    r = lambda s, n, fn: getattr(s.rolling(n, min_periods=max(1, n // 2)), fn)()
    f["temp_max24"] = r(w.temp_f, 24, "max")
    f["temp_min24"] = r(w.temp_f, 24, "min")
    f["temp_mean72"] = r(w.temp_f, 72, "mean")
    f["heat_dh72"] = r((w.temp_f - 80).clip(lower=0), 72, "sum")  # degree-hours above 80F, last 3 days
    f["heat_dh24"] = r((w.temp_f - 80).clip(lower=0), 24, "sum")
    f["cold_dh72"] = r((32 - w.temp_f).clip(lower=0), 72, "sum")
    f["precip_3h"] = r(w.precip_in, 3, "sum")
    f["precip_24h"] = r(w.precip_in, 24, "sum")
    f["precip_72h"] = r(w.precip_in, 72, "sum")
    f["snow_24h"] = r(w.snow_in, 24, "sum")
    f["snow_72h"] = r(w.snow_in, 72, "sum")
    f["gust_max3"] = r(w.gust_mph, 3, "max")
    f["gust_max24"] = r(w.gust_mph, 24, "max")
    f["load"] = L.get("nyc")
    f["load_li"] = L.get("li")
    f["load_max24"] = r(f["load"], 24, "max")
    f["load_mean72"] = r(f["load"], 72, "mean")
    f["load_hi72"] = r((f["load"] - 9000).clip(lower=0), 72, "sum")  # MW-hours above 9 GW, last 3 days
    loc = f.index.tz_convert(TZ)
    f["hour"] = loc.hour
    f["dow"] = loc.dayofweek
    f["weekend"] = (loc.dayofweek >= 5).astype(int)
    f = f.reindex(idx)
    out = f.assign(n=y.n, cust=y.cust, ok=ok)
    out.index.name = "ts"
    return out


FEATURES = ["temp", "feels", "precip", "snow", "gust", "temp_max24", "temp_min24", "temp_mean72", "heat_dh72", "heat_dh24",
            "cold_dh72", "precip_3h", "precip_24h", "precip_72h", "snow_24h", "snow_72h", "gust_max3", "gust_max24",
            "load", "load_max24", "load_mean72", "load_hi72", "hour", "dow", "weekend"]

if __name__ == "__main__":
    df = hourly(*load_raw())
    os.makedirs(os.path.join(os.path.dirname(__file__), "out"), exist_ok=True)
    df.to_pickle(os.path.join(os.path.dirname(__file__), "out", "hourly.pkl"))
    print(df.shape, "ok hours", int(df.ok.sum()), "outages", int(df.n.sum()))
    print(df[FEATURES].isna().mean().round(3)[lambda s: s > 0])


def hinge_features(d):
    """Threshold terms for the Poisson GLM. Each is zero in mild weather and grows past a level where the grid
    starts to struggle, so the model extrapolates (exponentially, via the log link) beyond the training range."""
    h = lambda x: np.clip(x, 0, None)
    X = pd.DataFrame({
        "load_k": (d.load - 7000) / 1000,             # NYC demand, GW above 7
        "load_hi": h(d.load - 8500) / 1000,           # GW above 8.5
        "loadmax24_hi": h(d.load_max24 - 8500) / 1000,
        "load_hi72": d.load_hi72 / 1000,              # GW-hours above 9 GW, last 3 days
        "heat72": d.heat_dh72 / 100,                  # degree-hours above 80F, last 3 days (/100)
        "heat24": d.heat_dh24 / 100,
        "tmax_hi": h(d.temp_max24 - 85) / 10,
        "tmin_hi": h(d.temp_min24 - 70) / 5,          # warm nights: cables never cool down
        "cold72": d.cold_dh72 / 100,
        "gust3_hi": h(d.gust_max3 - 25) / 10,
        "gust24_hi": h(d.gust_max24 - 30) / 10,
        "rain3": np.log1p(d.precip_3h * 10), "rain24": np.log1p(d.precip_24h * 10), "rain72": np.log1p(d.precip_72h * 10),
        "snow24": np.log1p(d.snow_24h * 10), "snow72": np.log1p(d.snow_72h * 10),
        "weekend": d.weekend,
    }, index=d.index)
    hours = pd.DataFrame(np.eye(24)[d.hour.astype(int)][:, 1:], index=d.index, columns=[f"h{i}" for i in range(1, 24)])
    return pd.concat([X, hours], axis=1)

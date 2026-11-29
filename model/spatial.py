"""Where outages land: each area's share of outages under each kind of weather.

The threshold GLM splits every hour's expected outages into a normal part plus extra from heat, wind, rain and
winter (by each group's share of the log-rate). Outages on a day are then a mixture of those regimes, and EM finds
each area's share within each regime, shrunk toward the area's overall share so small areas don't swing wildly.
A forecast for an area is sum over regimes of (expected outages from that regime) x (area's share in that regime).
"""
import json
import os
import sys

import numpy as np
import pandas as pd
import psycopg
from sklearn.linear_model import PoissonRegressor

sys.path.insert(0, os.path.dirname(__file__))
from data import FEATURES, TZ, db_url, hinge_features  # noqa: E402

OUT = os.path.join(os.path.dirname(__file__), "out")
GROUPS = {
    "demand": ["load_k", "load_hi", "loadmax24_hi", "load_hi72"],
    "heat": ["heat72", "heat24", "tmax_hi", "tmin_hi"],
    "wind": ["gust3_hi", "gust24_hi"],
    "rain": ["rain3", "rain24", "rain72"],
    "winter": ["snow24", "snow72", "cold72"],
}
REGIMES = ["normal"] + list(GROUPS)


def regime_split(X, coef, intercept):
    """Expected outages per hour, split into regimes. Returns DataFrame (hours x regimes) summing to the prediction."""
    c = pd.Series(coef)
    other = [k for k in X.columns if not any(k in g for g in GROUPS.values())]
    base = np.exp(intercept + X[other] @ c[other])
    logs = pd.DataFrame({g: X[cols] @ c[cols] for g, cols in GROUPS.items()})
    total = base * np.exp(logs.sum(axis=1))
    # load_k is negative below 7 GW; only extra above normal counts toward a regime.
    pos = logs.clip(lower=0)
    excess = (total - base).clip(lower=0)
    w = pos.div(pos.sum(axis=1).replace(0, np.nan), axis=0).fillna(0)
    out = w.mul(excess, axis=0)
    out.insert(0, "normal", np.minimum(base, total))
    return out


def area_key(r):
    if isinstance(r.cb, str) and r.cb:
        return f"cb:{r.cb}"
    if isinstance(r.town, str) and r.town:
        return f"town:{r.town}"
    return None


def fit_shares(counts, frac, prior, alpha=10.0, iters=200):
    """EM. counts: days x areas; frac: days x regimes (sums to 1). Returns regimes x areas shares."""
    A, R = counts.shape[1], frac.shape[1]
    s = np.tile(prior, (R, 1))
    Y, F = counts.values, frac.values
    for _ in range(iters):
        # responsibility of regime g for an outage in area a on day d
        num = F[:, :, None] * s[None, :, :]          # d x g x a
        resp = num / num.sum(axis=1, keepdims=True).clip(1e-12)
        mass = (resp * Y[:, None, :]).sum(axis=0)    # g x a
        s = (mass + alpha * prior[None, :]) / (mass.sum(axis=1, keepdims=True) + alpha)
    return pd.DataFrame(s, index=frac.columns, columns=counts.columns)


if __name__ == "__main__":
    df = pd.read_pickle(os.path.join(OUT, "hourly.pkl"))
    df = df[df.ok]
    loc = df.index.tz_convert(TZ)
    day = pd.Series(loc.date, index=df.index)
    inm = lambda a, b: (loc >= pd.Timestamp(a, tz=TZ)) & (loc < pd.Timestamp(b, tz=TZ))
    HOLD = {"windstorm": ("2026-11-24", "2026-11-29"), "heatwave": ("2026-07-01", "2026-07-08")}
    train = ~(inm(*HOLD["windstorm"]) | inm(*HOLD["heatwave"]) | inm("2026-07-08", "2026-07-11"))

    with psycopg.connect(db_url()) as c:
        eps = pd.read_sql("SELECT first_seen, cb, town FROM pb_episodes WHERE utility='coned' AND first_seen > '2026-02-23'", c)
    eps["area"] = [area_key(r) for r in eps.itertuples()]
    eps = eps.dropna(subset=["area"])
    eps["day"] = eps.first_seen.dt.tz_convert(TZ).dt.date
    counts_all = eps.groupby(["day", "area"]).size().unstack(fill_value=0)

    Xall = hinge_features(df[FEATURES].fillna(df[FEATURES].median()))

    def run(train_mask, coef, intercept):
        split = regime_split(Xall, coef, intercept)
        fr = split.groupby(day).sum()
        fr = fr.div(fr.sum(axis=1), axis=0)
        tdays = sorted(set(day[train_mask]))
        cnt = counts_all.reindex(tdays).fillna(0)
        prior = (cnt.sum() + 1) / (cnt.sum().sum() + cnt.shape[1])
        return fit_shares(cnt, fr.reindex(tdays), prior.values), fr, prior

    # Held-out version for evaluation (GLM and shares both trained without the holdouts).
    tr = df[train]
    Xtr = hinge_features(tr[FEATURES].fillna(df[FEATURES].median()))
    g = PoissonRegressor(alpha=0.01, max_iter=5000).fit(Xtr, tr.n)
    shares, fr, prior = run(train, dict(zip(Xtr.columns, g.coef_)), g.intercept_)
    print("training regime mix:", fr.reindex(sorted(set(day[train]))).mean().round(3).to_dict())

    evals = {}
    for name, (a, b) in HOLD.items():
        days = sorted(set(day[inm(a, b)]))
        actual = counts_all.reindex(days).fillna(0).sum()
        f = fr.reindex(days).mul(counts_all.reindex(days).fillna(0).sum(axis=1), axis=0).sum()  # outages by regime
        pred = (shares.mul(f, axis=0)).sum()
        base = prior * actual.sum()
        dev = lambda p: float(2 * np.sum(np.where(actual > 0, actual * np.log(actual / p), 0) - (actual - p)))
        top = lambda s: set(s.sort_values(ascending=False).index[:10])
        evals[name] = dict(regime_mix=(f / f.sum()).round(3).to_dict(),
                           r_model=float(np.corrcoef(actual, pred)[0, 1]), r_base=float(np.corrcoef(actual, base)[0, 1]),
                           dev_model=dev(pred), dev_base=dev(base),
                           top10_model=len(top(actual) & top(pred)), top10_base=len(top(actual) & top(base)),
                           top_actual=actual.sort_values(ascending=False).head(10).astype(int).to_dict(),
                           top_pred=pred.sort_values(ascending=False).head(10).round().to_dict())
        e = evals[name]
        print(f"\n{name}: mix {e['regime_mix']}\n  area correlation model {e['r_model']:.2f} vs overall-share baseline {e['r_base']:.2f};"
              f" deviance {e['dev_model']:.0f} vs {e['dev_base']:.0f}; top-10 overlap {e['top10_model']} vs {e['top10_base']}")
        print("  actual top:", e["top_actual"]); print("  pred top:  ", e["top_pred"])

    # Production version: everything, with the full-data GLM.
    gl = json.load(open(os.path.join(OUT, "glm_full.json")))
    full_shares, _, full_prior = run(pd.Series(True, index=df.index).values, gl["coef"], gl["intercept"])
    # How much each area leans toward each regime vs its normal share (for the "why" text).
    big = counts_all.sum()[lambda x: x >= 200].index
    lean = (full_shares[big] / full_shares.loc["normal", big]).round(2)
    print("\nmost wind-prone:", lean.loc["wind"].sort_values(ascending=False).head(8).to_dict())
    print("most heat-prone:", lean.loc["heat"].sort_values(ascending=False).head(8).to_dict())
    json.dump({"regimes": REGIMES, "groups": GROUPS, "areas": list(full_shares.columns),
               "shares": {r: [round(float(v), 6) for v in full_shares.loc[r]] for r in REGIMES},
               "eval": evals}, open(os.path.join(OUT, "area_shares.json"), "w"), indent=1)

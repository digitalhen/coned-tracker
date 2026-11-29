"""Train and evaluate hourly Con Edison outage-start models on weather and demand.

Holdouts (never seen in training or tuning):
  H1  Jul 1-7    heat wave (102F, record 10.5 GW demand) with thunderstorms: ~10,000 outages
  H2  Nov 24-28  wind and rain storm (58 mph gusts, 2.3 in rain)
Models: seasonal baseline (usual for the hour of week), Poisson GLM on splines, LightGBM (Poisson), and LightGBM
with linear leaves (can extrapolate beyond the hottest/busiest hours it was trained on).
"""
import json
import os
import sys
import warnings

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.linear_model import LinearRegression, PoissonRegressor
from sklearn.metrics import mean_poisson_deviance
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import OneHotEncoder, SplineTransformer, StandardScaler

sys.path.insert(0, os.path.dirname(__file__))
from data import FEATURES, TZ, hinge_features  # noqa: E402

warnings.filterwarnings("ignore")
OUT = os.path.join(os.path.dirname(__file__), "out")
df = pd.read_pickle(os.path.join(OUT, "hourly.pkl"))
df = df[df.ok]
loc = df.index.tz_convert(TZ)
day = pd.Series(loc.date, index=df.index)

HOLDOUTS = {
    "H1 Jul 1-7 heat wave + storms": ("2026-07-01", "2026-07-08"),
    "H2 Nov 24-28 wind/rain storm": ("2026-11-24", "2026-11-29"),
}
mask = {k: (loc >= pd.Timestamp(a, tz=TZ)) & (loc < pd.Timestamp(b, tz=TZ)) for k, (a, b) in HOLDOUTS.items()}
# Keep the 3 days after the heat wave out of training too: outages from that event were still being found.
buffer = (loc >= pd.Timestamp("2026-07-08", tz=TZ)) & (loc < pd.Timestamp("2026-07-11", tz=TZ))
train = ~np.logical_or.reduce(list(mask.values())) & ~buffer
tr = df[train]
print(f"train hours {len(tr)}  outages {int(tr.n.sum())}  | holdout hours " + ", ".join(f"{k.split()[0]} {int(m.sum())}h/{int(df.n[m].sum())}" for k, m in mask.items()))

CONT = [f for f in FEATURES if f not in ("hour", "dow", "weekend")]

# --- demand gaps (NYISO's Nov 1-17 archive is missing): impute for the GLM from weather and hour ---
LOADF = ["load", "load_max24", "load_mean72", "load_hi72"]
def impute_load(X, fit_on):
    X = X.copy()
    base = ["temp", "feels", "temp_max24", "temp_mean72", "heat_dh72"]
    Z = lambda d: np.column_stack([d[base], d[base] ** 2, pd.get_dummies(d.hour.astype("category").cat.set_categories(range(24))).values, d.weekend])
    for c in LOADF:
        ok = fit_on[c].notna()
        m = LinearRegression().fit(Z(fit_on[ok]), fit_on.loc[ok, c])
        miss = X[c].isna()
        if miss.any():
            X.loc[miss, c] = m.predict(Z(X[miss]))
    return X


def glm(alpha):
    return PoissonRegressor(alpha=alpha, max_iter=5000)


def lgbm(linear=False, **kw):
    p = dict(objective="poisson", learning_rate=0.03, n_estimators=600, num_leaves=15, min_child_samples=40,
             subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_lambda=1.0, verbose=-1, random_state=7)
    if linear:
        p.update(linear_tree=True, linear_lambda=1.0)
    p.update(kw)
    return lgb.LGBMRegressor(**p)


def baseline_fit(d):
    how = (d.index.tz_convert(TZ).dayofweek * 24 + d.index.tz_convert(TZ).hour)
    return d.n.groupby(how).mean()


def baseline_pred(table, d):
    how = (d.index.tz_convert(TZ).dayofweek * 24 + d.index.tz_convert(TZ).hour)
    return table.reindex(how).values


# --- tune on training data only: leave-one-month-out CV ---
months = tr.index.tz_convert(TZ).month
def cv(make, Xf):
    devs = []
    for m in sorted(set(months)):
        a, b = tr[months != m], tr[months == m]
        mod = make().fit(Xf(a, a), a.n)
        devs.append(mean_poisson_deviance(b.n, np.clip(mod.predict(Xf(b, a)), 1e-3, None)) * len(b))
    return sum(devs) / len(tr)

Xg = lambda d, fit: hinge_features(impute_load(d[FEATURES], fit[FEATURES]))
Xl = lambda d, fit: d[FEATURES]

grid = {}
for a in [1e-4, 1e-3, 1e-2, 0.1]:
    grid[("glm", a)] = cv(lambda: glm(a), Xg)
for nl, mcs in [(7, 60), (15, 40), (31, 20)]:
    grid[("lgbm", nl, mcs)] = cv(lambda: lgbm(num_leaves=nl, min_child_samples=mcs), Xl)
    grid[("lgbm_lin", nl, mcs)] = cv(lambda: lgbm(True, num_leaves=nl, min_child_samples=mcs), Xl)
for k, v in sorted(grid.items(), key=lambda x: x[1]):
    print("cv", k, round(v, 3))
best = lambda kind: min((k for k in grid if k[0] == kind), key=grid.get)
bg, bl, bll = best("glm"), best("lgbm"), best("lgbm_lin")

models = {
    "Usual for hour of week": None,
    "Poisson GLM (threshold terms)": glm(bg[1]).fit(Xg(tr, tr), tr.n),
    "LightGBM": lgbm(num_leaves=bl[1], min_child_samples=bl[2]).fit(tr[FEATURES], tr.n),
    "LightGBM, linear leaves": lgbm(True, num_leaves=bll[1], min_child_samples=bll[2]).fit(tr[FEATURES], tr.n),
}
base_table = baseline_fit(tr)

def predict(name, d):
    if name.startswith("Usual"):
        return baseline_pred(base_table, d)
    m = models[name]
    return np.clip(m.predict(Xg(d, tr) if "GLM" in name else d[FEATURES]), 1e-3, None)

NAMES = list(models)
pred = predict

rows, daily, hourly_out = [], {}, {}
for hk, m in list(mask.items()) + [("Training (in-sample)", train)]:
    d = df[m]
    hourly_out[hk] = pd.DataFrame({"actual": d.n}, index=d.index)
    for n in NAMES:
        p = pred(n, d)
        hourly_out[hk][n] = p
        a_day = d.n.groupby(day[m]).sum()
        p_day = pd.Series(p, index=d.index).groupby(day[m]).sum()
        daily[(hk, n)] = pd.DataFrame({"actual": a_day, "pred": p_day})
        rows.append(dict(set=hk, model=n, actual=int(d.n.sum()), predicted=int(round(p.sum())), ratio=round(p.sum() / d.n.sum(), 2),
                         hourly_dev=round(mean_poisson_deviance(d.n, p), 2), hourly_mae=round(float(np.abs(d.n - p).mean()), 2),
                         daily_mae=round(float((a_day - p_day).abs().mean()), 1),
                         daily_r=round(float(np.corrcoef(a_day, p_day)[0, 1]), 2) if len(a_day) > 2 else None,
                         hourly_r=round(float(np.corrcoef(d.n, p)[0, 1]), 2)))
res = pd.DataFrame(rows)
pd.set_option("display.width", 200)
print(res.to_string(index=False))
for hk in HOLDOUTS:
    print("\n", hk)
    print(pd.concat({n.split(" (")[0][:22]: daily[(hk, n)].pred.round() for n in NAMES} | {"ACTUAL": daily[(hk, NAMES[0])].actual}, axis=1).to_string())

# Feature importance (gain) and SHAP-style contributions on holdout peaks from the plain LightGBM.
imp = pd.Series(models["LightGBM"].booster_.feature_importance("gain"), index=FEATURES).sort_values(ascending=False)
imp = (imp / imp.sum()).round(3)
print("\nimportance\n", imp.head(12).to_string())
contrib = {}
for hk, m in mask.items():
    d = df[m]
    c = models["LightGBM"].predict(d[FEATURES], pred_contrib=True)
    contrib[hk] = pd.Series(c[:, :-1].mean(0), index=FEATURES).sort_values(key=abs, ascending=False).head(8).round(3).to_dict()
print(json.dumps(contrib, indent=1))

# Production model: the threshold GLM refit on every hour (holdouts included), exported as plain coefficients.
full = df
gl = glm(bg[1]).fit(Xg(full, full), full.n)
Xfull = Xg(full, full)
coef = dict(zip(Xfull.columns, map(float, gl.coef_)))
pfull = gl.predict(Xfull)
glm_coef = {"intercept": float(gl.intercept_), "coef": coef, "alpha": bg[1], "trained_hours": len(full), "trained_through": str(full.index.max()),
            "in_sample_ratio": float(pfull.sum() / full.n.sum())}
json.dump(glm_coef, open(os.path.join(OUT, "glm_full.json"), "w"), indent=1)
print("full-data GLM", {k: round(v, 3) for k, v in coef.items() if not k.startswith("h")})
held_glm = models["Poisson GLM (threshold terms)"]
glm_held_coef = dict(zip(Xg(tr, tr).columns, map(float, held_glm.coef_)))

pd.to_pickle(dict(glm_full=glm_coef, glm_held=glm_held_coef, res=res, daily=daily, hourly=hourly_out, imp=imp, contrib=contrib, cv=grid, best=dict(glm=bg, lgbm=bl, lgbm_lin=bll), holdouts=HOLDOUTS), os.path.join(OUT, "results.pkl"))
models["LightGBM, linear leaves"].booster_.save_model(os.path.join(OUT, "lgbm_linear.txt"))
models["LightGBM"].booster_.save_model(os.path.join(OUT, "lgbm.txt"))

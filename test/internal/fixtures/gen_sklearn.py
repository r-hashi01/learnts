"""Reference values for test/internal/*.test.ts, from scikit-learn 1.6.1 (numpy 2.0.2, scipy 1.13.1).

Regenerate: python -I gen_sklearn.py sklearn-1.6.1.json  (in a venv with those versions).
Logistic references use solver="newton-cholesky" with tol=1e-14 (the exact optimum of the same objective),
plus the default lbfgs answer (tol=1e-4) to document how far sklearn's default stops from the optimum.
"""
import json, sys, warnings
import numpy as np
from sklearn.linear_model import LinearRegression, Ridge, LogisticRegression

rng = np.random.default_rng(20261210)
out = {"versions": {}, "ls": [], "logit": []}
import sklearn, scipy
out["versions"] = {"sklearn": sklearn.__version__, "numpy": np.__version__, "scipy": scipy.__version__}

def r(a):
    return np.asarray(a, float).tolist()

def ls(name, X, y, fi=True, alphas=(1.0, 0.01)):
    lr = LinearRegression(fit_intercept=fi).fit(X, y)
    ridge = {str(a): {"coef": r(Ridge(alpha=a, fit_intercept=fi).fit(X, y).coef_),
                      "intercept": float(Ridge(alpha=a, fit_intercept=fi).fit(X, y).intercept_)} for a in alphas}
    out["ls"].append({"name": name, "X": r(X), "y": r(y), "fitIntercept": fi, "coef": r(lr.coef_),
                      "intercept": float(lr.intercept_), "rank": int(lr.rank_), "singular": r(lr.singular_), "ridge": ridge})

n, p = 40, 4
X = rng.normal(size=(n, p)); y = X @ rng.normal(size=p) + 0.5 * rng.normal(size=n) + 3
ls("well", X, y); ls("well-noint", X, y, fi=False)
ls("wide", rng.normal(size=(5, 8)), rng.normal(size=5))
ls("dupcol", np.column_stack([X, X[:, 1]]), y)
ls("constcol", np.column_stack([X, np.full(n, -2.5)]), y)
ls("scaled", X * np.array([1e5, 1e-4, 1.0, 1e3]) + np.array([0, 0, 1e6, 0]), y)

def logit(name, X, y, C=1.0, fi=True):
    kw = dict(fit_intercept=fi) | (dict(C=C) if C != "inf" else dict(penalty=None))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        ref = LogisticRegression(**kw, solver="newton-cholesky", tol=1e-14, max_iter=1000).fit(X, y)
        dflt = LogisticRegression(**kw).fit(X, y)
    out["logit"].append({"name": name, "X": r(X), "y": [int(v) for v in y], "C": C, "fitIntercept": fi,
                         "coef": r(ref.coef_), "intercept": r(ref.intercept_), "proba": r(ref.predict_proba(X)),
                         "lbfgsProba": r(dflt.predict_proba(X))})

n = 80
X = rng.normal(size=(n, 3))
yb = (X @ np.array([1.0, -1.5, 0.5]) + 0.2 + rng.logistic(size=n) > 0).astype(int)
ym = np.argmax(X @ rng.normal(size=(3, 3)) + rng.gumbel(size=(n, 3)), axis=1)
for C in (1.0, 0.1, "inf"):
    logit(f"binary C={C}", X, yb, C)
    logit(f"multi C={C}", X, ym, C)
logit("binary noint", X, yb, 1.0, fi=False)
logit("multi noint", X, ym, 1.0, fi=False)
Xs = X * np.array([1e4, 1e-3, 1.0]) + np.array([5e4, 0.0, -20.0])
logit("binary scaled", Xs, yb, 1.0)
logit("multi scaled", Xs, ym, 1.0)
json.dump(out, open(sys.argv[1], "w"), separators=(",", ":"))

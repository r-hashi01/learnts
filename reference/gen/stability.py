"""Stability fixtures: inputs where a naive implementation returns silently wrong numbers, and error fixtures.

Each case carries `accept`: the outcomes the test will accept (see reference/CRITERIA.md section 5):
  "defined"          -> returns the defined answer (the `defined` block) within the case tolerance; warnings allowed
  "warned"           -> returns with at least one FitWarning whose code is in `warnCodes`, and passes the weaker
                        `warned` check described by the case
  "numerical-error"  -> throws NumericalError
  "validation-error" -> throws ValidationError
"""
from __future__ import annotations

import math
import warnings

import numpy as np
from sklearn.datasets import load_iris
from sklearn.exceptions import ConvergenceWarning
from sklearn.linear_model import LinearRegression, LogisticRegression, Ridge
from sklearn.metrics import (accuracy_score, confusion_matrix, mean_squared_error, precision_score, r2_score)
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import MinMaxScaler, StandardScaler

from .common import (EPS, ls_diag, exact_mean_var, exact_min_norm_rows, exact_ridge, f64, frac_sqrt, frac_to_float,
                     lr_objective_grad, lr_optimum, lr_proba, lr_sensitivity, pack, top_two_gap)
from fractions import Fraction


def _sk_linear(X, y, fi, alpha=None):
    with warnings.catch_warnings(record=True) as w:
        warnings.simplefilter("always")
        try:
            m = (LinearRegression(fit_intercept=fi) if alpha is None else Ridge(alpha=alpha, fit_intercept=fi)).fit(X, y)
        except Exception as e:  # noqa: BLE001
            return {"raised": type(e).__name__}
    out = {"coef": m.coef_, "intercept": float(m.intercept_), "warnings": sorted({x.category.__name__ for x in w})}
    if alpha is None:
        out["rank"] = int(m.rank_)
    return out


def linear_cases() -> list:
    cases = []
    rng = np.random.RandomState(11)

    # wide, no intercept: exact minimum-norm solution
    X = rng.normal(size=(5, 10))
    y = rng.normal(size=5)
    mn = exact_min_norm_rows(X, y)
    cases.append({"id": "linreg-wide-no-intercept", "model": "LinearRegression", "params": {"fitIntercept": False}, "X": X, "y": y,
                  "accept": ["defined"], "defined": {"coef": mn, "intercept": 0.0, "rank": 5, "source": "exact min-norm (rational)"},
                  "sklearn": _sk_linear(X, y, False), "diag": ls_diag(X, y, mn, 0.0, False)})
    # wide, with intercept: sklearn min-norm (rank n-1 after centering)
    X = rng.normal(size=(6, 10))
    y = rng.normal(size=6)
    sk = _sk_linear(X, y, True)
    cases.append({"id": "linreg-wide-intercept", "model": "LinearRegression", "params": {}, "X": X, "y": y,
                  "accept": ["defined"], "defined": {"coef": sk["coef"], "intercept": sk["intercept"], "rank": 5, "source": "sklearn lstsq (well-conditioned range)"},
                  "sklearn": sk, "diag": ls_diag(X, y, sk["coef"], sk["intercept"], True)})
    # exactly duplicated column -> min-norm splits the weight equally
    X0 = rng.normal(size=(40, 2))
    y = X0 @ [2.0, -1.0] + 0.5 + 0.1 * rng.normal(size=40)
    b, c = exact_ridge(X0, y, 0.0, True)
    X = np.column_stack([X0[:, 0], X0[:, 1], X0[:, 0]])
    defined = [b[0] / 2, b[1], b[0] / 2]
    cases.append({"id": "linreg-duplicate-column", "model": "LinearRegression", "params": {}, "X": X, "y": y,
                  "accept": ["defined"], "defined": {"coef": defined, "intercept": c, "rank": 2, "source": "exact (rational) on reduced problem, min-norm split"},
                  "sklearn": _sk_linear(X, y, True), "diag": ls_diag(X, y, defined, c, True)})
    # constant column with intercept -> its coefficient is 0 (min-norm)
    X0 = rng.normal(size=(30, 2))
    y = X0 @ [1.0, 3.0] - 2.0 + 0.1 * rng.normal(size=30)
    b, c = exact_ridge(X0, y, 0.0, True)
    X = np.column_stack([X0[:, 0], np.full(30, 7.0), X0[:, 1]])
    defined = [b[0], 0.0, b[1]]
    cases.append({"id": "linreg-constant-column", "model": "LinearRegression", "params": {}, "X": X, "y": y,
                  "accept": ["defined"], "defined": {"coef": defined, "intercept": c, "rank": 2, "source": "exact (rational) on reduced problem"},
                  "sklearn": _sk_linear(X, y, True), "diag": ls_diag(X, y, defined, c, True)})
    # nearly collinear columns: kappa ~ 1e6 and ~ 1e10
    for tag, delta in [("1e-6", 1e-6), ("1e-10", 1e-10)]:
        X0 = rng.normal(size=(40, 2))
        X = np.column_stack([X0[:, 0], X0[:, 1], X0[:, 0] + delta * rng.normal(size=40)])
        y = X0 @ [1.0, -2.0] + 1.0 + 0.1 * rng.normal(size=40)
        b, c = exact_ridge(X, y, 0.0, True)
        cases.append({"id": f"linreg-near-collinear-{tag}", "model": "LinearRegression", "params": {}, "X": X, "y": y,
                      "accept": ["defined", "warned"], "warnCodes": ["ill-conditioned", "rank-deficient"],
                      "defined": {"coef": b, "intercept": c, "source": "exact (rational) least squares"},
                      "sklearn": _sk_linear(X, y, True), "diag": ls_diag(X, y, b, c, True)})
    # large offsets: well-posed after centering
    X = rng.normal(size=(50, 3)) + [1e8, -3e7, 5e6]
    y = (X - [1e8, -3e7, 5e6]) @ [1.0, 2.0, -0.5] + 1e3 + 0.1 * rng.normal(size=50)
    b, c = exact_ridge(X, y, 0.0, True)
    cases.append({"id": "linreg-large-offset", "model": "LinearRegression", "params": {}, "X": X, "y": y,
                  "accept": ["defined"], "defined": {"coef": b, "intercept": c, "source": "exact (rational) least squares"},
                  "sklearn": _sk_linear(X, y, True), "diag": ls_diag(X, y, b, c, True)})
    # huge and tiny magnitudes: squares overflow / underflow
    for tag, s in [("huge", 1e160), ("tiny", 1e-160)]:
        X = rng.normal(size=(30, 2)) * s
        y = X @ [0.5, -1.5] + s * (2.0 + 0.1 * rng.normal(size=30))
        b, c = exact_ridge(X, y, 0.0, True)
        cases.append({"id": f"linreg-{tag}-scale", "model": "LinearRegression", "params": {}, "X": X, "y": y,
                      "accept": ["defined", "numerical-error"], "defined": {"coef": b, "intercept": c, "source": "exact (rational) least squares"},
                      "sklearn": _sk_linear(X, y, True), "diag": ls_diag(X, y, b, c, True)})
    # a single sample
    X = np.array([[1.0, 2.0]])
    y = np.array([3.0])
    cases.append({"id": "linreg-single-sample", "model": "LinearRegression", "params": {}, "X": X, "y": y,
                  "accept": ["defined"], "defined": {"coef": [0.0, 0.0], "intercept": 3.0, "rank": 0, "source": "sklearn"},
                  "sklearn": _sk_linear(X, y, True), "diag": ls_diag(X, y, [0.0, 0.0], 3.0, True)})

    # ---------------- Ridge
    X = rng.normal(size=(8, 20))
    y = rng.normal(size=8)
    b, c = exact_ridge(X, y, 1.0, True)
    cases.append({"id": "ridge-wide", "model": "Ridge", "params": {"alpha": 1.0}, "X": X, "y": y, "accept": ["defined"],
                  "defined": {"coef": b, "intercept": c, "source": "exact (rational)"}, "sklearn": _sk_linear(X, y, True, 1.0),
                  "diag": ls_diag(X, y, b, c, True, 1.0)})
    X0 = rng.normal(size=(40, 2))
    y = X0 @ [2.0, -1.0] + 0.5 + 0.1 * rng.normal(size=40)
    X = np.column_stack([X0[:, 0], X0[:, 1], X0[:, 0]])
    b, c = exact_ridge(X, y, 1.0, True)
    cases.append({"id": "ridge-duplicate-column", "model": "Ridge", "params": {"alpha": 1.0}, "X": X, "y": y, "accept": ["defined"],
                  "defined": {"coef": b, "intercept": c, "source": "exact (rational)"}, "sklearn": _sk_linear(X, y, True, 1.0),
                  "diag": ls_diag(X, y, b, c, True, 1.0)})
    b0, c0 = exact_ridge(X0, y, 0.0, True)
    defined = [b0[0] / 2, b0[1], b0[0] / 2]
    cases.append({"id": "ridge-alpha0-singular", "model": "Ridge", "params": {"alpha": 0.0}, "X": X, "y": y,
                  "accept": ["defined", "warned", "numerical-error"], "warnCodes": ["rank-deficient", "ill-conditioned"],
                  "defined": {"coef": defined, "intercept": c0, "source": "exact min-norm (sklearn falls back to SVD)"},
                  "sklearn": _sk_linear(X, y, True, 0.0), "diag": ls_diag(X, y, defined, c0, True)})
    X0 = rng.normal(size=(40, 2))
    X = np.column_stack([X0[:, 0], X0[:, 1], X0[:, 0] + 1e-9 * rng.normal(size=40)])
    y = X0 @ [1.0, -2.0] + 1.0 + 0.1 * rng.normal(size=40)
    b, c = exact_ridge(X, y, 1e-12, True)
    cases.append({"id": "ridge-tiny-alpha-near-collinear", "model": "Ridge", "params": {"alpha": 1e-12}, "X": X, "y": y,
                  "accept": ["defined", "warned"], "warnCodes": ["ill-conditioned", "rank-deficient"],
                  "defined": {"coef": b, "intercept": c, "source": "exact (rational)"}, "sklearn": _sk_linear(X, y, True, 1e-12),
                  "diag": ls_diag(X, y, b, c, True, 1e-12)})
    X = rng.normal(size=(50, 3)) + [1e8, -3e7, 5e6]
    y = (X - [1e8, -3e7, 5e6]) @ [1.0, 2.0, -0.5] + 1e3 + 0.1 * rng.normal(size=50)
    b, c = exact_ridge(X, y, 1.0, True)
    cases.append({"id": "ridge-large-offset", "model": "Ridge", "params": {"alpha": 1.0}, "X": X, "y": y, "accept": ["defined"],
                  "defined": {"coef": b, "intercept": c, "source": "exact (rational)"}, "sklearn": _sk_linear(X, y, True, 1.0),
                  "diag": ls_diag(X, y, b, c, True, 1.0)})
    X = rng.normal(size=(30, 2)) * 1e160
    y = X @ [0.5, -1.5] + 1e160 * (2.0 + 0.1 * rng.normal(size=30))
    b, c = exact_ridge(X, y, 1.0, True)
    cases.append({"id": "ridge-huge-scale", "model": "Ridge", "params": {"alpha": 1.0}, "X": X, "y": y,
                  "accept": ["defined", "numerical-error"], "defined": {"coef": b, "intercept": c, "source": "exact (rational)"},
                  "sklearn": _sk_linear(X, y, True, 1.0), "diag": ls_diag(X, y, b, c, True, 1.0)})
    return cases


def _sk_logistic(params, X, y, tol=None, max_iter=None):
    pen = params.get("penalty", "l2")
    m = LogisticRegression(penalty=None if pen == "none" else "l2", C=params.get("C", 1.0), fit_intercept=params.get("fitIntercept", True),
                           max_iter=max_iter or params.get("maxIter", 100), tol=tol or params.get("tol", 1e-4))
    with warnings.catch_warnings(record=True) as w:
        warnings.simplefilter("always")
        m.fit(X, y)
    return m, any(issubclass(x.category, ConvergenceWarning) for x in w)


def _logistic_defined(params, X, y, XT):
    fi = params.get("fitIntercept", True)
    C = math.inf if params.get("penalty") == "none" else params.get("C", 1.0)
    skt, _ = _sk_logistic(params, X, y, tol=1e-12, max_iter=100000)
    classes = list(skt.classes_)
    yidx = np.searchsorted(skt.classes_, y)
    W, b, g = lr_optimum(X, yidx, len(classes), C, fi, skt.coef_.copy(), skt.intercept_.copy() if fi else None)
    assert g < 1e-11, g
    df, pp = lr_sensitivity(W, b, np.vstack([X, XT]), X, yidx, C, fi)
    Pte, Ptr = lr_proba(W, b, XT), lr_proba(W, b, X)
    return {"classes": classes, "probaTest": Pte, "probaTrain": Ptr,
            "predictTest": [classes[i] for i in np.argmax(Pte, 1)], "predictTrain": [classes[i] for i in np.argmax(Ptr, 1)],
            "topTwoGapTest": top_two_gap(Pte), "topTwoGapTrain": top_two_gap(Ptr), "gradInf": g,
            "sensitivity": {"decisionPerTol": df, "probaPerTol": pp}}


def logistic_cases() -> list:
    cases = []
    rng = np.random.RandomState(12)
    # perfectly separable, no penalty: no finite optimum
    X = rng.normal(size=(40, 2))
    y = (X[:, 0] + 0.5 * X[:, 1] > 0).astype(int)
    XT = rng.normal(size=(10, 2))
    sk, warned = _sk_logistic({"penalty": "none"}, X, y)
    cases.append({"id": "logreg-separable-penalty-none", "model": "LogisticRegression", "params": {"penalty": "none"}, "X": X, "y": list(y), "XTest": XT,
                  "accept": ["warned", "numerical-error"], "warnCodes": ["*"],
                  "sklearn": {"convergenceWarning": warned, "nIter": int(sk.n_iter_[0]), "coefNorm": float(np.linalg.norm(sk.coef_)),
                              "trainAccuracy": float(sk.score(X, y))}})
    # the same data with L2: well-posed
    cases.append({"id": "logreg-separable-l2", "model": "LogisticRegression", "params": {}, "X": X, "y": list(y), "XTest": XT,
                  "accept": ["defined"], "defined": _logistic_defined({}, X, y, XT)})
    # duplicated column with L2
    X0 = rng.normal(size=(80, 2))
    y = (X0 @ [1.0, -1.0] + 0.5 * rng.normal(size=80) > 0).astype(int)
    X = np.column_stack([X0[:, 0], X0[:, 1], X0[:, 0]])
    XT = np.column_stack([rng.normal(size=(10, 2)), np.zeros(10)])
    XT[:, 2] = XT[:, 0]
    cases.append({"id": "logreg-duplicate-column-l2", "model": "LogisticRegression", "params": {}, "X": X, "y": list(y), "XTest": XT,
                  "accept": ["defined"], "defined": _logistic_defined({}, X, y, XT)})
    # more features than samples, 3 classes
    X = rng.normal(size=(20, 50))
    y = rng.randint(0, 3, size=20)
    XT = rng.normal(size=(5, 50))
    cases.append({"id": "logreg-wide-multinomial-l2", "model": "LogisticRegression", "params": {}, "X": X, "y": list(y), "XTest": XT,
                  "accept": ["defined"], "defined": _logistic_defined({}, X, y, XT)})
    # constant feature
    X = np.column_stack([rng.normal(size=60), np.full(60, 4.0), rng.normal(size=60)])
    y = (X[:, 0] - X[:, 2] + 0.7 * rng.normal(size=60) > 0).astype(int)
    XT = np.column_stack([rng.normal(size=8), np.full(8, 4.0), rng.normal(size=8)])
    cases.append({"id": "logreg-constant-feature", "model": "LogisticRegression", "params": {}, "X": X, "y": list(y), "XTest": XT,
                  "accept": ["defined"], "defined": _logistic_defined({}, X, y, XT)})
    # extreme regularization strengths
    X = rng.normal(size=(100, 3))
    y = (X @ [1.0, 0.5, -1.0] + rng.normal(size=100) > 0.3).astype(int)
    XT = rng.normal(size=(10, 3))
    for tag, C in [("tiny-C", 1e-8), ("huge-C", 1e8)]:
        cases.append({"id": f"logreg-{tag}", "model": "LogisticRegression", "params": {"C": C}, "X": X, "y": list(y), "XTest": XT,
                      "accept": ["defined"], "defined": _logistic_defined({"C": C}, X, y, XT),
                      "sklearn": {"convergenceWarning": _sk_logistic({"C": C}, X, y)[1]}})
    # unscaled iris with default maxIter: sklearn 1.6.1 stops at 100 iterations with a ConvergenceWarning
    Xi, yi = load_iris(return_X_y=True)
    XT = Xi[::15] + 0.05
    sk, warned = _sk_logistic({}, Xi, yi)
    cases.append({"id": "logreg-iris-unscaled-default-maxiter", "model": "LogisticRegression", "params": {}, "X": Xi, "y": list(yi), "XTest": XT,
                  "accept": ["defined", "warned"], "warnCodes": ["convergence"], "defined": _logistic_defined({}, Xi, yi, XT),
                  "sklearn": {"convergenceWarning": warned, "nIter": int(sk.n_iter_[0])}})
    # far-away query points: logits of order 1e4 (exp overflow in a naive sigmoid / softmax)
    Xb = rng.normal(size=(100, 2))
    yb = (Xb[:, 0] - Xb[:, 1] + 0.3 * rng.normal(size=100) > 0).astype(int)
    far = np.array([[1e4, -1e4], [-1e4, 1e4], [3e4, 0.0], [0.0, 0.0]])
    cases.append({"id": "logreg-extreme-logits-binary", "model": "LogisticRegression", "params": {}, "X": Xb, "y": list(yb), "XTest": far,
                  "accept": ["defined"], "defined": _logistic_defined({}, Xb, yb, far), "check": "extreme-logits"})
    Xs = (Xi - Xi.mean(0)) / Xi.std(0)
    far = np.array([[1e3, 0, 0, 0], [0, 0, -1e3, -1e3], [0, 0, 1e3, 1e3], [0.0, 0.0, 0.0, 0.0]])
    cases.append({"id": "logreg-extreme-logits-multinomial", "model": "LogisticRegression", "params": {}, "X": Xs, "y": list(yi), "XTest": far,
                  "accept": ["defined"], "defined": _logistic_defined({}, Xs, yi, far), "check": "extreme-logits"})
    return cases


def _exact_standardize(X):
    n, d = X.shape
    mean, var, scale, Z = [], [], [], [[None] * d for _ in range(n)]
    for j in range(d):
        m, v = exact_mean_var(X[:, j])
        mean.append(frac_to_float(m))
        var.append(frac_to_float(v))
        s = frac_sqrt(v)
        scale.append(s)
        for i in range(n):
            Z[i][j] = float((Fraction(float(X[i, j])) - m) / Fraction(s)) if s > 0 else 0.0
    return mean, var, scale, Z


def scaler_cases() -> list:
    cases = []
    rng = np.random.RandomState(13)
    n = 100
    X = np.column_stack([1e9 + rng.normal(size=n), -1e12 + 10 * rng.normal(size=n), rng.normal(size=n)])
    mean, var, scale, Z = _exact_standardize(X)
    sk = StandardScaler().fit(X)
    cases.append({"id": "standard-large-offset", "model": "StandardScaler", "params": {}, "X": X, "accept": ["defined"],
                  "defined": {"mean": mean, "variance": var, "scale": scale, "transformTrain": Z, "source": "exact (rational)"},
                  "sklearn": {"mean": sk.mean_, "variance": sk.var_, "scale": sk.scale_}})
    X = np.column_stack([1.0 + EPS * rng.randint(0, 3, size=50), rng.normal(size=50)])
    sk = StandardScaler().fit(X)
    assert sk.scale_[0] == 1.0
    cases.append({"id": "standard-near-constant", "model": "StandardScaler", "params": {}, "X": X, "accept": ["defined"],
                  "defined": {"mean": sk.mean_, "variance": sk.var_, "scale": sk.scale_, "transformTrain": sk.transform(X),
                              "source": "sklearn (ulp-level spread is treated as a constant feature: scale 1)"},
                  "sklearn": {"mean": sk.mean_, "variance": sk.var_, "scale": sk.scale_}})
    X = np.array([[3.0, -1.5, 1e300]])
    sk = StandardScaler().fit(X)
    cases.append({"id": "standard-single-sample", "model": "StandardScaler", "params": {}, "X": X, "accept": ["defined"],
                  "defined": {"mean": sk.mean_, "variance": sk.var_, "scale": sk.scale_, "transformTrain": sk.transform(X), "source": "sklearn"},
                  "sklearn": {"mean": sk.mean_, "variance": sk.var_, "scale": sk.scale_}})
    X = np.array([[-1e170, 1.0], [1e170, 2.0], [0.0, 3.0], [5e169, 4.0]])
    mean, var, scale, Z = _exact_standardize(X)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        sk = StandardScaler().fit(X)
        skZ = sk.transform(X)
    cases.append({"id": "standard-huge-values", "model": "StandardScaler", "params": {}, "X": X, "accept": ["defined", "numerical-error"],
                  "defined": {"mean": mean, "variance": var, "scale": scale, "transformTrain": Z,
                              "source": "exact (rational); variance overflows to Infinity, which is its correctly rounded value"},
                  "sklearn": {"mean": sk.mean_, "variance": sk.var_, "scale": sk.scale_, "transformTrain": skZ, "note": "sklearn returns scale=inf and a zero column: silently wrong"}})
    X = np.array([[-3e-170, 1.0], [1e-170, 2.0], [2e-170, 3.0], [5e-170, 4.0]])
    mean, var, scale, Z = _exact_standardize(X)
    sk = StandardScaler().fit(X)
    cases.append({"id": "standard-tiny-values", "model": "StandardScaler", "params": {}, "X": X, "accept": ["defined", "sklearn", "numerical-error"],
                  "defined": {"mean": mean, "variance": var, "scale": scale, "transformTrain": Z, "source": "exact (rational)"},
                  "sklearn": {"mean": sk.mean_, "variance": sk.var_, "scale": sk.scale_, "transformTrain": sk.transform(X),
                              "note": "variance underflows to 0 so sklearn treats column 0 as constant (scale 1)"}})

    # NaN as missing value: sklearn ignores NaN in fit and keeps it in transform
    X = np.array([[1.0, np.nan], [2.0, 4.0], [np.nan, 6.0], [4.0, 9.0]])
    XT = np.array([[np.nan, 5.0], [3.0, np.nan]])
    sk = StandardScaler().fit(X)
    cases.append({"id": "standard-nan-as-missing", "model": "StandardScaler", "params": {}, "X": X, "XTest": XT, "accept": ["defined", "validation-error"],
                  "defined": {"mean": sk.mean_, "variance": sk.var_, "scale": sk.scale_, "transformTrain": sk.transform(X), "transformTest": sk.transform(XT),
                              "source": "sklearn (NaN ignored in fit, kept in transform)"}})
    sk = MinMaxScaler().fit(X)
    cases.append({"id": "minmax-nan-as-missing", "model": "MinMaxScaler", "params": {}, "X": X, "XTest": XT, "accept": ["defined", "validation-error"],
                  "defined": {"dataMin": sk.data_min_, "dataMax": sk.data_max_, "scale": sk.scale_, "min": sk.min_,
                              "transformTrain": sk.transform(X), "transformTest": sk.transform(XT), "source": "sklearn (NaN ignored in fit, kept in transform)"}})

    # MinMaxScaler
    X = np.array([[-1e308, 1.0], [1e308, 2.0], [0.0, 3.0], [5e307, 5.0]])
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        sk = MinMaxScaler().fit(X)
        skZ = sk.transform(X)
    Z = [[float((Fraction(float(X[i, j])) - Fraction(float(X[:, j].min()))) / (Fraction(float(X[:, j].max())) - Fraction(float(X[:, j].min()))))
          for j in range(2)] for i in range(4)]
    cases.append({"id": "minmax-huge-range", "model": "MinMaxScaler", "params": {}, "X": X, "accept": ["defined", "numerical-error"],
                  "defined": {"dataMin": X.min(0), "dataMax": X.max(0), "transformTrain": Z, "source": "exact (rational); dataRange overflows to Infinity"},
                  "sklearn": {"dataRange": sk.data_range_, "scale": sk.scale_, "transformTrain": skZ, "note": "sklearn returns scale 0 and a zero column: silently wrong"}})
    X = np.column_stack([1.0 + EPS * np.array([0, 1, 2, 3, 1.0]), [1.0, 2.0, 3.0, 4.0, 5.0]])
    sk = MinMaxScaler().fit(X)
    cases.append({"id": "minmax-ulp-range", "model": "MinMaxScaler", "params": {}, "X": X, "accept": ["defined"],
                  "defined": {"dataMin": sk.data_min_, "dataMax": sk.data_max_, "scale": sk.scale_, "min": sk.min_, "transformTrain": sk.transform(X),
                              "source": "sklearn (data range < 10 eps is treated as zero: scale = featureRange width)"},
                  "sklearn": {"scale": sk.scale_}})
    X = np.column_stack([1e9 + rng.uniform(size=30), rng.uniform(size=30)])
    lo = [Fraction(float(v)) for v in X.min(0)]
    hi = [Fraction(float(v)) for v in X.max(0)]
    Z = [[float((Fraction(float(X[i, j])) - lo[j]) / (hi[j] - lo[j])) for j in range(2)] for i in range(30)]
    sk = MinMaxScaler().fit(X)
    cases.append({"id": "minmax-large-offset", "model": "MinMaxScaler", "params": {}, "X": X, "accept": ["defined"],
                  "defined": {"dataMin": X.min(0), "dataMax": X.max(0), "transformTrain": Z, "source": "exact (rational)"},
                  "sklearn": {"scale": sk.scale_, "min": sk.min_, "transformTrain": sk.transform(X)}})
    return cases


def metric_cases() -> list:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        r2_single = r2_score([1.0], [2.0])
    return [{"id": "r2-single-sample", "fn": "r2Score", "yTrue": [1.0], "yPred": [2.0], "accept": ["defined", "validation-error"],
             "defined": {"value": r2_single, "source": "sklearn returns NaN with UndefinedMetricWarning"}}]


def stability() -> dict:
    return {"cases": linear_cases() + logistic_cases() + scaler_cases() + metric_cases()}


# ------------------------------------------------------------------------------------------------ errors
def _raises(f) -> str | None:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        try:
            f()
        except Exception as e:  # noqa: BLE001
            return type(e).__name__
    return None


ACCEPTED_BY_SKLEARN: list = []


def errors() -> dict:
    nan, inf = float("nan"), float("inf")
    X = [[1.0, 2.0], [3.0, 4.0], [5.0, 7.0]]
    y = [1.0, 2.0, 4.0]
    lab = [0, 1, 1]
    E = []
    ACCEPTED_BY_SKLEARN.clear()

    def add(id_, op, args, sk_call):
        name = _raises(sk_call)
        if name is None:
            ACCEPTED_BY_SKLEARN.append(id_)
            return
        E.append({"id": id_, "op": op, "args": args, "sklearnRaises": name})

    for mdl, ctor in [("StandardScaler", lambda: StandardScaler()), ("MinMaxScaler", lambda: MinMaxScaler()),
                      ("LinearRegression", None), ("Ridge", None), ("LogisticRegression", None)]:
        def fit(Xa, ya=None, mdl=mdl):
            if mdl in ("StandardScaler", "MinMaxScaler"):
                return (StandardScaler() if mdl == "StandardScaler" else MinMaxScaler()).fit(Xa)
            m = {"LinearRegression": LinearRegression(), "Ridge": Ridge(), "LogisticRegression": LogisticRegression()}[mdl]
            return m.fit(Xa, ya)
        yy = lab if mdl == "LogisticRegression" else y
        if mdl not in ("StandardScaler", "MinMaxScaler"):
            add(f"{mdl}-fit-nan", f"{mdl}.fit", {"X": [[1.0, nan], [3.0, 4.0], [5.0, 7.0]], "y": yy}, lambda: fit([[1.0, nan], [3.0, 4.0], [5.0, 7.0]], yy))
        add(f"{mdl}-fit-inf", f"{mdl}.fit", {"X": [[1.0, inf], [3.0, 4.0], [5.0, 7.0]], "y": yy}, lambda: fit([[1.0, inf], [3.0, 4.0], [5.0, 7.0]], yy))
        add(f"{mdl}-fit-empty", f"{mdl}.fit", {"X": [], "y": []}, lambda: fit(np.empty((0, 2)), []))
        add(f"{mdl}-fit-ragged", f"{mdl}.fit", {"X": [[1.0, 2.0], [3.0], [5.0, 7.0]], "y": yy}, lambda: fit([[1.0, 2.0], [3.0], [5.0, 7.0]], yy))
        add(f"{mdl}-fit-zero-features", f"{mdl}.fit", {"X": [[], [], []], "y": yy}, lambda: fit(np.empty((3, 0)), yy))
        add(f"{mdl}-predict-feature-mismatch", f"{mdl}.predict", {"X": X, "y": yy, "XTest": [[1.0, 2.0, 3.0]]},
            lambda: (fit(X, yy).predict if mdl not in ("StandardScaler", "MinMaxScaler") else fit(X).transform)([[1.0, 2.0, 3.0]]))
        if mdl not in ("StandardScaler", "MinMaxScaler"):
            add(f"{mdl}-fit-length-mismatch", f"{mdl}.fit", {"X": X, "y": yy[:2]}, lambda: fit(X, yy[:2]))
    add("LinearRegression-fit-y-nan", "LinearRegression.fit", {"X": X, "y": [1.0, nan, 2.0]}, lambda: LinearRegression().fit(X, [1.0, nan, 2.0]))
    add("Ridge-negative-alpha", "Ridge.fit", {"params": {"alpha": -1.0}, "X": X, "y": y}, lambda: Ridge(alpha=-1.0).fit(X, y))
    add("Ridge-nan-alpha", "Ridge.fit", {"params": {"alpha": nan}, "X": X, "y": y}, lambda: Ridge(alpha=nan).fit(X, y))
    add("LogisticRegression-single-class", "LogisticRegression.fit", {"X": X, "y": [1, 1, 1]}, lambda: LogisticRegression().fit(X, [1, 1, 1]))
    add("LogisticRegression-C-zero", "LogisticRegression.fit", {"params": {"C": 0.0}, "X": X, "y": lab}, lambda: LogisticRegression(C=0.0).fit(X, lab))
    add("LogisticRegression-C-negative", "LogisticRegression.fit", {"params": {"C": -1.0}, "X": X, "y": lab}, lambda: LogisticRegression(C=-1.0).fit(X, lab))
    add("LogisticRegression-tol-negative", "LogisticRegression.fit", {"params": {"tol": -1.0}, "X": X, "y": lab}, lambda: LogisticRegression(tol=-1.0).fit(X, lab))
    add("LogisticRegression-mixed-labels", "LogisticRegression.fit", {"X": X, "y": [0, "a", 0]}, lambda: LogisticRegression().fit(X, np.array([0, "a", 0], dtype=object)))
    add("MinMaxScaler-bad-range", "MinMaxScaler.fit", {"params": {"featureRange": [1.0, 0.0]}, "X": X}, lambda: MinMaxScaler(feature_range=(1.0, 0.0)).fit(X))
    # metrics
    add("mse-length-mismatch", "meanSquaredError", {"yTrue": [1.0, 2.0], "yPred": [1.0]}, lambda: mean_squared_error([1.0, 2.0], [1.0]))
    add("mse-empty", "meanSquaredError", {"yTrue": [], "yPred": []}, lambda: mean_squared_error([], []))
    add("mse-nan", "meanSquaredError", {"yTrue": [1.0, nan], "yPred": [1.0, 2.0]}, lambda: mean_squared_error([1.0, nan], [1.0, 2.0]))
    add("r2-length-mismatch", "r2Score", {"yTrue": [1.0, 2.0, 3.0], "yPred": [1.0, 2.0]}, lambda: r2_score([1.0, 2.0, 3.0], [1.0, 2.0]))
    add("mse-weight-length", "meanSquaredError", {"yTrue": [1.0, 2.0], "yPred": [1.0, 3.0], "options": {"sampleWeight": [1.0]}},
        lambda: mean_squared_error([1.0, 2.0], [1.0, 3.0], sample_weight=[1.0]))
    add("accuracy-length-mismatch", "accuracyScore", {"yTrue": [0, 1], "yPred": [0]}, lambda: accuracy_score([0, 1], [0]))
    # DESIGN.md rule (labels are never mixed); sklearn itself compares the mixed labels and returns 0.0
    E.append({"id": "accuracy-mixed-types", "op": "accuracyScore", "args": {"yTrue": [0, 1], "yPred": ["a", "b"]}, "sklearnRaises": None,
              "source": "DESIGN.md: labels are string | number, never mixed"})
    add("precision-binary-on-multiclass", "precisionScore", {"yTrue": [0, 1, 2], "yPred": [0, 1, 1]}, lambda: precision_score([0, 1, 2], [0, 1, 1]))
    add("precision-poslabel-absent", "precisionScore", {"yTrue": ["a", "b"], "yPred": ["a", "a"], "options": {"posLabel": "z"}},
        lambda: precision_score(["a", "b"], ["a", "a"], pos_label="z"))
    add("confusion-no-label-present", "confusionMatrix", {"yTrue": ["a", "b"], "yPred": ["a", "b"], "options": {"labels": ["x", "y"]}},
        lambda: confusion_matrix(["a", "b"], ["a", "b"], labels=["x", "y"]))
    add("confusion-empty-labels", "confusionMatrix", {"yTrue": ["a", "b"], "yPred": ["a", "b"], "options": {"labels": []}},
        lambda: confusion_matrix(["a", "b"], ["a", "b"], labels=[]))
    # splitting
    for id_, n, o, kw in [
        ("split-test-size-1.5", 10, {"testSize": 1.5}, {"test_size": 1.5}),
        ("split-test-size-0", 10, {"testSize": 0}, {"test_size": 0}),
        ("split-test-size-too-many", 10, {"testSize": 11}, {"test_size": 11}),
        ("split-sizes-sum-over-1", 10, {"testSize": 0.6, "trainSize": 0.6}, {"test_size": 0.6, "train_size": 0.6}),
        ("split-train-empty", 1, {}, {}),
        ("split-stratify-singleton-class", 6, {"stratify": [0, 0, 0, 1, 1, 2], "testSize": 0.5}, {"stratify": [0, 0, 0, 1, 1, 2], "test_size": 0.5}),
        ("split-stratify-test-smaller-than-classes", 9, {"stratify": [0, 0, 0, 1, 1, 1, 2, 2, 2], "testSize": 2}, {"stratify": [0, 0, 0, 1, 1, 1, 2, 2, 2], "test_size": 2}),
        ("split-stratify-with-shuffle-false", 6, {"stratify": [0, 0, 0, 1, 1, 1], "shuffle": False}, {"stratify": [0, 0, 0, 1, 1, 1], "shuffle": False}),
    ]:
        add(id_, "trainTestSplitIndices", {"n": n, "options": o}, lambda n=n, kw=kw: train_test_split(np.arange(n), random_state=0, **kw))
    assert not ACCEPTED_BY_SKLEARN, f"sklearn accepts: {ACCEPTED_BY_SKLEARN}"
    return {"errors": E}

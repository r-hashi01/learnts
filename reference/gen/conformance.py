"""Conformance fixtures: well-conditioned inputs where learnts must reproduce scikit-learn 1.6.1."""
from __future__ import annotations

import math
import warnings
import zlib

import numpy as np
from sklearn.datasets import load_breast_cancer, load_diabetes, load_iris
from sklearn.exceptions import ConvergenceWarning
from sklearn.linear_model import LinearRegression, LogisticRegression, Ridge
from sklearn.metrics import (accuracy_score, confusion_matrix, f1_score, mean_squared_error, precision_score,
                             r2_score, recall_score)
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import MinMaxScaler, StandardScaler

from .common import (ls_diag, exact_ridge, f64, lr_objective_grad, lr_optimum, lr_proba, lr_sensitivity, pack,
                     top_two_gap)


# ------------------------------------------------------------------------------------------ preprocessing
def preprocessing() -> dict:
    rng = np.random.RandomState(1)
    scale = np.array([1.0, 10.0, 0.01, 1000.0])
    shift = np.array([0.0, -50.0, 3.0, 1.0e4])
    X = rng.normal(size=(40, 4)) * scale + shift
    XT = rng.normal(size=(7, 4)) * scale * 2.5 + shift  # wider than the training range (exercises clip)
    Xconst = X.copy()
    Xconst[:, 2] = 3.25
    Xsmall = np.array([[0.0, 0.0], [0.0, 0.0], [1.0, 1.0], [1.0, 1.0]])  # sklearn docstring example
    XsmallT = np.array([[2.0, 2.0]])

    ss = []
    for name, Xtr, Xte, params in [
        ("default", X, XT, {}),
        ("withMean-false", X, XT, {"withMean": False}),
        ("withStd-false", X, XT, {"withStd": False}),
        ("both-false", X, XT, {"withMean": False, "withStd": False}),
        ("constant-column", Xconst, XT, {}),
        ("docstring-example", Xsmall, XsmallT, {}),
    ]:
        m = StandardScaler(with_mean=params.get("withMean", True), with_std=params.get("withStd", True)).fit(Xtr)
        Zte = m.transform(Xte)
        ss.append({
            "name": name, "params": params, "X": Xtr, "XTest": Xte,
            "expected": {
                "mean": m.mean_, "variance": m.var_, "scale": m.scale_, "nSamplesSeen": int(m.n_samples_seen_),
                "nFeaturesIn": int(m.n_features_in_),
                "transformTrain": m.transform(Xtr), "transformTest": Zte, "inverseTransformOfTransformTest": m.inverse_transform(Zte),
            },
        })

    mm = []
    for name, Xtr, Xte, params in [
        ("default", X, XT, {}),
        ("range-minus1-1", X, XT, {"featureRange": [-1.0, 1.0]}),
        ("range-2-5-clip", X, XT, {"featureRange": [2.0, 5.0], "clip": True}),
        ("constant-column", Xconst, XT, {}),
        ("docstring-example", np.array([[-1.0, 2.0], [-0.5, 6.0], [0.0, 10.0], [1.0, 18.0]]), np.array([[2.0, 2.0]]), {}),
    ]:
        fr = tuple(params.get("featureRange", [0.0, 1.0]))
        m = MinMaxScaler(feature_range=fr, clip=params.get("clip", False)).fit(Xtr)
        Zte = m.transform(Xte)
        mm.append({
            "name": name, "params": params, "X": Xtr, "XTest": Xte,
            "expected": {
                "dataMin": m.data_min_, "dataMax": m.data_max_, "dataRange": m.data_range_, "scale": m.scale_, "min": m.min_,
                "nSamplesSeen": int(m.n_samples_seen_), "nFeaturesIn": int(m.n_features_in_),
                "transformTrain": m.transform(Xtr), "transformTest": Zte, "inverseTransformOfTransformTest": m.inverse_transform(Zte),
            },
        })
    return {"standardScaler": ss, "minMaxScaler": mm}


# ------------------------------------------------------------------------------------------ linear models
def linear() -> dict:
    rng = np.random.RandomState(2)
    X = rng.normal(size=(50, 3)) * [1.0, 2.0, 0.5] + [0.5, -1.0, 2.0]
    beta = np.array([1.5, -2.0, 0.75])
    y = X @ beta + 2.0 + 0.1 * rng.normal(size=50)
    XT = rng.normal(size=(10, 3)) * [1.0, 2.0, 0.5] + [0.5, -1.0, 2.0]
    yT = XT @ beta + 2.0 + 0.1 * rng.normal(size=10)
    X1 = rng.uniform(-3, 3, size=(20, 1))
    y1 = 4.0 - 0.5 * X1[:, 0] + 0.2 * rng.normal(size=20)
    X1T = np.array([[-4.0], [0.0], [2.5]])
    y1T = 4.0 - 0.5 * X1T[:, 0]
    Xsq = rng.normal(size=(4, 3))
    ysq = rng.normal(size=4)
    Xd, yd = load_diabetes(return_X_y=True)
    Xd_tr, yd_tr, Xd_te, yd_te = Xd[:400], yd[:400], Xd[400:], yd[400:]

    data = {
        "random": (X, y, XT, yT),
        "single-feature": (X1, y1, X1T, y1T),
        "square-exact": (Xsq, ysq, XT[:, :3], yT),
        "diabetes": (Xd_tr, yd_tr, Xd_te, yd_te),
    }
    lin = []
    for name, (A, b, AT, bT), fi in [
        ("random", data["random"], True), ("random-no-intercept", data["random"], False),
        ("single-feature", data["single-feature"], True), ("square-exact", data["square-exact"], True),
        ("diabetes", data["diabetes"], True),
    ]:
        m = LinearRegression(fit_intercept=fi).fit(A, b)
        ex_coef, ex_icpt = exact_ridge(A, b, 0.0, fi)
        lin.append({
            "name": name, "params": {"fitIntercept": fi}, "X": A, "y": b, "XTest": AT, "yTest": bT,
            "expected": {
                "coef": m.coef_, "intercept": float(m.intercept_), "rank": int(m.rank_), "singularValues": m.singular_,
                "nFeaturesIn": int(m.n_features_in_), "predictTest": m.predict(AT), "predictTrain": m.predict(A),
                "scoreTrain": m.score(A, b), "scoreTest": m.score(AT, bT),
            },
            "exact": {"coef": ex_coef, "intercept": ex_icpt},
            "diag": ls_diag(A, b, ex_coef, ex_icpt, fi),
        })

    rid = []
    for name, (A, b, AT, bT), params in [
        ("random-default", data["random"], {}),
        ("random-alpha0.1-no-intercept", data["random"], {"alpha": 0.1, "fitIntercept": False}),
        ("random-alpha100", data["random"], {"alpha": 100.0}),
        ("single-feature-alpha3", data["single-feature"], {"alpha": 3.0}),
        ("diabetes-alpha0.01", data["diabetes"], {"alpha": 0.01}),
        ("square-alpha1e-3", data["square-exact"], {"alpha": 1e-3}),
    ]:
        alpha = params.get("alpha", 1.0)
        fi = params.get("fitIntercept", True)
        m = Ridge(alpha=alpha, fit_intercept=fi).fit(A, b)
        ex_coef, ex_icpt = exact_ridge(A, b, alpha, fi)
        rid.append({
            "name": name, "params": params, "X": A, "y": b, "XTest": AT, "yTest": bT,
            "expected": {
                "coef": m.coef_, "intercept": float(m.intercept_), "nFeaturesIn": int(m.n_features_in_),
                "predictTest": m.predict(AT), "predictTrain": m.predict(A), "scoreTrain": m.score(A, b), "scoreTest": m.score(AT, bT),
            },
            "exact": {"coef": ex_coef, "intercept": ex_icpt},
            "diag": ls_diag(A, b, ex_coef, ex_icpt, fi, alpha),
        })
    return {"linearRegression": lin, "ridge": rid}


# ------------------------------------------------------------------------------------- logistic regression
def _sk_lr(params: dict, tol: float | None = None, max_iter: int | None = None) -> LogisticRegression:
    pen = params.get("penalty", "l2")
    return LogisticRegression(
        penalty=None if pen == "none" else "l2", C=params.get("C", 1.0), fit_intercept=params.get("fitIntercept", True),
        max_iter=max_iter if max_iter is not None else params.get("maxIter", 100), tol=tol if tol is not None else params.get("tol", 1e-4),
    )


def _fit_capture(model, X, y):
    with warnings.catch_warnings(record=True) as w:
        warnings.simplefilter("always")
        model.fit(X, y)
    conv_warn = any(issubclass(x.category, ConvergenceWarning) for x in w)
    return model, conv_warn


def logistic_case(name, X, y, XT, params, *, require_default_converged=True) -> dict:
    X, XT = f64(X), f64(XT)
    fi = params.get("fitIntercept", True)
    C = math.inf if params.get("penalty") == "none" else params.get("C", 1.0)
    sk, warned = _fit_capture(_sk_lr(params), X, y)
    classes = list(sk.classes_)
    yidx = np.searchsorted(sk.classes_, y)
    Kc = len(classes)
    if require_default_converged:
        assert not warned, f"{name}: sklearn default fit did not converge"
    skt, warned_t = _fit_capture(_sk_lr(params, tol=1e-12, max_iter=100000), X, y)
    W0 = skt.coef_.copy()
    b0 = skt.intercept_.copy() if fi else np.zeros(W0.shape[0])
    W, b, g_opt = lr_optimum(X, yidx, Kc, C, fi, W0, b0)
    assert g_opt < 1e-12, f"{name}: optimum gradient {g_opt}"

    # sklearn's default solution measured with our objective: it must satisfy sklearn's own stopping rule
    Wsk = sk.coef_
    bsk = sk.intercept_ if fi else np.zeros(Wsk.shape[0])
    _, gW, gb = lr_objective_grad(Wsk, bsk, X, yidx, C, fi)
    g_sk = float(np.max(np.abs(pack(gW, gb, fi))))

    P_opt_te, P_opt_tr = lr_proba(W, b, XT), lr_proba(W, b, X)
    # cross-check the optimum against sklearn run to tol=1e-12 (it may stop earlier on its ftol rule):
    # the difference must be explained by sklearn's remaining gradient through the first-order sensitivity bound
    _, gWt, gbt = lr_objective_grad(skt.coef_, skt.intercept_ if fi else np.zeros(W.shape[0]), X, yidx, C, fi)
    g_skt = float(np.max(np.abs(pack(gWt, gbt, fi))))
    _, pp_chk = lr_sensitivity(W, b, XT, X, yidx, C, fi)
    assert g_skt < 1e-6, f"{name}: sklearn tight gradient {g_skt}"
    assert np.max(np.abs(P_opt_te - skt.predict_proba(XT))) <= 2 * pp_chk * g_skt + 1e-12, name
    Z = XT @ W.T + b[None, :]
    if Z.shape[1] > 1:
        Z = Z - Z.mean(axis=1, keepdims=True)
    df_per_tau, p_per_tau = lr_sensitivity(W, b, np.vstack([X, XT]), X, yidx, C, fi)

    # self-check points for the test-side objective/gradient implementation
    rng = np.random.RandomState(zlib.crc32(name.encode()))
    Wr = rng.normal(size=W.shape)
    br = rng.normal(size=W.shape[0]) if fi else np.zeros(W.shape[0])
    checks = []
    for Wc, bc in [(Wsk, bsk), (Wr, br)]:
        f, gW, gb = lr_objective_grad(Wc, bc, X, yidx, C, fi)
        checks.append({"coef": Wc, "intercept": bc, "objective": f, "gradCoef": gW, "gradIntercept": gb})

    sk_te = sk.predict_proba(XT)
    return {
        "name": name, "params": params, "X": X, "y": list(y), "XTest": XT,
        "classes": classes,
        "sklearnDefault": {
            "converged": not warned, "nIter": int(np.max(sk.n_iter_)), "gradInf": g_sk,
            "coef": sk.coef_, "intercept": sk.intercept_,
            "probaTest": sk_te, "probaTrain": sk.predict_proba(X), "logProbaTest": sk.predict_log_proba(XT),
            "decisionTest": sk.decision_function(XT), "predictTest": list(sk.predict(XT)), "predictTrain": list(sk.predict(X)),
            "scoreTrain": sk.score(X, y),
            "maxAbsProbaErrorVsOptimum": float(max(np.max(np.abs(sk_te - P_opt_te)), np.max(np.abs(sk.predict_proba(X) - P_opt_tr)))),
        },
        "optimum": {
            "coef": W, "intercept": b, "gradInf": g_opt,
            "probaTest": P_opt_te, "probaTrain": P_opt_tr,
            "decisionTestCentered": Z[:, 0] if Kc == 2 else Z,
            "predictTest": [classes[i] for i in np.argmax(P_opt_te, axis=1)],
            "predictTrain": [classes[i] for i in np.argmax(P_opt_tr, axis=1)],
            "topTwoGapTest": top_two_gap(P_opt_te), "topTwoGapTrain": top_two_gap(P_opt_tr),
        },
        "sensitivity": {"decisionPerTol": df_per_tau, "probaPerTol": p_per_tau},
        "objectiveChecks": checks,
    }


def logistic() -> dict:
    cases = []
    rng = np.random.RandomState(3)
    # binary, labels -1 / 1, standardized-ish features
    X = rng.normal(size=(120, 4))
    w = np.array([1.5, -1.0, 0.5, 0.0])
    p = 1.0 / (1.0 + np.exp(-(X @ w + 0.3)))
    yb = np.where(rng.uniform(size=120) < p, 1, -1)
    XT = rng.normal(size=(15, 4)) * 1.5
    cases.append(logistic_case("binary-pm1-C1", X, yb, XT, {}))
    ys = np.where(yb == 1, "yes", "no")
    cases.append(logistic_case("binary-strings-C0.1-no-intercept", X, ys, XT, {"C": 0.1, "fitIntercept": False}))
    cases.append(logistic_case("binary-penalty-none", X, yb, XT, {"penalty": "none"}))
    # iris, standardized, multinomial
    Xi, yi = load_iris(return_X_y=True)
    mu, sd = Xi.mean(0), Xi.std(0)
    Xs = (Xi - mu) / sd
    order = np.random.RandomState(4).permutation(150)
    tr, te = order[:120], order[120:]
    cases.append(logistic_case("iris-standardized-C1", Xs[tr], yi[tr], Xs[te], {}))
    # four string classes, C=10
    centers = np.array([[0, 0, 0], [2, 0, 1], [0, 2, -1], [1.5, 1.5, 1.5]], dtype=float)
    lab = np.array(["ant", "bee", "cat", "dog"])
    k = rng.randint(0, 4, size=160)
    X4 = centers[k] + rng.normal(size=(160, 3)) * 1.1
    XT4 = centers[rng.randint(0, 4, size=20)] + rng.normal(size=(20, 3)) * 1.1
    cases.append(logistic_case("four-strings-C10", X4, lab[k], XT4, {"C": 10.0}))
    cases.append(logistic_case("four-strings-penalty-none", X4, lab[k], XT4, {"penalty": "none"}))
    # breast cancer: standardized subset of 10 features, 200 train rows
    Xb, yb2 = load_breast_cancer(return_X_y=True)
    idx = np.random.RandomState(5).permutation(len(yb2))
    Xb = Xb[:, :10]
    tr, te = idx[:200], idx[200:240]
    mu, sd = Xb[tr].mean(0), Xb[tr].std(0)
    cases.append(logistic_case("breast-cancer-standardized-C0.5", (Xb[tr] - mu) / sd, yb2[tr], (Xb[te] - mu) / sd, {"C": 0.5}))
    return {"logisticRegression": cases}


# ------------------------------------------------------------------------------------------------ metrics
def _sk_prf_kwargs(o: dict) -> dict:
    kw = {}
    if "average" in o:
        kw["average"] = o["average"]
    if "labels" in o:
        kw["labels"] = o["labels"]
    if "posLabel" in o:
        kw["pos_label"] = o["posLabel"]
    if "zeroDivision" in o:
        kw["zero_division"] = np.nan if o["zeroDivision"] == "nan" else o["zeroDivision"]
    if "sampleWeight" in o:
        kw["sample_weight"] = o["sampleWeight"]
    return kw


def metrics() -> dict:
    rng = np.random.RandomState(6)
    out = []
    # regression
    yt = rng.normal(size=30) * 3 + 1
    yp = yt + rng.normal(size=30) * 0.7
    w = rng.uniform(0.5, 2.0, size=30)
    const = np.full(8, 2.5)
    for name, a, b, o in [
        ("mse-basic", yt, yp, {}), ("mse-weighted", yt, yp, {"sampleWeight": w}),
        ("mse-docstring", [3, -0.5, 2, 7], [2.5, 0.0, 2, 8], {}),
    ]:
        kw = {"sample_weight": o["sampleWeight"]} if "sampleWeight" in o else {}
        out.append({"name": name, "fn": "meanSquaredError", "yTrue": a, "yPred": b, "options": o, "expected": mean_squared_error(a, b, **kw)})
    for name, a, b, o in [
        ("r2-basic", yt, yp, {}), ("r2-weighted", yt, yp, {"sampleWeight": w}),
        ("r2-negative", yt, -yp, {}),
        ("r2-constant-true-perfect", const, const, {}), ("r2-constant-true-imperfect", const, const + [0, 0, 0, 0, 0, 0, 0, 1], {}),
        ("r2-constant-true-perfect-noforce", const, const, {"forceFinite": False}),
        ("r2-constant-true-imperfect-noforce", const, const + [0, 0, 0, 0, 0, 0, 0, 1], {"forceFinite": False}),
    ]:
        kw = {}
        if "sampleWeight" in o:
            kw["sample_weight"] = o["sampleWeight"]
        if "forceFinite" in o:
            kw["force_finite"] = o["forceFinite"]
        out.append({"name": name, "fn": "r2Score", "yTrue": a, "yPred": b, "options": o, "expected": r2_score(a, b, **kw)})

    # classification
    bt = rng.randint(0, 2, size=30)
    bp = np.where(rng.uniform(size=30) < 0.75, bt, 1 - bt)
    names = np.array(["cat", "dog", "emu"])
    mt = names[rng.randint(0, 3, size=40)]
    mp = np.where(rng.uniform(size=40) < 0.6, mt, names[rng.randint(0, 3, size=40)])
    mw = rng.uniform(0.5, 2.0, size=40)
    bw = rng.uniform(0.5, 2.0, size=30)
    nopos_t, nopos_p = [0, 0, 1, 1], [0, 0, 0, 0]  # no predicted positives: precision is 0/0
    for name, a, b, o in [
        ("acc-binary", bt, bp, {}), ("acc-count", bt, bp, {"normalize": False}),
        ("acc-weighted", mt, mp, {"sampleWeight": mw}), ("acc-weighted-count", mt, mp, {"sampleWeight": mw, "normalize": False}),
    ]:
        kw = {}
        if "normalize" in o:
            kw["normalize"] = o["normalize"]
        if "sampleWeight" in o:
            kw["sample_weight"] = o["sampleWeight"]
        out.append({"name": name, "fn": "accuracyScore", "yTrue": list(a), "yPred": list(b), "options": o, "expected": float(accuracy_score(a, b, **kw))})
    prf_cases = [
        ("binary", bt, bp, {}), ("binary-poslabel0", bt, bp, {"posLabel": 0}), ("binary-weighted", bt, bp, {"sampleWeight": bw}),
        ("binary-micro", bt, bp, {"average": "micro"}), ("binary-macro", bt, bp, {"average": "macro"}),
        ("multi-micro", mt, mp, {"average": "micro"}), ("multi-macro", mt, mp, {"average": "macro"}),
        ("multi-weighted", mt, mp, {"average": "weighted"}), ("multi-none", mt, mp, {"average": None}),
        ("multi-none-labels-subset", mt, mp, {"average": None, "labels": ["emu", "cat"]}),
        ("multi-macro-labels-subset", mt, mp, {"average": "macro", "labels": ["dog", "emu"]}),
        ("multi-weighted-sw", mt, mp, {"average": "weighted", "sampleWeight": mw}),
        ("multi-binary-poslabel", np.where(mt == "dog", "dog", "cat"), np.where(mp == "dog", "dog", "cat"), {"posLabel": "dog"}),
        ("zero-division-0", nopos_t, nopos_p, {"zeroDivision": 0}), ("zero-division-1", nopos_t, nopos_p, {"zeroDivision": 1}),
        ("zero-division-nan", nopos_t, nopos_p, {"zeroDivision": "nan"}), ("zero-division-default", nopos_t, nopos_p, {}),
        ("zero-division-macro-1", [0, 1, 2, 2], [0, 1, 1, 1], {"average": "macro", "zeroDivision": 1}),
    ]
    for fn, skfn in [("precisionScore", precision_score), ("recallScore", recall_score), ("f1Score", f1_score)]:
        for name, a, b, o in prf_cases:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                v = skfn(list(a), list(b), **_sk_prf_kwargs(o))
            out.append({"name": f"{fn}-{name}", "fn": fn, "yTrue": list(a), "yPred": list(b), "options": o,
                        "expected": list(v) if isinstance(v, np.ndarray) else float(v)})
    for name, a, b, o in [
        ("cm-binary", bt, bp, {}), ("cm-multi", mt, mp, {}), ("cm-labels-order", mt, mp, {"labels": ["emu", "cat", "dog"]}),
        ("cm-labels-extra", mt, mp, {"labels": ["cat", "dog", "emu", "fox"]}),
        ("cm-weighted", mt, mp, {"sampleWeight": mw}),
        ("cm-norm-true", mt, mp, {"normalize": "true"}), ("cm-norm-pred", mt, mp, {"normalize": "pred"}), ("cm-norm-all", mt, mp, {"normalize": "all"}),
        ("cm-norm-true-empty-row", ["a", "a", "b"], ["a", "b", "b"], {"labels": ["a", "b", "c"], "normalize": "true"}),
    ]:
        kw = {}
        for k, sk in [("labels", "labels"), ("sampleWeight", "sample_weight"), ("normalize", "normalize")]:
            if k in o:
                kw[sk] = o[k]
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            v = confusion_matrix(list(a), list(b), **kw)
        out.append({"name": name, "fn": "confusionMatrix", "yTrue": list(a), "yPred": list(b), "options": o, "expected": f64(v)})
    return {"metrics": out}


# ----------------------------------------------------------------------------------------------- splitting
def split() -> dict:
    sizes = []
    for n, o in [
        (10, {}), (7, {}), (100, {}), (10, {"testSize": 0.3}), (10, {"testSize": 0.33}), (10, {"testSize": 3}),
        (10, {"trainSize": 0.5}), (10, {"trainSize": 0.67}), (10, {"trainSize": 4}), (10, {"testSize": 0.2, "trainSize": 0.5}),
        (10, {"testSize": 2, "trainSize": 3}), (3, {"testSize": 0.5}), (101, {"testSize": 0.1}),
    ]:
        for rs in (0, 42):
            kw = {"random_state": rs}
            if "testSize" in o:
                kw["test_size"] = o["testSize"]
            if "trainSize" in o:
                kw["train_size"] = o["trainSize"]
            tr, te = train_test_split(np.arange(n), **kw)
            sizes.append({"n": n, "options": {**o, "randomState": rs}, "nTrain": len(tr), "nTest": len(te), "sklearnTrain": tr, "sklearnTest": te})
    noshuffle = []
    for n, o in [(10, {}), (7, {"testSize": 0.4}), (10, {"testSize": 2, "trainSize": 5})]:
        kw = {"shuffle": False}
        if "testSize" in o:
            kw["test_size"] = o["testSize"]
        if "trainSize" in o:
            kw["train_size"] = o["trainSize"]
        tr, te = train_test_split(np.arange(n), **kw)
        noshuffle.append({"n": n, "options": {**o, "shuffle": False}, "train": tr, "test": te})
    strat = []
    rng = np.random.RandomState(7)
    for n, labels, o in [
        (40, list(rng.choice(["a", "b", "c"], size=40, p=[0.5, 0.3, 0.2])), {"testSize": 0.25}),
        (30, [0] * 20 + [1] * 10, {"testSize": 0.3}),
        (23, [0] * 11 + [1] * 7 + [2] * 5, {"testSize": 0.4}),
    ]:
        tr, te = train_test_split(np.arange(n), test_size=o["testSize"], random_state=0, stratify=labels)
        lab = np.array(labels)
        classes = sorted(set(labels))
        strat.append({"n": n, "labels": labels, "options": {**o, "randomState": 0}, "classes": classes,
                      "sklearnTestCounts": [int(np.sum(lab[te] == c)) for c in classes],
                      "sklearnTrainCounts": [int(np.sum(lab[tr] == c)) for c in classes],
                      "classCounts": [int(np.sum(lab == c)) for c in classes], "nTrain": len(tr), "nTest": len(te),
                      "sklearnTrain": tr, "sklearnTest": te})
    return {"sizes": sizes, "noShuffle": noshuffle, "stratified": strat}

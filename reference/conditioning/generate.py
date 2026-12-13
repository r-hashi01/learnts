"""Fixture for test/stability/conditioning.test.ts (added in 0.2.0).

"No warning => the coefficients are this accurate" on ill-conditioned inputs (12 near-collinear points with columns 1e6 apart in scale,
the same points with Ridge, and a column-scale family),
the numerical rank against sklearn's rank_ (a cutoff min(n,p)*eps*s0 instead of max(n,p)*eps*s0 must fail), r2Score / score() at extreme magnitudes, and
"no warning => accurate" for unpenalized LogisticRegression on near-collinear designs (a
threshold of 1e12 on the standardized condition number must fail).
Exact answers: Python fractions on the double values (one rounding at the end); logistic optimum by Newton in
Decimal (90 digits); non-separability checked by LP (scipy highs). sklearn 1.6.1 only for rank_.

Run: reference/.venv/bin/python reference/conditioning/generate.py [outdir]   (writes conditioning.json + MANIFEST.json)
Deterministic: random.Random with fixed integer seeds; run twice and compare MANIFEST.json.
"""
import hashlib
import json
import math
import random
import sys
from fractions import Fraction as F
from pathlib import Path

import numpy as np
import sklearn
from sklearn.linear_model import LinearRegression

if sklearn.__version__ != "1.6.1" or np.__version__ != "2.0.2":
    sys.exit(f"pinned versions required (sklearn 1.6.1, numpy 2.0.2); got {sklearn.__version__}, {np.__version__}")


def ff(q):
    try:
        return float(q)
    except OverflowError:
        return math.inf if q > 0 else -math.inf


def solve_exact(X, y, fit_intercept, alpha=0.0):
    """Unique solution of (Xc^T Xc + alpha I) w = Xc^T yc with exact rationals. Returns (coef, intercept) Fractions."""
    n, p = len(X), len(X[0])
    Xf = [[F(v) for v in r] for r in X]
    yf = [F(v) for v in y]
    if fit_intercept:
        xm = [sum(Xf[i][j] for i in range(n)) / n for j in range(p)]
        ym = sum(yf) / n
    else:
        xm = [F(0)] * p
        ym = F(0)
    Xc = [[Xf[i][j] - xm[j] for j in range(p)] for i in range(n)]
    yc = [yf[i] - ym for i in range(n)]
    A = [[sum(Xc[i][a] * Xc[i][b] for i in range(n)) + (F(alpha) if a == b else 0) for b in range(p)] for a in range(p)]
    rhs = [sum(Xc[i][a] * yc[i] for i in range(n)) for a in range(p)]
    M = [A[a][:] + [rhs[a]] for a in range(p)]
    for c in range(p):
        piv = next(r for r in range(c, p) if M[r][c] != 0)
        M[c], M[piv] = M[piv], M[c]
        pv = M[c][c]
        M[c] = [v / pv for v in M[c]]
        for r in range(p):
            if r != c and M[r][c] != 0:
                f = M[r][c]
                M[r] = [M[r][k] - f * M[c][k] for k in range(p + 1)]
    w = [M[a][p] for a in range(p)]
    b = ym - sum(xm[j] * w[j] for j in range(p)) if fit_intercept else F(0)
    return w, b, xm, ym


def kappas(X, fit_intercept):
    A = np.array(X, dtype=float)
    if fit_intercept:
        A = A - A.mean(axis=0)
    s = np.linalg.svd(A, compute_uv=False)
    k = float(s[0] / s[-1]) if s[-1] > 0 else math.inf
    D = np.linalg.norm(A, axis=0)
    D[D == 0] = 1
    se = np.linalg.svd(A / D, compute_uv=False)
    ke = float(se[0] / se[-1]) if se[-1] > 0 else math.inf
    return k, ke


def linear_case(cid, model, X, y, fit_intercept=True, alpha=None, family=""):
    w, b, xm, ym = solve_exact(X, y, fit_intercept, alpha or 0.0)
    k, ke = kappas(X, fit_intercept)
    # scale of the intercept computation b = ym - xm.w (its condition): |ym| + sum |xm_j w_j|
    bscale = abs(ym) + sum(abs(xm[j] * w[j]) for j in range(len(w)))
    params = {"fitIntercept": fit_intercept}
    if alpha is not None:
        params["alpha"] = alpha
    return {
        "id": cid, "family": family, "model": model, "params": params, "X": X, "y": y,
        "exact": {"coef": [ff(v) for v in w], "intercept": ff(b), "interceptScale": ff(bscale)},
        "kappa": k, "kappaEquilibrated": ke,
    }


# ------------------------------------------------------- 12 near-collinear points, columns 1e6 apart in scale
def f1_data():
    t = [-1 + 2 * i / 11 for i in range(12)]
    x1 = [1e6 * v for v in t]
    x2 = [-0.9999999795908088, -0.8181818437384685, -0.6363636321826479, -0.4545454602231506, -0.2727272772537656,
          -0.09090909306506247, 0.09090907070922953, 0.2727272704079489, 0.4545454458933238, 0.6363636695936317,
          0.8181818204396845, 0.9999999964736921]
    X = [[a, b] for a, b in zip(x1, x2)]
    y = [a + b for a, b in zip(x1, x2)]
    return X, y


def colscale_design(rng, n, p, scales, delta):
    """Columns s_j * u_j where u_j = base + delta * noise_j (near-collinear), plus an offset per column."""
    base = [rng.uniform(-1, 1) for _ in range(n)]
    cols = []
    for j in range(p):
        if j == 0:
            u = base
        else:
            u = [base[i] + delta * rng.uniform(-1, 1) for i in range(n)]
        off = rng.choice([0.0, 0.0, 3.0, -50.0])
        cols.append([scales[j] * (u[i] + off) for i in range(n)])
    return [[cols[j][i] for j in range(p)] for i in range(n)]


def make_y(rng, X, beta, noise):
    n = len(X)
    yy = [sum(X[i][j] * beta[j] for j in range(len(beta))) for i in range(n)]
    sc = max(abs(v) for v in yy) or 1.0
    return [yy[i] + noise * sc * rng.uniform(-1, 1) for i in range(n)]


# ------------------------------------------------------------------------------- unpenalized logistic, exact optimum
def logistic_optimum(X, y, prec=90):
    """Unpenalized binary logistic MLE with intercept, by damped Newton in Decimal arithmetic (prec digits).
    Returns (coef, intercept) as Decimals; raises if not converged (|step| < 1e-45 relative)."""
    from decimal import Decimal as D, localcontext
    with localcontext() as ctx:
        ctx.prec = prec
        n, p = len(X), len(X[0])
        Z = [[D(1)] + [D(v) for v in r] for r in X]  # exact: Decimal(float) is exact
        t = [D(int(v)) for v in y]
        th = [D(0)] * (p + 1)

        def nll(th):
            s = D(0)
            for i in range(n):
                z = sum(Z[i][k] * th[k] for k in range(p + 1))
                s += (z.exp() + 1).ln() - t[i] * z
            return s

        f = nll(th)
        for it in range(200):
            g = [D(0)] * (p + 1)
            H = [[D(0)] * (p + 1) for _ in range(p + 1)]
            for i in range(n):
                z = sum(Z[i][k] * th[k] for k in range(p + 1))
                pi = 1 / (1 + (-z).exp())
                r = pi - t[i]
                w = pi * (1 - pi)
                for a in range(p + 1):
                    g[a] += Z[i][a] * r
                    for b in range(p + 1):
                        H[a][b] += w * Z[i][a] * Z[i][b]
            M = [H[a][:] + [-g[a]] for a in range(p + 1)]
            m = p + 1
            for c in range(m):
                piv = max(range(c, m), key=lambda r: abs(M[r][c]))
                M[c], M[piv] = M[piv], M[c]
                for r in range(m):
                    if r != c:
                        fct = M[r][c] / M[c][c]
                        M[r] = [M[r][k] - fct * M[c][k] for k in range(m + 1)]
            step = [M[a][m] / M[a][a] for a in range(m)]
            lam = D(1)
            while True:
                cand = [th[k] + lam * step[k] for k in range(m)]
                fc = nll(cand)
                if fc <= f or lam < D("1e-30"):
                    break
                lam /= 2
            th, f = cand, fc
            if max(abs(v) for v in step) <= D("1e-45") * max(D(1), max(abs(v) for v in th)):
                return th[1:], th[0]
        raise RuntimeError("Decimal Newton did not converge")


def separable(X, y):
    from scipy.optimize import linprog
    # exists (w, b) with s_i (x_i.w + b) >= 1 for all i ?  (s_i = +-1)
    n, p = len(X), len(X[0])
    A = [[-(1 if y[i] else -1) * v for v in X[i]] + [-(1 if y[i] else -1)] for i in range(n)]
    res = linprog(c=[0] * (p + 1), A_ub=A, b_ub=[-1] * n, bounds=[(None, None)] * (p + 1), method="highs")
    return res.status == 0


def logistic_cases():
    rng = random.Random(4242)
    out = []
    k = 0
    for delta in (1e-1, 1e-2, 1e-3, 1e-4, 1e-5, 1e-6, 1e-8):
        for rep in range(3):
            n = rng.choice([60, 120])
            sc2 = rng.choice([1.0, 1e3, 1e-2])
            off = rng.choice([0.0, 5.0])
            t = [rng.uniform(-1, 1) for _ in range(n)]
            v = [rng.uniform(-1, 1) for _ in range(n)]
            X = [[t[i] + off, sc2 * (t[i] + delta * v[i] + off)] for i in range(n)]
            y = [1 if rng.random() < 1 / (1 + math.exp(-(1.5 * t[i] + 0.8 * v[i]))) else 0 for i in range(n)]
            if separable(X, y) or len(set(y)) < 2:
                continue
            w, b = logistic_optimum(X, y)
            k += 1
            A = np.array(X)
            Ae = np.column_stack([(A - A.mean(0)) / A.std(0), np.ones(n)])
            se = np.linalg.svd(Ae, compute_uv=False)
            out.append({"id": f"logit-none-{k:02d}", "delta": delta, "X": X, "y": y,
                        "exact": {"coef": [float(c) for c in w], "intercept": float(b)},
                        "kappaStandardized": float(se[0] / se[-1])})
    return out


def main():
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent
    cases = []
    X, y = f1_data()
    cases.append(linear_case("f1-12pt", "LinearRegression", X, y, True, family="f1"))
    cases.append(linear_case("f1-12pt-nointercept", "LinearRegression", X, y, False, family="f1"))
    # Ridge on the same 12 points: alpha relative to the squared smallest singular value of the centered design
    Xc = np.array(X) - np.array(X).mean(axis=0)
    smin2 = float(np.linalg.svd(Xc, compute_uv=False)[-1] ** 2)
    for r in (1e-6, 1e-3, 1e-1, 1.0, 10.0):
        a = float(np.float64(r * smin2))
        cases.append(linear_case(f"f1-12pt-ridge-r{r:g}", "Ridge", X, y, True, alpha=a, family="f1-ridge"))
    # Column-scale family (seeded): extreme scale ratios x near-collinearity x noise
    rng = random.Random(20261213)
    k = 0
    for n in (12, 40, 120):
        for p in (2, 3):
            for ratio in (1e4, 1e6, 1e8):
                for delta in (1e-3, 1e-5, 1e-7):
                    for noise in (0.0, 1e-9, 1e-6):
                        scales = [ratio] + [rng.choice([1.0, 1e-2, 3.0]) for _ in range(p - 1)]
                        Xs = colscale_design(rng, n, p, scales, delta)
                        beta = [rng.choice([-1, 1]) * rng.uniform(0.5, 2.0) for _ in range(p)]
                        ys = make_y(rng, Xs, beta, noise)
                        k += 1
                        cases.append(linear_case(f"colscale-{k:03d}", "LinearRegression", Xs, ys, True, family="colscale"))
                        if k % 3 == 0:
                            A = np.array(Xs) - np.array(Xs).mean(axis=0)
                            sm2 = float(np.linalg.svd(A, compute_uv=False)[-1] ** 2)
                            for r in (1e-3, 1.0):
                                cases.append(linear_case(f"colscale-{k:03d}-ridge-r{r:g}", "Ridge", Xs, ys, True,
                                                         alpha=float(r * sm2), family="colscale-ridge"))
    # Benign: columns in different units but not collinear (ratio <= 1e4): must not warn and must be accurate
    rngb = random.Random(7)
    for i in range(12):
        n, p = rngb.choice([(30, 3), (200, 4), (15, 2)])
        sc = [10 ** rngb.uniform(-2, 2) for _ in range(p)]
        Xb = [[sc[j] * (rngb.uniform(-1, 1) + (5.0 if j == 0 else 0.0)) for j in range(p)] for _ in range(n)]
        beta = [rngb.uniform(-2, 2) for _ in range(p)]
        yb = make_y(rngb, Xb, beta, 1e-3)
        cases.append(linear_case(f"benign-{i:02d}", "LinearRegression" if i % 2 == 0 else "Ridge", Xb, yb, True,
                                 alpha=None if i % 2 == 0 else 0.5, family="benign"))
    # Numerical rank vs sklearn rank_ (cutoff max(n,p)*eps*s0; min(n,p)*eps*s0 must fail)
    rank_cases = []
    rngr = random.Random(11)
    for i, (n, p, ratio) in enumerate([(1000, 2, 1e-14), (1000, 3, 3e-14), (600, 2, 2e-14)]):
        t = np.array([rngr.uniform(-1, 1) for _ in range(n)])
        v = np.array([rngr.uniform(-1, 1) for _ in range(n)])
        v = v - v.mean()
        v = v - t.dot(v) / t.dot(t) * t  # orthogonal to t (approximately in float)
        cols = [t]
        for j in range(1, p):
            cols.append(t * (1 + 0.5 * j) + ratio * (j + 1) * np.linalg.norm(t) / np.linalg.norm(v) * v)
        Xr = np.column_stack(cols)
        yr = Xr @ np.arange(1, p + 1) + 0.1 * np.array([rngr.uniform(-1, 1) for _ in range(n)])
        lr = LinearRegression().fit(Xr, yr)
        s = np.linalg.svd(Xr - Xr.mean(axis=0), compute_uv=False)
        rank_cases.append({
            "id": f"rank-{i}", "X": Xr.tolist(), "y": yr.tolist(), "sklearnRank": int(lr.rank_),
            "sRatio": [float(x / s[0]) for x in s], "cutMax": max(n, p) * 2.0 ** -52, "cutMin": min(n, p) * 2.0 ** -52,
        })
    # r2Score / score() at extreme magnitudes
    a = [1, -1, 3, 2.5, 0.3]
    b = [1.1, -1, 3, 2.4, 0.5]
    r2 = []
    for s in (1.0, 1e-300, 1e-200, 1e-170, 1e-160, 1e-150, 1e150, 1e154, 1e155, 1e200, 1e300):
        yt = [v * s for v in a]
        yp = [v * s for v in b]
        ft = [F(v) for v in yt]
        fp = [F(v) for v in yp]
        m = sum(ft) / len(ft)
        exact = 1 - sum((u - w) ** 2 for u, w in zip(ft, fp)) / sum((u - m) ** 2 for u in ft)
        r2.append({"id": f"r2-s{s:g}", "yTrue": yt, "yPred": yp, "exact": float(exact)})
    # constant yTrue (zero denominator; forceFinite default): 0 when any prediction differs, 1 when all match.
    # At 1e-200 the squared differences underflow, so a naive numerator 0 would report a perfect 1.
    for s, d, ex in ((1e-200, 1.5, 0.0), (1e200, 1.5, 0.0), (1e-200, 0.0, 1.0)):
        yt = [3.0 * s] * 4
        yp = [3.0 * s, 3.0 * s, 3.0 * s, (3.0 + d) * s]
        r2.append({"id": f"r2-const-s{s:g}-{'perfect' if d == 0 else 'off'}", "yTrue": yt, "yPred": yp, "exact": ex})
    # weighted, with extreme weights
    for ws in (1e-300, 1e300):
        yt = [v for v in a]
        yp = [v for v in b]
        w = [ws * c for c in (1, 2, 1, 3, 1)]
        ft, fp, fw = [F(v) for v in yt], [F(v) for v in yp], [F(v) for v in w]
        m = sum(x * y for x, y in zip(fw, ft)) / sum(fw)
        exact = 1 - sum(c * (u - v) ** 2 for c, u, v in zip(fw, ft, fp)) / sum(c * (u - m) ** 2 for c, u in zip(fw, ft))
        r2.append({"id": f"r2-w{ws:g}", "yTrue": yt, "yPred": yp, "sampleWeight": w, "exact": float(exact)})
    # score() of a fitted LinearRegression on scaled targets: exact R^2 of the exact LS fit
    score = []
    rngs = random.Random(3)
    Xs = [[rngs.uniform(-1, 1), rngs.uniform(-1, 1)] for _ in range(20)]
    y0 = [1.5 * r[0] - 0.7 * r[1] + 0.3 * rngs.uniform(-1, 1) for r in Xs]
    for s in (1.0, 1e-200, 1e-170, 1e154, 1e200, 1e300):
        ys = [v * s for v in y0]
        w, bb, _, _ = solve_exact(Xs, ys, True)
        fy = [F(v) for v in ys]
        pred = [sum(F(r[j]) * w[j] for j in range(2)) + bb for r in Xs]
        m = sum(fy) / len(fy)
        exact = 1 - sum((u - v) ** 2 for u, v in zip(fy, pred)) / sum((u - m) ** 2 for u in fy)
        score.append({"id": f"score-s{s:g}", "X": Xs, "y": ys, "exact": float(exact)})

    doc = {
        "generator": "reference/conditioning/generate.py",
        "versions": {"sklearn": sklearn.__version__, "numpy": np.__version__, "python": sys.version.split()[0]},
        "criteria": {
            "coefRel": 1e-6, "coefFloorRel": 1e-3, "interceptRel": 1e-6, "predRel": 1e-6, "r2Abs": 1e-12, "scoreAbs": 1e-9,
            "logisticCoefRel": 1e-5, "nllRel": 1e-6,
        },
        "linear": cases, "rank": rank_cases, "r2": r2, "score": score, "logistic": logistic_cases(),
    }
    out.mkdir(parents=True, exist_ok=True)
    text = json.dumps(doc, allow_nan=False, separators=(",", ":"))
    (out / "conditioning.json").write_text(text + "\n")
    digest = hashlib.sha256((text + "\n").encode()).hexdigest()
    (out / "MANIFEST.json").write_text(json.dumps({"conditioning.json": digest}, indent=1) + "\n")
    print(len(cases), "linear,", len(rank_cases), "rank,", len(r2), "r2,", len(score), "score,", len(doc["logistic"]), "logistic;", digest)


if __name__ == "__main__":
    main()

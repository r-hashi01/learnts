"""Exact references for test/internal/centering-and-thresholds.test.ts (Python fractions; numpy only to select cases).

Regenerate: python -I gen_large_offset.py large-offset.json  (numpy 2.0.2; Python's random with the seed below).

"offset": columns whose mean is 1e2 to 1e13 times their spread (independent to nearly collinear columns, noise-free or
noisy targets, with and without a ridge penalty). One-pass centering left a shift of eps * mean in each column, which
moved the coefficients by up to ~1% without a warning.
"band": nearly collinear designs (some with offsets) whose first-order error bound (4 eps times the normwise
perturbation bound computed by src/internal/solvers.ts) lies between 3e-7 and 3e-6, i.e. just above the documented
"ill-conditioned" threshold 1e-7 and well below 1e-5.
Each case: X, y, fitIntercept, alpha, exact coef and intercept of (Xc^T Xc + alpha I) w = Xc^T yc, and the intercept's
natural scale |mean y| + sum |mean x_j w_j|.
"""
import json, random, sys
from fractions import Fraction as F
import numpy as np

EPS = 2.0 ** -52
random.seed(20261213)

def solve(A, b):
    n = len(A); M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for c in range(n):
        piv = next(r for r in range(c, n) if M[r][c] != 0)
        M[c], M[piv] = M[piv], M[c]
        for r in range(n):
            if r != c and M[r][c] != 0:
                f = M[r][c] / M[c][c]; M[r] = [a - f * bb for a, bb in zip(M[r], M[c])]
    return [M[i][n] / M[i][i] for i in range(n)]

def exact(X, y, fi, alpha):
    n = len(X); p = len(X[0]); Xf = [[F(v) for v in r] for r in X]; yf = [F(v) for v in y]
    mx = [sum(Xf[i][c] for i in range(n)) / n for c in range(p)] if fi else [F(0)] * p
    my = sum(yf) / n if fi else F(0)
    Xc = [[Xf[i][c] - mx[c] for c in range(p)] for i in range(n)]; yc = [v - my for v in yf]
    A = [[sum(Xc[i][a] * Xc[i][b] for i in range(n)) + (F(alpha) if a == b else 0) for b in range(p)] for a in range(p)]
    bb = [sum(Xc[i][a] * yc[i] for i in range(n)) for a in range(p)]
    w = solve(A, bb)
    b = my - sum(mx[j] * w[j] for j in range(p))
    scale = abs(my) + sum(abs(mx[j] * w[j]) for j in range(p))
    Xcf = np.array([[float(v) for v in r] for r in Xc]); ycf = np.array([float(v) for v in yc])
    return [float(v) for v in w], float(b), float(scale), Xcf, ycf

def bound(A, c, alpha, w):
    s = np.linalg.svd(A, compute_uv=False); x = np.array(w)
    phi = max(si / (si * si + alpha) if si * si + alpha > 0 else 0 for si in s)
    smin2 = s[-1] ** 2 if len(s) == A.shape[1] else 0.0
    r = c - A @ x; xn = np.linalg.norm(x)
    return 4 * EPS * (phi * s[0] + phi * np.linalg.norm(c) / xn + s[0] * np.linalg.norm(r) / ((smin2 + alpha) * xn))

def offset_case():
    n = random.randint(6, 30); p = random.randint(1, 4)
    ratio = 10 ** random.uniform(2, 13); s = 10 ** random.uniform(-6, 3); off = ratio * s * random.choice([1, -1])
    rho = random.choice([0, 0, 0.9, 0.999, 0.99999])
    base = [random.gauss(0, 1) for _ in range(n)]
    cols = [[rho * base[i] + (1 - rho ** 2) ** 0.5 * random.gauss(0, 1) for i in range(n)] for _ in range(p)]
    offs = [off * random.choice([1, 1, 0.5, 3]) for _ in range(p)]
    X = [[offs[c] + s * cols[c][i] for c in range(p)] for i in range(n)]
    w = [random.gauss(0, 1) / s for _ in range(p)]
    y0 = random.choice([0, 0, 1e3, 1e9]); noise = random.choice([0, 1e-3, 1])
    y = [y0 + sum(X[i][c] * w[c] for c in range(p)) + noise * random.gauss(0, 1) for i in range(n)]
    alpha = random.choice([0, 0, 0, 1e-8, 1e-4, 1]) * n * s * s
    return X, y, True, alpha, {"meanOverSpread": ratio, "rho": rho}

def band_candidate():
    n = random.randint(8, 30); p = random.randint(2, 4)
    scales = [10 ** random.uniform(-3, 3) for _ in range(p)]
    base = [[random.gauss(0, 1) for _ in range(n)] for _ in range(p)]
    e = 10 ** random.uniform(-7, -3); j = random.randrange(1, p)
    base[j] = [base[0][i] + e * random.gauss(0, 1) for i in range(n)]
    off = random.choice([0, 0, 10 ** random.uniform(0, 6)])
    X = [[base[c][i] * scales[c] + off for c in range(p)] for i in range(n)]
    w = [random.gauss(0, 1) / scales[c] for c in range(p)]
    y = [sum(X[i][c] * w[c] for c in range(p)) + random.choice([0, 1e-3, 1]) * random.gauss(0, 1) for i in range(n)]
    alpha = random.choice([0, 0, 1e-12, 1e-8])
    return X, y, True, alpha

cases = []
while sum(1 for c in cases if c["family"] == "offset") < 64:
    X, y, fi, alpha, info = offset_case()
    try:
        w, b, sc, _, _ = exact(X, y, fi, alpha)
    except (StopIteration, ZeroDivisionError):
        continue
    if all(v == 0 for v in w):
        continue
    cases.append(dict(id=f"offset-{len(cases)}", family="offset", X=X, y=y, fitIntercept=fi, alpha=alpha,
                      coef=w, intercept=b, interceptScale=sc, **info))
nb = 0
while nb < 16:
    X, y, fi, alpha = band_candidate()
    try:
        w, b, sc, A, c = exact(X, y, fi, alpha)
    except (StopIteration, ZeroDivisionError):
        continue
    if all(v == 0 for v in w):
        continue
    bd = bound(A, c, alpha, w)
    if not (3e-7 <= bd <= 3e-6):
        continue
    cases.append(dict(id=f"band-{nb}", family="band", X=X, y=y, fitIntercept=fi, alpha=alpha,
                      coef=w, intercept=b, interceptScale=sc, boundEstimate=bd))
    nb += 1
json.dump({"generator": "gen_large_offset.py", "cases": cases}, open(sys.argv[1], "w"))

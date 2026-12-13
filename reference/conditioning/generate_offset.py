"""Fixture for test/stability/offset.test.ts: least squares and Ridge where the columns have a mean much larger than
their spread (large offsets), and inputs whose perturbation bound lies just above the "ill-conditioned" threshold.

Why: centering a column whose mean m is much larger than its spread s rounds every centered value by about eps * m,
which is a relative perturbation of eps * m / s of the data actually solved. If that is not accounted for, the
coefficients can be wrong by ~1% with no warning (seven exactly representable points below: exact coefficients [3, -2]).
Families:
- offset-exact: 7 points x = 2^k + a * step (differences only in the low bits), y = 3 x1 - 2 x2 exactly; coefficients
  [3, -2], intercept 0. k = 20, 30, 40, step = ulp(2^k) * t, t = 1, 16, 1024. LinearRegression and Ridge.
- offset / offset-ridge: random columns m_j + s_j u_j with |m_j| / s_j = 1e6 ... 1e12, independent or near-collinear
  (u_j = base + delta * noise, delta 1e-2 and 1e-4), n = 8, 30, 120, p = 1 ... 3, with an intercept and noise.
- band / band-ridge: zero-offset near-collinear inputs with a small coefficient whose first-order sensitivity to relative
  rounding of the data (sensitivity(), from the exact solution, independent of any implementation) lies in
  [BAND_LO, BAND_HI] = [1.5e-6, 4e-6]: the first 12 seeds of each family in that range. The documented warning threshold
  is 1e-7, so these must be flagged; a threshold raised to 1e-5 lets them through.
- logistic-offset: unpenalized binary LogisticRegression on columns with |mean| / spread = 1e6 ... 1e12 (p = 1, 2;
  one near-collinear pair per ratio); exact optimum by Decimal Newton (generate.py's logistic_optimum).
Exact answers: Python fractions on the double values (generate.py's solve_exact; one rounding at the end).

Run: reference/.venv/bin/python reference/conditioning/generate_offset.py [outdir]   (writes offset.json + offset.MANIFEST.json)
Deterministic: random.Random with fixed integer seeds; run twice and compare offset.MANIFEST.json.
"""
import hashlib
import json
import random
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from generate import linear_case, logistic_optimum, separable  # noqa: E402  (also enforces the pinned sklearn / numpy versions)

def centered_smin2(X):
    A = np.array(X) - np.array(X).mean(axis=0)
    return float(np.linalg.svd(A, compute_uv=False)[-1] ** 2)


def exact_offset_cases():
    out = []
    k1, k2 = [0, 3, 1, 4, 1, 5, 9], [2, 7, 1, 8, 2, 8, 1]
    for k in (20, 30, 40):
        for t in (1, 16, 1024):
            step = 2.0 ** (k - 52) * t
            X = [[2.0 ** k + a * step, 2.0 ** k + b * step] for a, b in zip(k1, k2)]
            y = [2.0 ** k + (3 * a - 2 * b) * step for a, b in zip(k1, k2)]
            cid = f"offset-exact-k{k}-t{t}"
            c = linear_case(cid, "LinearRegression", X, y, True, family="offset-exact")
            assert c["exact"]["coef"] == [3.0, -2.0] and c["exact"]["intercept"] == 0.0, cid
            out.append(c)
            sm2 = centered_smin2(X)
            for r in (1e-6, 1e-2):
                out.append(linear_case(f"{cid}-ridge-r{r:g}", "Ridge", X, y, True, alpha=float(r * sm2), family="offset-exact-ridge"))
    return out


def offset_cases():
    rng = random.Random(20261214)
    out = []
    k = 0
    for n in (8, 30, 120):
        for p in (1, 2, 3):
            for ratio in (1e6, 1e8, 1e10, 1e11, 1e12):
                for delta in ((None,) if p == 1 else (None, 1e-2, 1e-4)):
                    s = [10 ** rng.uniform(-3, 3) for _ in range(p)]
                    m = [rng.choice([-1, 1]) * ratio * s[j] * rng.uniform(0.5, 2.0) for j in range(p)]
                    base = [rng.uniform(-1, 1) for _ in range(n)]
                    cols = []
                    for j in range(p):
                        if delta is None or j == 0:
                            u = [rng.uniform(-1, 1) for _ in range(n)] if delta is None else base
                        else:
                            u = [base[i] + delta * rng.uniform(-1, 1) for i in range(n)]
                        cols.append([m[j] + s[j] * u[i] for i in range(n)])
                    X = [[cols[j][i] for j in range(p)] for i in range(n)]
                    beta = [rng.choice([-1, 1]) * rng.uniform(0.5, 2.0) / s[j] for j in range(p)]
                    b0 = rng.uniform(-5, 5)
                    noise = rng.choice([0.0, 1e-3])
                    y = [b0 + sum(beta[j] * X[i][j] for j in range(p)) + noise * p * rng.uniform(-1, 1) for i in range(n)]
                    k += 1
                    tag = "indep" if delta is None else f"d{delta:g}"
                    cid = f"offset-{k:03d}-n{n}-p{p}-r{ratio:g}-{tag}"
                    c = linear_case(cid, "LinearRegression", X, y, True, family="offset")
                    c["offsetRatio"] = ratio
                    out.append(c)
                    if k % 3 == 0:
                        sm2 = centered_smin2(X)
                        if sm2 > 0:
                            for r in (1e-3, 1.0):
                                c = linear_case(f"{cid}-ridge-r{r:g}", "Ridge", X, y, True, alpha=float(r * sm2), family="offset-ridge")
                                c["offsetRatio"] = ratio
                                out.append(c)
    return out


def sensitivity(X, y, alpha, w):
    """First-order normwise relative sensitivity of the (centered) problem to relative perturbations eps of the data:
    eps * (phi ||A|| + phi ||c|| / ||x|| + ||A|| ||r|| / ((s_min^2 + alpha) ||x||)), phi = max s / (s^2 + alpha),
    A, c the exactly centered data, x the exact solution, r = c - A x (for alpha = 0: eps (2 kappa / cos + kappa^2 tan)
    up to constants). Computed from the exact answer, independently of any implementation."""
    from fractions import Fraction as F
    n, p = len(X), len(X[0])
    xm = [sum(F(X[i][j]) for i in range(n)) / n for j in range(p)]
    ym = sum(F(v) for v in y) / n
    A = np.array([[float(F(X[i][j]) - xm[j]) for j in range(p)] for i in range(n)])
    c = np.array([float(F(y[i]) - ym) for i in range(n)])
    r = np.array([float(F(y[i]) - ym - sum((F(X[i][j]) - xm[j]) * w[j] for j in range(p))) for i in range(n)])
    s = np.linalg.svd(A, compute_uv=False)
    phi = max(float(v / (v * v + alpha)) for v in s)
    xn = float(np.linalg.norm([float(v) for v in w]))
    eps = 2.0 ** -52
    return eps * (phi * s[0] + phi * np.linalg.norm(c) / xn + s[0] * np.linalg.norm(r) / ((s[-1] ** 2 + alpha) * xn))


BAND_LO, BAND_HI = 1.5e-6, 4e-6


def band_case(seed):
    """Zero-offset near-collinear design with a small coefficient; returns the case with its "sensitivity"."""
    rng = random.Random(1_000_003 + seed)
    n = rng.choice([10, 30, 80])
    p = rng.choice([2, 3])
    delta = 10 ** rng.uniform(-7.2, -6.2)
    sc = [10 ** rng.uniform(-1, 1) for _ in range(p)]
    base = [rng.uniform(-1, 1) for _ in range(n)]
    cols = [[sc[j] * (base[i] + (0.0 if j == 0 else delta * rng.uniform(-1, 1))) for i in range(n)] for j in range(p)]
    X = [[cols[j][i] for j in range(p)] for i in range(n)]
    beta = [1.0 / sc[0]] + [rng.choice([-1, 1]) * 10 ** rng.uniform(-2.5, 0) / sc[j] for j in range(1, p)]
    noise = 10 ** rng.uniform(-3, 0)
    y = [sum(beta[j] * X[i][j] for j in range(p)) + noise * rng.uniform(-1, 1) for i in range(n)]
    alpha = None
    if seed % 2 == 1:
        alpha = float(rng.choice([1e-4, 1e-2]) * centered_smin2(X))
        c = linear_case(f"band-{seed:04d}-ridge", "Ridge", X, y, True, alpha=alpha, family="band-ridge")
    else:
        c = linear_case(f"band-{seed:04d}", "LinearRegression", X, y, True, family="band")
    from fractions import Fraction as F
    w = [F(v) for v in c["exact"]["coef"]]  # rounded exact solution: relative change ~1e-16, far below the band
    c["sensitivity"] = float(sensitivity(X, y, alpha or 0.0, w))
    return c


def band_cases(per_family=12, limit=4000):
    """The first per_family seeds of each family whose sensitivity lies in [BAND_LO, BAND_HI]."""
    out, got = [], {"band": 0, "band-ridge": 0}
    for seed in range(limit):
        fam = "band-ridge" if seed % 2 == 1 else "band"
        if got[fam] >= per_family:
            if all(v >= per_family for v in got.values()):
                break
            continue
        c = band_case(seed)
        if BAND_LO <= c["sensitivity"] <= BAND_HI:
            out.append(c)
            got[fam] += 1
    assert all(v == per_family for v in got.values()), got
    return out


def logistic_offset_cases():
    """Unpenalized binary LogisticRegression on columns m_j + s_j u_j with |m_j| / s_j = 1e6 ... 1e12 (exact optimum by
    Decimal Newton, 90 digits, on the double values; non-separable by LP)."""
    import math
    rng = random.Random(20261215)
    out = []
    k = 0
    for ratio in (1e6, 1e8, 1e10, 1e12):
        for p in (1, 2):
            for rep in range(3):
                n = rng.choice([60, 120])
                s = [10 ** rng.uniform(-3, 3) for _ in range(p)]
                m = [rng.choice([-1, 1]) * ratio * s[j] * rng.uniform(0.5, 2.0) for j in range(p)]
                u = [[rng.uniform(-1, 1) for _ in range(n)] for _ in range(p)]
                if p == 2 and rep == 2:
                    u[1] = [u[0][i] + 1e-2 * rng.uniform(-1, 1) for i in range(n)]  # mildly collinear
                X = [[m[j] + s[j] * u[j][i] for j in range(p)] for i in range(n)]
                lin = [1.5 * u[0][i] + (0.8 * (u[1][i] - u[0][i]) / (1e-2 if rep == 2 else 1) if p == 2 else 0.0) for i in range(n)]
                y = [1 if rng.random() < 1 / (1 + math.exp(-lin[i])) else 0 for i in range(n)]
                if len(set(y)) < 2 or separable(X, y):
                    continue
                w, b = logistic_optimum(X, y)
                k += 1
                out.append({"id": f"logit-offset-{k:02d}-p{p}-r{ratio:g}", "family": "logistic-offset", "offsetRatio": ratio,
                            "X": X, "y": y, "exact": {"coef": [float(c) for c in w], "intercept": float(b)}})
    return out


def main():
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent
    cases = exact_offset_cases() + offset_cases() + band_cases()
    doc = {
        "generator": "reference/conditioning/generate_offset.py",
        "criteria": {"coefRel": 1e-6, "coefFloorRel": 1e-3, "interceptRel": 1e-6, "predRel": 1e-6, "estimateSlack": 2, "logisticCoefRel": 1e-5},
        "band": {"sensitivityRange": [BAND_LO, BAND_HI], "mustWarnAbove": 1e-6},
        "linear": cases,
        "logistic": logistic_offset_cases(),
    }
    out.mkdir(parents=True, exist_ok=True)
    text = json.dumps(doc, allow_nan=False, separators=(",", ":"))
    (out / "offset.json").write_text(text + "\n")
    digest = hashlib.sha256((text + "\n").encode()).hexdigest()
    (out / "offset.MANIFEST.json").write_text(json.dumps({"offset.json": digest}, indent=1) + "\n")
    fams = {}
    for c in cases:
        fams[c["family"]] = fams.get(c["family"], 0) + 1
    print(len(cases), "linear", fams, len(doc["logistic"]), "logistic", digest)


if __name__ == "__main__":
    main()

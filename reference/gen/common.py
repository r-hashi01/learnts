"""Shared helpers for the learnts reference-fixture generator (inspection-owned).

Everything here is deterministic: fixed numpy RandomState seeds, pinned versions (reference/requirements.txt).
"""
from __future__ import annotations

import json
import math
from fractions import Fraction
from typing import Any, Sequence

import numpy as np

EPS = float(np.finfo(np.float64).eps)


# --------------------------------------------------------------------------------------------- JSON
def _enc(v: Any) -> Any:
    """Convert numpy / non-finite floats into JSON-safe values. Floats round-trip exactly (repr)."""
    if isinstance(v, dict):
        return {str(k): _enc(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_enc(x) for x in v]
    if isinstance(v, np.ndarray):
        return _enc(v.tolist())
    if isinstance(v, (np.bool_, bool)):
        return bool(v)
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (float, np.floating)):
        f = float(v)
        if math.isnan(f):
            return {"$nonfinite": "nan"}
        if math.isinf(f):
            return {"$nonfinite": "inf" if f > 0 else "-inf"}
        return f
    if isinstance(v, np.str_):
        return str(v)
    return v


def dump(path: str, obj: Any) -> None:
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(_enc(obj), fh, separators=(",", ":"), allow_nan=False)
        fh.write("\n")


def f64(a) -> np.ndarray:
    return np.asarray(a, dtype=np.float64)


# ------------------------------------------------------------------------------- exact arithmetic
def _solve_fraction(A: list[list[Fraction]], b: list[Fraction]) -> list[Fraction]:
    """Exact Gaussian elimination (A square, nonsingular)."""
    n = len(A)
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for c in range(n):
        p = next(r for r in range(c, n) if M[r][c] != 0)
        M[c], M[p] = M[p], M[c]
        for r in range(n):
            if r != c and M[r][c] != 0:
                f = M[r][c] / M[c][c]
                M[r] = [x - f * y for x, y in zip(M[r], M[c])]
    return [M[i][n] / M[i][i] for i in range(n)]


def exact_ridge(X: np.ndarray, y: np.ndarray, alpha: float, fit_intercept: bool) -> tuple[list[float], float]:
    """Exact minimizer of ||y - X b - c||^2 + alpha ||b||^2 (alpha may be 0 for full-column-rank OLS),
    computed in rational arithmetic from the exact binary values of X and y, then rounded once to float64."""
    n, d = X.shape
    Xf = [[Fraction(float(v)) for v in row] for row in X]
    yf = [Fraction(float(v)) for v in y]
    if fit_intercept:
        xm = [sum(Xf[i][j] for i in range(n)) / n for j in range(d)]
        ym = sum(yf) / n
        Xc = [[Xf[i][j] - xm[j] for j in range(d)] for i in range(n)]
        yc = [v - ym for v in yf]
    else:
        xm = [Fraction(0)] * d
        ym = Fraction(0)
        Xc, yc = Xf, yf
    a = Fraction(alpha)
    G = [[sum(Xc[i][j] * Xc[i][k] for i in range(n)) + (a if j == k else 0) for k in range(d)] for j in range(d)]
    r = [sum(Xc[i][j] * yc[i] for i in range(n)) for j in range(d)]
    beta = _solve_fraction(G, r)
    icpt = ym - sum(xm[j] * beta[j] for j in range(d)) if fit_intercept else Fraction(0)
    return [float(v) for v in beta], float(icpt)


def exact_min_norm_rows(X: np.ndarray, y: np.ndarray) -> list[float]:
    """Exact minimum-norm solution of X b = y for X with full row rank (n < d), no intercept: b = X^T (X X^T)^-1 y."""
    n, d = X.shape
    Xf = [[Fraction(float(v)) for v in row] for row in X]
    yf = [Fraction(float(v)) for v in y]
    G = [[sum(Xf[i][k] * Xf[j][k] for k in range(d)) for j in range(n)] for i in range(n)]
    z = _solve_fraction(G, yf)
    return [float(sum(Xf[i][k] * z[i] for i in range(n))) for k in range(d)]


def exact_mean_var(col: Sequence[float]) -> tuple[Fraction, Fraction]:
    xs = [Fraction(float(v)) for v in col]
    n = len(xs)
    m = sum(xs) / n
    v = sum((x - m) ** 2 for x in xs) / n
    return m, v


def frac_to_float(q: Fraction) -> float:
    """Correctly rounded conversion; overflow gives +-inf (IEEE semantics) instead of raising."""
    try:
        return float(q)
    except OverflowError:
        return math.inf if q > 0 else -math.inf


def frac_sqrt(q: Fraction) -> float:
    """sqrt of a non-negative rational, accurate to float64 even when q itself overflows float64."""
    if q == 0:
        return 0.0
    # scale by an even power of two so the value is representable, then undo
    e = (q.numerator.bit_length() - q.denominator.bit_length()) // 2 * 2
    s = q / (Fraction(2) ** e) if e >= 0 else q * (Fraction(2) ** (-e))
    return math.sqrt(float(s)) * 2.0 ** (e // 2)


# ---------------------------------------------------------------------- logistic objective (sklearn 1.6)
# sklearn 1.6, solver lbfgs (linear_model/_logistic.py + _linear_loss.py):
#   f(W, b) = (1/n) sum_i loss_i + (1 / (2 C n)) ||W||_F^2      (intercept b not penalized; C = inf -> no penalty)
#   binary  : K = 1 row, z = X w + b, loss = log(1 + exp(z)) - y z, y in {0, 1} (1 == classes_[1])
#   K >= 3  : multinomial, z_k = X w_k + b_k, loss = logsumexp(z) - z_y
#   L-BFGS-B stops when max |grad f| <= tol (gtol = tol) or relative decrease <= 64 eps (ftol).
def lr_logits(W: np.ndarray, b: np.ndarray, X: np.ndarray) -> np.ndarray:
    return X @ W.T + b[None, :]


def lr_proba(W: np.ndarray, b: np.ndarray, X: np.ndarray) -> np.ndarray:
    Z = lr_logits(W, b, X)
    if W.shape[0] == 1:
        z = Z[:, 0]
        p1 = np.where(z >= 0, 1.0 / (1.0 + np.exp(-np.abs(z))), np.exp(-np.abs(z)) / (1.0 + np.exp(-np.abs(z))))
        return np.stack([1.0 - p1, p1], axis=1)
    Z = Z - Z.max(axis=1, keepdims=True)
    E = np.exp(Z)
    return E / E.sum(axis=1, keepdims=True)


def lr_objective_grad(W, b, X, yidx, C, fit_intercept):
    """Objective value and gradient (gW, gb) of sklearn's lbfgs objective. yidx: class index per row."""
    n = X.shape[0]
    lam = 0.0 if math.isinf(C) else 1.0 / (C * n)
    Z = lr_logits(W, b, X)
    K = W.shape[0]
    if K == 1:
        z = Z[:, 0]
        t = (yidx == 1).astype(float)
        loss = np.logaddexp(0.0, z) - t * z
        p1 = lr_proba(W, b, X)[:, 1]
        R = (p1 - t)[:, None]
    else:
        m = Z.max(axis=1, keepdims=True)
        lse = (m[:, 0] + np.log(np.exp(Z - m).sum(axis=1)))
        loss = lse - Z[np.arange(n), yidx]
        P = lr_proba(W, b, X)
        T = np.zeros_like(P)
        T[np.arange(n), yidx] = 1.0
        R = P - T
    f = loss.mean() + 0.5 * lam * float((W * W).sum())
    gW = R.T @ X / n + lam * W
    gb = R.mean(axis=0) if fit_intercept else np.zeros(K)
    return f, gW, gb


def lr_hessian(W, b, X, yidx, C, fit_intercept):
    """Dense Hessian of the objective w.r.t. theta = [W row-major, b] (b omitted when not fit_intercept)."""
    n, d = X.shape
    K = W.shape[0]
    lam = 0.0 if math.isinf(C) else 1.0 / (C * n)
    Xa = np.hstack([X, np.ones((n, 1))]) if fit_intercept else X
    q = Xa.shape[1]
    P = lr_proba(W, b, X)
    if K == 1:
        s = P[:, 1] * P[:, 0]
        H = (Xa * s[:, None]).T @ Xa / n
        reg = np.full(q, lam)
        if fit_intercept:
            reg[-1] = 0.0
        return H + np.diag(reg), [list(range(q))]
    # multinomial: blocks (k, l): sum_i (p_ik (delta_kl - p_il)) xa_i xa_i^T / n
    H = np.zeros((K * q, K * q))
    for k in range(K):
        for l in range(K):
            s = P[:, k] * ((1.0 if k == l else 0.0) - P[:, l])
            H[k * q:(k + 1) * q, l * q:(l + 1) * q] = (Xa * s[:, None]).T @ Xa / n
    reg = np.tile(np.r_[np.full(d, lam), [0.0] if fit_intercept else []], K)
    return H + np.diag(reg), None


def pack(W, b, fit_intercept):
    K, d = W.shape
    return np.concatenate([np.r_[W[k], [b[k]] if fit_intercept else []] for k in range(K)])


def unpack(theta, K, d, fit_intercept):
    q = d + (1 if fit_intercept else 0)
    T = theta.reshape(K, q)
    W = T[:, :d].copy()
    b = T[:, d].copy() if fit_intercept else np.zeros(K)
    return W, b


def lr_optimum(X, yidx, K_classes, C, fit_intercept, W0=None, b0=None):
    """High-accuracy minimizer: Newton iterations with a min-norm (pinv) step and backtracking, from a warm start.
    Multinomial solutions are put in sklearn's gauge (sum over classes of W and of b equal 0)."""
    n, d = X.shape
    K = 1 if K_classes == 2 else K_classes
    W = np.zeros((K, d)) if W0 is None else W0.copy()
    b = np.zeros(K) if b0 is None else b0.copy()
    for _ in range(200):
        f, gW, gb = lr_objective_grad(W, b, X, yidx, C, fit_intercept)
        g = pack(gW, gb, fit_intercept)
        if np.max(np.abs(g)) < 1e-15:
            break
        H, _ = lr_hessian(W, b, X, yidx, C, fit_intercept)
        step = -np.linalg.lstsq(H, g, rcond=1e-14)[0]
        t = 1.0
        theta = pack(W, b, fit_intercept)
        while True:
            W2, b2 = unpack(theta + t * step, K, d, fit_intercept)
            f2, gW2, gb2 = lr_objective_grad(W2, b2, X, yidx, C, fit_intercept)
            # Armijo, or (near the optimum, where f no longer resolves the decrease) a halved gradient norm
            g2 = float(np.max(np.abs(pack(gW2, gb2, fit_intercept))))
            if f2 <= f + 1e-4 * t * float(g @ step) or g2 <= 0.5 * float(np.max(np.abs(g))) or t < 1e-12:
                break
            t *= 0.5
        if t < 1e-12:
            break
        W, b = W2, b2
    if K > 1:
        W = W - W.mean(axis=0, keepdims=True) if math.isinf(C) else W
        b = b - b.mean()
    f, gW, gb = lr_objective_grad(W, b, X, yidx, C, fit_intercept)
    return W, b, float(np.max(np.abs(pack(gW, gb, fit_intercept))))


def lr_sensitivity(W, b, X_eval, X, yidx, C, fit_intercept):
    """First-order bounds: for any parameters whose gradient satisfies max|g| <= tau, the decision values and
    probabilities at X_eval differ from the optimum by at most (dfPerTau * tau) and (probaPerTau * tau)."""
    K = W.shape[0]
    H, _ = lr_hessian(W, b, X, yidx, C, fit_intercept)
    Hp = np.linalg.pinv(H, rcond=1e-12, hermitian=True)
    nrm = float(np.linalg.norm(Hp, 2))
    P = H.shape[0]
    Xa = np.hstack([X_eval, np.ones((X_eval.shape[0], 1))]) if fit_intercept else X_eval
    xmax = float(np.max(np.linalg.norm(Xa, axis=1)))
    df = xmax * nrm * math.sqrt(P)
    return df, df * (0.25 if K == 1 else 0.5)


def top_two_gap(P: np.ndarray) -> np.ndarray:
    S = np.sort(P, axis=1)
    return S[:, -1] - S[:, -2]


# ------------------------------------------------------------------------------ least-squares diagnostics
def safe_norm(v) -> float:
    """2-norm without overflow/underflow (numpy's norm squares the entries)."""
    v = np.asarray(v, dtype=float).ravel()
    m = float(np.max(np.abs(v))) if v.size else 0.0
    if m == 0.0 or not math.isfinite(m):
        return m
    return float(np.linalg.norm(v / m)) * m


def ls_diag(X, y, coef, icpt, fit_intercept, alpha=None) -> dict:
    """Diagnostics used by the tolerance formula (CRITERIA.md section 3):
    kappa = condition number that governs the attainable accuracy of a backward-stable solver.
      LinearRegression / Ridge(alpha=0): sigma_1 / sigma_r over singular values above sklearn's cutoff max(n, d) * eps * sigma_1
      Ridge(alpha>0): sqrt((sigma_1^2 + alpha) / (sigma_min^2 + alpha)), sigma_min = 0 when the design has a null space."""
    X = np.asarray(X, dtype=float)
    n, d = X.shape
    A = X - X.mean(axis=0) if fit_intercept else X
    sA = max(float(np.max(np.abs(A))), 1e-300) if A.size else 1.0
    s = np.linalg.svd(A / sA, compute_uv=False) * sA if A.size else np.zeros(0)
    s1 = float(s[0]) if s.size else 0.0
    if alpha is None or alpha == 0:
        keep = s[s > max(n, d) * EPS * s1] if s1 > 0 else s[:0]
        kappa = float(keep[0] / keep[-1]) if keep.size else 1.0
    else:
        null_space = d > (n - 1 if fit_intercept else n) or (s.size and s[-1] == 0)
        smin = 0.0 if null_space else float(s[-1])
        t = s1 if s1 > 0 else 1.0  # scale to avoid overflow of sigma^2
        a = alpha / t / t
        kappa = math.sqrt((1.0 + a) / ((smin / t) ** 2 + a)) if (smin > 0 or a > 0) else math.inf
    r = np.asarray(y, dtype=float) - X @ np.asarray(coef, dtype=float) - icpt
    return {"kappa": kappa, "normA": s1, "singularValues": s, "xMean": X.mean(axis=0),
            "residualNorm": safe_norm(r), "yNorm": safe_norm(y), "coefNorm": safe_norm(coef)}

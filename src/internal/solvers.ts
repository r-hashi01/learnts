/**
 * Contract between the estimator classes (`src/linear-model/`) and the numerical core
 * (`src/internal/`). Inputs are already validated by `core/matrix.ts`:
 * finite, rectangular, rows >= 1, cols >= 1, lengths consistent. Implementations must not mutate inputs.
 *
 * Numerical helpers (QR, Cholesky, SVD, L-BFGS / Newton, ...) live under `src/internal/linalg/` and
 * `src/internal/optimize/` and are not part of the public API.
 *
 * Methods:
 * - Least squares and ridge: center (with intercept), scale by powers of two, thin SVD by pivoted Householder QR +
 *   one-sided Jacobi, then the spectral solution (truncated pseudo-inverse / ridge filter s / (s^2 + alpha)).
 * - Logistic: damped Newton in standardized coordinates (dense Cholesky, or preconditioned CG for large problems),
 *   run to the optimum at machine-precision level rather than stopped at sklearn's loose lbfgs tolerance.
 *
 * Never returns silently wrong numbers: unrecoverable cases throw NumericalError, recoverable ones add a FitWarning
 * with one of the codes "rank-deficient", "constant-feature", "ill-conditioned", "convergence", "separation".
 */
import { NumericalError } from "../core/errors.js";
import type { DenseMatrix, FitWarning } from "../core/types.js";
import { centerInPlace, centeredDesign, maxAbsOf, norm2, pow2ScaleFor, robustMean } from "./linalg/design.js";
import { pivotedQR, applyQ } from "./linalg/qr.js";
import { thinSVD } from "./linalg/svd.js";
import { LogisticProblem } from "./optimize/logistic.js";
import { newton } from "./optimize/newton.js";

const EPS = 2.220446049250313e-16;
/**
 * Coefficients are flagged "ill-conditioned" when the first-order relative perturbation bound of the problem
 * (classically eps * (kappa / cos(theta) + kappa^2 tan(theta)) for least squares) exceeds this value, i.e. when
 * double-precision rounding of the data alone could move the coefficients by more than ~1e-7 relative.
 */
export const ILL_CONDITIONED_BOUND = 1e-7;

export interface LinearFit {
  readonly coef: Float64Array; // length = X.cols
  readonly intercept: number; // 0 when fitIntercept is false
  readonly warnings: readonly FitWarning[];
}

export interface LeastSquaresFit extends LinearFit {
  /** Numerical rank of the (centered, when fitIntercept) design matrix, as sklearn's `rank_`. */
  readonly rank: number;
  /** Singular values of the (centered) design matrix, descending, as sklearn's `singular_`. */
  readonly singularValues: Float64Array;
}

/**
 * Ordinary least squares with the semantics of sklearn `LinearRegression` (min-norm solution when rank-deficient).
 * rank = #{s_i > max(n, p) * eps * s_0} as sklearn's lstsq call; singularValues are those of the centered X.
 * Warnings: "rank-deficient" (rank < p: min-norm answer, as sklearn), "constant-feature" (with an intercept),
 * "ill-conditioned" (coefficients sensitive beyond ILL_CONDITIONED_BOUND). Throws NumericalError on overflow.
 */
export function fitLeastSquares(X: DenseMatrix, y: Float64Array, opts: { readonly fitIntercept: boolean }): LeastSquaresFit {
  const sys = prepare(X, y, opts.fitIntercept);
  const { n, p, svd, sa, sy } = sys;
  const s = svd.s;
  const s0 = s.length > 0 ? s[0]! : 0;
  // sklearn: scipy.linalg.lstsq(X, y, cond=max(X.shape) * eps); gelsd treats s_i <= cond * s_0 as zero.
  const cutoff = Math.max(n, p) * EPS * s0;
  let rank = 0;
  while (rank < s.length && s[rank]! > cutoff) rank++;
  const h = new Float64Array(s.length);
  for (let i = 0; i < rank; i++) h[i] = 1 / (s[i]! * s[i]!);
  const coefScaled = spectralSolve(sys, h);
  const warnings: FitWarning[] = [];
  constantFeatureWarning(sys, warnings);
  if (rank < p) {
    const why = n - (opts.fitIntercept ? 1 : 0) < p ? ` (only ${n} sample(s) for ${p} feature(s))` : "";
    warnings.push({
      code: "rank-deficient",
      message:
        `The ${opts.fitIntercept ? "centered " : ""}design matrix has numerical rank ${rank} < ${p} features${why}; ` +
        "the coefficients are not unique. Returned the minimum-norm least-squares solution, as sklearn (scipy.linalg.lstsq) does.",
    });
  }
  if (rank > 0) {
    const sr = s[rank - 1]!;
    // Only the normwise bound of the problem actually solved is used. A smaller bound of the column-equilibrated
    // problem (0.1.2) measured the error of D^-1 x, which hides the error of coefficients on small-norm columns
    // (12 near-collinear points with columns 1e6 apart: 0.4% error without a warning); nothing in the SVD-based solve
    // guarantees column-wise accuracy.
    const bound = perturbationBound(sys, coefScaled, s0, 1 / sr, 1 / (sr * sr));
    if (bound > ILL_CONDITIONED_BOUND) {
      warnings.push({
        code: "ill-conditioned",
        message:
          `The least-squares problem is ill-conditioned (condition number ~${(s0 / sr).toExponential(1)}); ` +
          `the coefficients may carry a relative error up to ~${upperExp(bound)}. Predictions are more reliable than individual coefficients.`,
      });
    }
  }
  const singularValues = new Float64Array(s.length);
  for (let i = 0; i < s.length; i++) singularValues[i] = s[i]! / sa;
  return { ...finish(sys, coefScaled, warnings), rank, singularValues };
}

/**
 * L2-penalized least squares with the semantics of sklearn `Ridge` (intercept not penalized): the unique solution of
 * (Xc^T Xc + alpha I) w = Xc^T yc, computed from the SVD (sklearn's dense default solves the same system by Cholesky).
 * alpha = 0 returns exactly `fitLeastSquares` (min-norm with "rank-deficient" when singular), where sklearn's Cholesky
 * may return an arbitrary roundoff-driven answer. Warning: "ill-conditioned" (e.g. tiny alpha on a singular design).
 */
export function fitRidge(X: DenseMatrix, y: Float64Array, opts: { readonly alpha: number; readonly fitIntercept: boolean }): LinearFit {
  const alpha = opts.alpha;
  if (!(alpha >= 0) || !Number.isFinite(alpha)) throw new NumericalError(`fitRidge: alpha must be finite and >= 0, got ${alpha}.`);
  if (alpha === 0) {
    // sklearn solves the normal equations by Cholesky and falls back to an SVD pseudo-inverse when they are
    // singular. The well-defined answer in both branches is the least-squares solution (minimum norm when
    // rank-deficient), which is what LinearRegression returns.
    const ls = fitLeastSquares(X, y, opts);
    return { coef: ls.coef, intercept: ls.intercept, warnings: ls.warnings };
  }
  const sys = prepare(X, y, opts.fitIntercept);
  const { p, svd, sa } = sys;
  const s = svd.s;
  const alphaScaled = alpha * sa * sa;
  const h = new Float64Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const d = s[i]! * s[i]! + alphaScaled;
    h[i] = d > 0 && Number.isFinite(d) ? 1 / d : 0;
  }
  const coefScaled = spectralSolve(sys, h);
  const warnings: FitWarning[] = [];
  // x = (A^T A + alpha I)^{-1} A^T c: ||(A^T A + alpha I)^{-1} A^T|| = max s/(s^2 + alpha), ||(A^T A + alpha I)^{-1}|| = 1/(s_min^2 + alpha).
  const s0 = s.length > 0 ? s[0]! : 0;
  let phi = 0;
  for (let i = 0; i < s.length; i++) phi = Math.max(phi, s[i]! * h[i]!);
  const sMin = s.length === p ? s[p - 1]! : 0;
  // Normwise bound only (see fitLeastSquares: the column-equilibrated bound let near-collinear inputs with very different column scales through silently).
  const bound = perturbationBound(sys, coefScaled, s0, phi, 1 / (sMin * sMin + alphaScaled));
  if (bound > ILL_CONDITIONED_BOUND) {
    warnings.push({
      code: "ill-conditioned",
      message:
        `The ridge system is ill-conditioned for alpha=${alpha} (condition number of X^T X + alpha I ~${((s0 * s0 + alphaScaled) / (sMin * sMin + alphaScaled)).toExponential(1)}); ` +
        `the coefficients may carry a relative error up to ~${upperExp(bound)}.`,
    });
  }
  return finish(sys, coefScaled, warnings);
}

interface ScaledSystem {
  readonly n: number;
  readonly p: number;
  readonly fitIntercept: boolean;
  /** Centered (if fitIntercept) and scaled design, column-major. */
  readonly A: Float64Array;
  /** Centered (if fitIntercept) and scaled target. */
  readonly c: Float64Array;
  /** Means as unevaluated sums: column j of X has mean xMean[j] + xMeanLo[j], y has mean yMean + yMeanLo. */
  readonly xMean: Float64Array;
  readonly xMeanLo: Float64Array;
  readonly yMean: number;
  readonly yMeanLo: number;
  readonly constantColumns: readonly number[];
  /** A = sa * (X - xMean - xMeanLo), c = sy * (y - yMean - yMeanLo); sa, sy powers of two. */
  readonly sa: number;
  readonly sy: number;
  readonly svd: ReturnType<typeof thinSVD>;
}

function prepare(X: DenseMatrix, y: Float64Array, fitIntercept: boolean): ScaledSystem {
  const n = X.rows;
  const p = X.cols;
  // Centering in two passes (mean = hi + lo, see centerInPlace): with one pass, columns whose mean is ~1e10 times their
  // spread kept a shift of eps * mean that no bound accounted for.
  const { A, xMean, xMeanLo, constantColumns } = centeredDesign(X.data, n, p, fitIntercept);
  const yMean = fitIntercept ? robustMean(n, (i) => y[i]!) : 0;
  const c = new Float64Array(n);
  for (let i = 0; i < n; i++) c[i] = y[i]! - yMean;
  const yMeanLo = fitIntercept ? centerInPlace(c, 0, n) : 0;
  if (!Number.isFinite(maxAbsOf(A)) || !Number.isFinite(maxAbsOf(c))) {
    throw new NumericalError("Input magnitudes are too large: centering overflowed the double-precision range.");
  }
  const sa = pow2ScaleFor(maxAbsOf(A));
  const sy = pow2ScaleFor(maxAbsOf(c));
  for (let i = 0; i < A.length; i++) A[i]! *= sa;
  for (let i = 0; i < n; i++) c[i]! *= sy;
  const svd = thinSVD(A, n, p);
  if (!svd.converged) throw new NumericalError("The SVD (one-sided Jacobi) did not converge.");
  return { n, p, fitIntercept, A, c, xMean, xMeanLo, yMean, yMeanLo, constantColumns, sa, sy, svd };
}

/** x = sum_i v_i * z_i * h_i where z_i = s_i (u_i . c): h = 1/s^2 (least squares) or 1/(s^2 + alpha) (ridge). */
function spectralSolve(sys: ScaledSystem, h: Float64Array): Float64Array {
  const { p, svd } = sys;
  const z = svd.scaledUty(sys.c);
  const x = new Float64Array(p);
  for (let i = 0; i < svd.k; i++) {
    const w = z[i]! * h[i]!;
    if (w === 0) continue;
    const off = i * p;
    for (let j = 0; j < p; j++) x[j]! += svd.V[off + j]! * w;
  }
  return x;
}

/**
 * First-order relative error bound of x = (A^T A + alpha I)^{-1} A^T c under normwise relative perturbations u of A
 * and c (the backward error of centering and the SVD-based solve, u = BACKWARD_ERROR_FACTOR * eps):
 *   u * ( phi ||A|| + phi ||c|| / ||x|| + ||A|| ||r|| / ((s_min^2 + alpha) ||x||) ),
 * with phi = ||(A^T A + alpha I)^{-1} A^T||, r = c - A x. For least squares (alpha = 0) this is the classical
 * eps * (2 kappa / cos(theta) + kappa^2 tan(theta)) bound up to constants. It bounds the normwise relative error of the
 * coefficients actually returned. 0.1.2 also took the smaller bound of the column-equilibrated problem, which measures
 * D^-1 x instead and hid errors on small-norm columns (found by an external review); a column-wise sharpening (sum_j ||a_j|| |x_j| for
 * ||A|| ||x||) was tried in 0.2.0 but the one-sided Jacobi rotations mix columns, so only the normwise model is safe.
 */
function perturbationBound(sys: ScaledSystem, x: Float64Array, normA: number, phi: number, invMin2: number): number {
  const xn = norm2(x);
  if (xn === 0) return 0;
  const rn = norm2(residual(sys.A, sys.n, sys.p, x, sys.c));
  const cn = norm2(sys.c);
  return BACKWARD_ERROR_FACTOR * EPS * (phi * normA + (phi * cn) / xn + (normA * rn * invMin2) / xn);
}

/**
 * The data perturbation that the computed coefficients are exact for is a few eps, not one: the two centering passes,
 * the pivoted QR and the Jacobi rotations each add rounding of order eps. Measured against exact rational solutions
 * (2,490 random near-collinear and large-offset problems, n = 6 to 2,000, p = 1 to 5, alpha = 0 to 100), the error
 * reached 2.6 times the bound with factor 1 on well-conditioned problems and 0.73 times it on ill-conditioned ones;
 * with 4 the bound is above every measured error, so the message's estimate is an upper estimate.
 */
const BACKWARD_ERROR_FACTOR = 4;

/** x.toExponential(1), rounded up, so a printed bound is never below the computed one. Exported for tests. */
export function upperExp(x: number): string {
  const s = x.toExponential(1);
  if (!(Number(s) < x)) return s;
  const [m, e] = s.split("e") as [string, string];
  const up = Math.round(Number(m) * 10 + 1) / 10;
  return up >= 10 ? `1.0e${Number(e) + 1 >= 0 ? "+" : ""}${Number(e) + 1}` : `${up.toFixed(1)}e${e}`;
}

function residual(A: Float64Array, n: number, p: number, x: Float64Array, c: Float64Array): Float64Array {
  const r = Float64Array.from(c);
  for (let j = 0; j < p; j++) {
    const xj = x[j]!;
    if (xj === 0) continue;
    for (let i = 0; i < n; i++) r[i]! -= A[i + j * n]! * xj;
  }
  return r;
}

function constantFeatureWarning(sys: ScaledSystem, warnings: FitWarning[]): void {
  if (!sys.fitIntercept || sys.constantColumns.length === 0 || sys.n < 2) return;
  const cols = sys.constantColumns;
  const list = cols.slice(0, 10).join(", ") + (cols.length > 10 ? ", ..." : "");
  warnings.push({
    code: "constant-feature",
    message: `Feature(s) ${list} are constant; with an intercept their coefficient is not identifiable and is set to 0.`,
  });
}

function finish(sys: ScaledSystem, coefScaled: Float64Array, warnings: FitWarning[]): LinearFit {
  const { p, sa, sy, xMean, xMeanLo, yMean, yMeanLo } = sys;
  const coef = new Float64Array(p);
  const ratio = sa / sy;
  for (let j = 0; j < p; j++) coef[j] = coefScaled[j]! * ratio;
  let intercept = 0;
  if (sys.fitIntercept) {
    // b = mean(y) - mean(X) . coef with the same two-part means the data were centered with: the large parts cancel
    // first (error ~eps * (|ymean| + sum |xmean_j coef_j|), the scale of b's own condition), then the low parts.
    let hi = yMean;
    let lo = yMeanLo;
    for (let j = 0; j < p; j++) {
      hi -= xMean[j]! * coef[j]!;
      lo -= xMeanLo[j]! * coef[j]!;
    }
    intercept = hi + lo;
  }
  if (!Number.isFinite(intercept) || !Number.isFinite(maxAbsOf(coef))) {
    throw new NumericalError("The solution overflowed the double-precision range; rescale the inputs.");
  }
  return { coef, intercept, warnings };
}

export interface LogisticFitOptions {
  /** Inverse regularization strength (sklearn `C`). `Infinity` means no penalty. */
  readonly C: number;
  readonly fitIntercept: boolean;
  readonly maxIter: number;
  readonly tol: number;
}

export interface LogisticFit {
  /**
   * Row-major coefficients. Binary (nClasses === 2): 1 x cols, the log-odds of class index 1.
   * Multiclass (nClasses >= 3): nClasses x cols, multinomial (softmax) parameterization.
   */
  readonly coef: DenseMatrix;
  /** Length 1 for binary, nClasses for multiclass. Zeros when fitIntercept is false. */
  readonly intercept: Float64Array;
  readonly nIter: number;
  readonly converged: boolean;
  readonly warnings: readonly FitWarning[];
}

/**
 * Penalized maximum-likelihood logistic regression with the objective of sklearn `LogisticRegression`
 * (penalty "l2", multinomial for >= 3 classes, intercept not penalized).
 * `yIndex[i]` is the class index in `[0, nClasses)`; `nClasses >= 2` is guaranteed by the caller.
 *
 * Solver: Newton's method (not lbfgs), iterated until the step / gradient reaches the floating-point floor, so the
 * result is the optimum itself; sklearn's lbfgs with tol=1e-4 stops measurably short of it. `nIter` counts Newton
 * iterations (<= maxIter). `converged` is true when that floor was reached (the gradient cannot be reduced further in
 * floating point), including by the last step that maxIter allows, or when the line search stalled with max |gradient|
 * of sklearn's objective <= tol; stopping at maxIter short of the floor is never converged, whatever tol. Otherwise a "convergence" warning is added. `tol` does not stop the iteration early.
 * Multinomial coefficients and intercepts sum to zero over classes (the representative lbfgs started from zero
 * converges to).
 *
 * Without a penalty (C = Infinity): complete separation throws NumericalError (no MLE exists); quasi-complete
 * separation adds a "separation" warning; a rank-deficient design returns the minimum-norm minimizer with a
 * "rank-deficient" warning; an ill-conditioned one adds "ill-conditioned".
 */
export function fitLogistic(X: DenseMatrix, yIndex: Int32Array, nClasses: number, opts: LogisticFitOptions): LogisticFit {
  return fitLogisticInternal(X, yIndex, nClasses, opts);
}

/** Internal knobs, for tests. */
export interface LogisticInternalOptions {
  /** Force the Newton direction solver (default: dense Cholesky for small problems, CG otherwise). */
  readonly direction?: "dense" | "cg";
}

/** Above this the Newton system is solved by preconditioned CG instead of a dense Cholesky factorization. */
function chooseDirection(n: number, q: number, K: number): "dense" | "cg" {
  // Forming the dense Hessian costs ~n q^2 K (K + 1) / 2 per Newton iteration; CG costs ~4 n K q per Hessian-vector
  // product and needs only a few of them with the sampled-Hessian preconditioner (optimize/logistic.ts). Small problems
  // always use the exact dense direction.
  const dim = q * K;
  if (dim > 1500) return "cg";
  const denseCost = (n * q * q * K * (K + 1)) / 2;
  if (denseCost <= 2e7) return "dense";
  return denseCost <= 2e8 && q * (K + 1) < 64 ? "dense" : "cg";
}

export function fitLogisticInternal(
  X: DenseMatrix,
  yIndex: Int32Array,
  nClasses: number,
  opts: LogisticFitOptions,
  internal: LogisticInternalOptions = {},
): LogisticFit {
  const { C, fitIntercept, maxIter, tol } = opts;
  if (!(C > 0)) throw new NumericalError(`fitLogistic: C must be > 0 (Infinity for no penalty), got ${C}.`);
  const unpenalized = C === Infinity;
  const prob = new LogisticProblem(X, yIndex, nClasses, C, fitIntercept);
  const separationError = () =>
    new NumericalError(
      "The classes are linearly separable, so the unpenalized (penalty 'none') maximum-likelihood estimate does not exist: " +
        "the likelihood keeps increasing as the coefficients grow without bound. Use penalty 'l2' with a finite C.",
    );
  const history: Float64Array[] = [];
  const res = newton(prob, {
    maxIter,
    noiseTerms: prob.n,
    direction: internal.direction ?? chooseDirection(prob.n, prob.q, prob.K),
    onStep: (xk, _f) => {
      if (unpenalized) history.push(Float64Array.from(xk));
      // With no penalty, a loss sum below log 2 means every sample has its own class strictly on top: a certificate
      // of complete separation. Conversely, without separation the loss sum can never drop below log 2.
      if (unpenalized && prob.lossSum < Math.LN2 && prob.separatesAll()) throw separationError();
    },
  });
  const x = Float64Array.from(res.x);
  prob.centerClasses(x);
  const warnings: FitWarning[] = [];
  let { coef, intercept } = prob.toOriginal(x);
  if (unpenalized) {
    const analysis = designRankAnalysis(prob);
    if (analysis.rank < prob.q) {
      minimumNormProjection(prob, analysis.rowBasis, coef, intercept);
      warnings.push({
        code: "rank-deficient",
        message:
          `With penalty 'none' the design${fitIntercept ? " (with the intercept column)" : ""} has numerical rank ${analysis.rank} < ${prob.q} ` +
          "parameters, so the coefficients are not unique. Returned the minimum-norm minimizer (the one gradient-based solvers started " +
          "from zero, such as sklearn's lbfgs, approach); predicted probabilities do not depend on this choice.",
      });
    } else if (analysis.condition > 1e7) {
      warnings.push({
        code: "ill-conditioned",
        message:
          `With penalty 'none' the standardized design is ill-conditioned (condition number ~${analysis.condition.toExponential(1)}); ` +
          "individual coefficients are poorly determined. Predicted probabilities are more reliable.",
      });
    }
    // Divergence check: the change of the iterates over the second half of the run is a direction along which the
    // likelihood increased. If it is a separating direction, no maximum-likelihood estimate exists.
    if (history.length >= 4) {
      const last = history[history.length - 1]!;
      const mid = history[Math.floor(history.length / 2)]!;
      const u = new Float64Array(last.length);
      for (let i = 0; i < u.length; i++) u[i] = last[i]! - mid[i]!;
      const kind = prob.separatingDirection(u);
      if (kind === "complete") throw separationError();
      if (kind === "quasi") {
        warnings.push({
          code: "separation",
          message:
            "With penalty 'none' the classes are quasi-completely separated: the likelihood keeps increasing as some coefficients grow " +
            "without bound, so the maximum-likelihood estimate does not exist. The returned coefficients stop where the fitted " +
            "probabilities of the separated samples are numerically 0 or 1; along the separating direction they are arbitrary. " +
            "Use penalty 'l2' with a finite C for meaningful coefficients.",
        });
      }
    }
  }
  const gradMax = prob.originalGradMaxAbs(res.g);
  // Converged = the Newton iteration reached its floating-point floor (possibly with its last allowed step). Stopping at
  // maxIter short of the floor is never reported as converged, whatever the gradient against tol. `tol` only rescues a stalled line search (no further decrease of f is representable) whose
  // gradient already satisfies sklearn's criterion max |gradient| <= tol.
  const converged = res.converged || (res.stalled && gradMax <= tol);
  if (!converged) {
    const why = res.stalled
      ? `the line search stalled after ${res.nIter} Newton iteration(s) with max |gradient| ${gradMax.toExponential(2)} > tol ${tol}`
      : `the solver did not converge within maxIter=${maxIter} Newton iterations (max |gradient| ${gradMax.toExponential(2)})`;
    warnings.push({
      code: "convergence",
      message: `${why[0]!.toUpperCase()}${why.slice(1)}. Increase maxIter, or check the data for separation or extreme scaling.`,
    });
  }
  if (!Number.isFinite(maxAbsOf(coef)) || !Number.isFinite(maxAbsOf(intercept))) {
    throw new NumericalError("The logistic regression solution overflowed the double-precision range.");
  }
  if (!fitIntercept) intercept = new Float64Array(prob.K);
  return {
    coef: { rows: prob.K, cols: prob.p, data: coef },
    intercept,
    nIter: res.nIter,
    converged,
    warnings,
  };
}

/**
 * Rank and condition number of the column-equilibrated design [X~, 1] (scale-invariant notion of collinearity),
 * and an orthonormal basis (q x r, column-major) of the row space of the ORIGINAL design [X, 1] in original coordinates.
 */
function designRankAnalysis(prob: LogisticProblem): { rank: number; condition: number; rowBasis: Float64Array } {
  const { n, p, q, Xt, mu, sigma, fitIntercept } = prob;
  const E = new Float64Array(n * q);
  const colNorm = new Float64Array(q);
  for (let j = 0; j < p; j++) {
    for (let i = 0; i < n; i++) E[i + j * n] = Xt[i * p + j]!;
    colNorm[j] = norm2(E.subarray(j * n, j * n + n));
  }
  if (fitIntercept) {
    for (let i = 0; i < n; i++) E[i + p * n] = 1;
    colNorm[p] = Math.sqrt(n);
  }
  for (let j = 0; j < q; j++) {
    const s = colNorm[j]! > 0 ? 1 / colNorm[j]! : 0;
    for (let i = 0; i < n; i++) E[i + j * n]! *= s;
  }
  const svd = thinSVD(E, n, q);
  const s = svd.s;
  const s0 = s[0] ?? 0;
  const cutoff = Math.max(n, q) * EPS * s0;
  let rank = 0;
  while (rank < s.length && s[rank]! > cutoff) rank++;
  const condition = rank > 0 ? s0 / s[rank - 1]! : Infinity;
  if (rank === q) return { rank, condition, rowBasis: new Float64Array(0) };
  // Row space of the original design = A^T E^{-1} range(V_r), with theta~ = A theta (w~ = sigma w, b~ = b + mu.w).
  const M = new Float64Array(q * rank);
  for (let r = 0; r < rank; r++) {
    const v = new Float64Array(q);
    for (let j = 0; j < q; j++) v[j] = svd.V[r * q + j]! * colNorm[j]!;
    const vb = fitIntercept ? v[p]! : 0;
    for (let j = 0; j < p; j++) M[r * q + j] = sigma[j]! * v[j]! + mu[j]! * vb;
    if (fitIntercept) M[r * q + p] = vb;
    // Column scaling does not change the span; it keeps the QR below free of overflow.
    const sc = pow2ScaleFor(maxAbsOf(M.subarray(r * q, r * q + q)));
    for (let j = 0; j < q; j++) M[r * q + j]! *= sc;
  }
  // Orthonormalize the columns of M (q x rank) by Householder QR: the first `rank` columns of Q.
  const f = pivotedQR(M, q, rank, false);
  const B = new Float64Array(q * rank);
  const col = new Float64Array(q);
  for (let r = 0; r < rank; r++) {
    col.fill(0);
    col[r] = 1;
    applyQ(f, col);
    B.set(col, r * q);
  }
  return { rank, condition, rowBasis: B };
}

/** Replace each class's (coef, intercept) by its projection onto the row space of the original design. */
function minimumNormProjection(prob: LogisticProblem, B: Float64Array, coef: Float64Array, intercept: Float64Array): void {
  const { p, q, K, fitIntercept } = prob;
  const rank = B.length / q;
  const theta = new Float64Array(q);
  for (let k = 0; k < K; k++) {
    for (let j = 0; j < p; j++) theta[j] = coef[k * p + j]!;
    if (fitIntercept) theta[p] = intercept[k]!;
    const out = new Float64Array(q);
    for (let r = 0; r < rank; r++) {
      let d = 0;
      for (let j = 0; j < q; j++) d += B[r * q + j]! * theta[j]!;
      for (let j = 0; j < q; j++) out[j]! += B[r * q + j]! * d;
    }
    for (let j = 0; j < p; j++) coef[k * p + j] = out[j]!;
    if (fitIntercept) intercept[k] = out[p]!;
  }
}

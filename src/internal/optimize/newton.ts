/**
 * Damped Newton's method for smooth convex problems, with a dense Cholesky direction (small problems)
 * or a Jacobi-preconditioned conjugate-gradient direction (truncated Newton, large problems), and an
 * Armijo backtracking line search. Newton converges quadratically, so it is run to the optimum at
 * (close to) machine precision instead of stopping at a loose gradient tolerance.
 */
import { cholesky, choleskySolve } from "../linalg/cholesky.js";
import { thinSVD } from "../linalg/svd.js";

const EPS = 2.220446049250313e-16;

export interface SmoothConvexProblem {
  readonly dim: number;
  /** f(x); writes the gradient into `g`. Caches whatever `hessian` / `hessVec` need at this x. */
  evaluate(x: Float64Array, g: Float64Array): number;
  /** Dense Hessian (row-major dim x dim, full) at the last evaluated x. */
  hessian(): Float64Array;
  /** out = H v at the last evaluated x. */
  hessVec(v: Float64Array, out: Float64Array): void;
  /** Diagonal of H at the last evaluated x (used as the CG preconditioner; it must preserve the subspace of `project`). */
  hessDiag(out: Float64Array): void;
  /** Optional: project a direction onto the subspace the iterates live in (e.g. removing non-identifiable directions). */
  project?(v: Float64Array): void;
  /**
   * Optional: a square root J (column-major rows x dim, J^T J = H up to directions removed by `project`) at the last
   * evaluated x. Used when H is too ill-conditioned for Cholesky: the SVD of J sees condition kappa(J), not kappa(J)^2.
   */
  sqrtHessian?(): { readonly J: Float64Array; readonly rows: number };
  /**
   * Optional: a symmetric positive definite approximation M of H at the last evaluated x, returned as z = M^-1 r.
   * Used as the CG preconditioner instead of the diagonal; it must preserve the subspace of `project`.
   */
  preconditioner?(): ((r: Float64Array, z: Float64Array) => void) | null;
  /** Optional: an estimate of the absolute rounding error of f at the last evaluated x (beyond eps |f| per term). */
  roundoff?(): number;
}

export interface NewtonOptions {
  readonly maxIter: number;
  readonly direction: "dense" | "cg";
  /** Called after each accepted step with the new iterate (the problem cache is at this iterate). May throw. */
  readonly onStep?: (x: Float64Array, f: number) => void;
  /**
   * Number of terms summed to evaluate f (e.g. the number of samples). Sets the rounding level of f,
   * ~ noiseTerms * eps * |f|, below which the line search can no longer certify a decrease of f.
   */
  readonly noiseTerms?: number;
}

export interface NewtonResult {
  readonly x: Float64Array;
  readonly f: number;
  readonly g: Float64Array;
  readonly nIter: number;
  /** The Newton step / decrement reached machine-precision level. */
  readonly converged: boolean;
  /** The line search could not decrease f any further (floating-point floor) before convergence was declared. */
  readonly stalled: boolean;
}

function maxAbs(v: Float64Array): number {
  let m = 0;
  for (let i = 0; i < v.length; i++) m = Math.max(m, Math.abs(v[i]!));
  return m;
}

function dot(a: Float64Array, b: Float64Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

/**
 * Solve H d = -g with Cholesky after symmetric diagonal equilibration (unit diagonal), so coordinates of very
 * different scales do not disturb the positive-definiteness test. If H is not numerically positive definite
 * (singular directions of an unpenalized problem), add the smallest working multiple of the identity
 * (Levenberg-Marquardt); the gradient has no component along exactly singular directions.
 */
function denseDirection(prob: SmoothConvexProblem, g: Float64Array): Float64Array {
  const d = prob.dim;
  const H = prob.hessian();
  const D = new Float64Array(d);
  for (let i = 0; i < d; i++) {
    const h = H[i * d + i]!;
    D[i] = h > 0 && Number.isFinite(h) ? 1 / Math.sqrt(h) : 1;
  }
  for (let i = 0; i < d; i++) for (let j = 0; j < d; j++) H[i * d + j] = H[i * d + j]! * D[i]! * D[j]!;
  let L = cholesky(H, d, d * EPS);
  if (L === null && prob.sqrtHessian) return svdDirection(prob, g);
  if (L === null) {
    const diag = new Float64Array(d);
    for (let i = 0; i < d; i++) diag[i] = H[i * d + i]!;
    for (let shift = d * EPS * 16; L === null && shift <= 1; shift *= 16) {
      for (let i = 0; i < d; i++) H[i * d + i] = diag[i]! + shift;
      L = cholesky(H, d, 0);
    }
  }
  const out = new Float64Array(d);
  for (let i = 0; i < d; i++) out[i] = -g[i]! * D[i]!;
  if (L !== null) choleskySolve(L, d, out);
  for (let i = 0; i < d; i++) out[i]! *= D[i]!;
  return out;
}

/**
 * d = -H^+ g from the SVD of a square root J of H (H = V S^2 V^T): accurate when kappa(H) approaches 1/eps, where
 * forming and factoring H loses the small eigenvalues. Singular values below rows * eps * s_0 are treated as zero.
 */
function svdDirection(prob: SmoothConvexProblem, g: Float64Array): Float64Array {
  const d = prob.dim;
  const { J, rows } = prob.sqrtHessian!();
  const svd = thinSVD(J, rows, d);
  const s = svd.s;
  const s0 = s[0] ?? 0;
  const cut = Math.max(rows, d) * EPS * s0;
  const out = new Float64Array(d);
  for (let i = 0; i < svd.k; i++) {
    const si = s[i]!;
    if (!(si > cut)) break;
    let vg = 0;
    for (let j = 0; j < d; j++) vg += svd.V[i * d + j]! * g[j]!;
    const w = -vg / (si * si);
    for (let j = 0; j < d; j++) out[j]! += svd.V[i * d + j]! * w;
  }
  return out;
}

/**
 * Preconditioned CG on H d = -g, stopped at residual `forcing`: min(0.1, sqrt|g|) |g| (superlinear inexact Newton), but
 * never tighter than half the gradient level `gTarget` at which the Newton loop stops (a full step with residual rho
 * leaves a gradient of about rho, so solving further is wasted work).
 */
function cgDirection(prob: SmoothConvexProblem, g: Float64Array, gTarget: number): Float64Array {
  const d = prob.dim;
  const minv = new Float64Array(d);
  let precond = prob.preconditioner?.() ?? null;
  if (precond === null) {
    const diag = new Float64Array(d);
    prob.hessDiag(diag);
    let dmax = 0;
    for (let i = 0; i < d; i++) dmax = Math.max(dmax, diag[i]!);
    const floor = (dmax > 0 ? dmax : 1) * 1e-12;
    for (let i = 0; i < d; i++) minv[i] = 1 / Math.max(diag[i]!, floor);
    precond = (r, z) => {
      for (let i = 0; i < d; i++) z[i] = minv[i]! * r[i]!;
    };
  }
  const gnorm = Math.sqrt(dot(g, g));
  const forcing = Math.max(Math.min(0.1, Math.sqrt(gnorm)) * gnorm, 0.5 * gTarget);
  const x = new Float64Array(d);
  const r = new Float64Array(d);
  for (let i = 0; i < d; i++) r[i] = -g[i]!;
  const z = new Float64Array(d);
  precond(r, z);
  const p = Float64Array.from(z);
  const Hp = new Float64Array(d);
  let rz = dot(r, z);
  const maxCg = Math.min(2 * d, 2000);
  for (let it = 0; it < maxCg; it++) {
    prob.hessVec(p, Hp);
    const pHp = dot(p, Hp);
    if (!(pHp > 0)) {
      if (it === 0) precond(r, x);
      break;
    }
    const a = rz / pHp;
    for (let i = 0; i < d; i++) {
      x[i]! += a * p[i]!;
      r[i]! -= a * Hp[i]!;
    }
    if (Math.sqrt(dot(r, r)) <= forcing) break;
    precond(r, z);
    const rzNew = dot(r, z);
    const beta = rzNew / rz;
    rz = rzNew;
    for (let i = 0; i < d; i++) p[i] = z[i]! + beta * p[i]!;
  }
  return x;
}

export function newton(prob: SmoothConvexProblem, opts: NewtonOptions): NewtonResult {
  const dim = prob.dim;
  const x = new Float64Array(dim);
  let g = new Float64Array(dim);
  let f = prob.evaluate(x, g);
  let gTrial = new Float64Array(dim);
  const xTrial = new Float64Array(dim);
  let converged = false;
  let stalled = false;
  let nIter = 0;
  const g0 = maxAbs(g);
  while (nIter < opts.maxIter) {
    // Converged when the gradient is at the floating-point floor relative to where it started.
    if (maxAbs(g) <= 1e-13 * g0) {
      converged = true;
      break;
    }
    const step = opts.direction === "dense" ? denseDirection(prob, g) : cgDirection(prob, g, 1e-13 * g0);
    prob.project?.(step);
    let gd = dot(g, step);
    if (!(gd < 0)) {
      // Not a descent direction (only possible through rounding): fall back to steepest descent.
      for (let i = 0; i < dim; i++) step[i] = -g[i]!;
      gd = dot(g, step);
    }
    const decrement = -gd; // Newton decrement squared, ~ 2 (f - f*)
    nIter++;
    let t = 1;
    let accepted = false;
    const fNoise = Math.max(Math.max(1, opts.noiseTerms ?? 1) * EPS * Math.abs(f), prob.roundoff?.() ?? 0);
    if (decrement <= 4 * fNoise) {
      // The predicted decrease is below the rounding level of f, so comparing f values is noise (an Armijo test would
      // reject the full step at random and creep along with tiny steps). Judge the full Newton step by the gradient:
      // in this quadratic regime it must cut the gradient sharply; if it cannot, the gradient is at its
      // floating-point floor, which is convergence.
      const gMax = maxAbs(g);
      for (let i = 0; i < dim; i++) xTrial[i] = x[i]! + step[i]!;
      const fTrial = prob.evaluate(xTrial, gTrial);
      if (Number.isFinite(fTrial) && maxAbs(gTrial) <= 0.5 * gMax) {
        x.set(xTrial);
        f = fTrial;
        const tmp = g;
        g = gTrial;
        gTrial = tmp;
        opts.onStep?.(x, f);
        continue;
      }
      f = prob.evaluate(x, g); // restore the cache at x
      converged = true;
      break;
    }
    const slack = 8 * EPS * Math.abs(f);
    for (let ls = 0; ls < 60; ls++) {
      for (let i = 0; i < dim; i++) xTrial[i] = x[i]! + t * step[i]!;
      const fTrial = prob.evaluate(xTrial, gTrial);
      if (Number.isFinite(fTrial) && fTrial <= f + 1e-4 * t * gd + slack) {
        x.set(xTrial);
        f = fTrial;
        const tmp = g;
        g = gTrial;
        gTrial = tmp;
        accepted = true;
        break;
      }
      t *= 0.5;
    }
    if (!accepted) {
      stalled = true;
      f = prob.evaluate(x, g); // restore the cache at x
      break;
    }
    opts.onStep?.(x, f);
    const stepSize = t * maxAbs(step);
    if (t === 1 && (stepSize <= 1e-10 * (1 + maxAbs(x)) || decrement <= 1e-24 * Math.max(1, Math.abs(f)))) {
      converged = true;
      break;
    }
  }
  // The floor test sits at the top of the loop, so a run whose last allowed step reached the floor would otherwise be
  // reported as not converged when maxIter is exactly the number of steps it needs.
  if (!converged && !stalled && maxAbs(g) <= 1e-13 * g0) converged = true;
  return { x, f, g, nIter, converged, stalled };
}

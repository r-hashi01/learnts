/**
 * Damped Newton's method for smooth convex problems, with a dense Cholesky direction (small problems)
 * or a Jacobi-preconditioned conjugate-gradient direction (truncated Newton, large problems), and an
 * Armijo backtracking line search. Newton converges quadratically, so it is run to the optimum at
 * (close to) machine precision instead of stopping at a loose gradient tolerance.
 */
import { cholesky, choleskySolve } from "../linalg/cholesky.js";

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
}

export interface NewtonOptions {
  readonly maxIter: number;
  readonly direction: "dense" | "cg";
  /** Called after each accepted step with the new iterate (the problem cache is at this iterate). May throw. */
  readonly onStep?: (x: Float64Array, f: number) => void;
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

/** Preconditioned CG on H d = -g, stopped at relative residual `forcing`. */
function cgDirection(prob: SmoothConvexProblem, g: Float64Array): Float64Array {
  const d = prob.dim;
  const diag = new Float64Array(d);
  prob.hessDiag(diag);
  let dmax = 0;
  for (let i = 0; i < d; i++) dmax = Math.max(dmax, diag[i]!);
  const floor = (dmax > 0 ? dmax : 1) * 1e-12;
  const minv = new Float64Array(d);
  for (let i = 0; i < d; i++) minv[i] = 1 / Math.max(diag[i]!, floor);
  const gnorm = Math.sqrt(dot(g, g));
  const forcing = Math.min(0.1, Math.sqrt(gnorm)) * gnorm;
  const x = new Float64Array(d);
  const r = new Float64Array(d);
  for (let i = 0; i < d; i++) r[i] = -g[i]!;
  const z = new Float64Array(d);
  for (let i = 0; i < d; i++) z[i] = minv[i]! * r[i]!;
  const p = Float64Array.from(z);
  const Hp = new Float64Array(d);
  let rz = dot(r, z);
  const maxCg = Math.min(2 * d, 2000);
  for (let it = 0; it < maxCg; it++) {
    prob.hessVec(p, Hp);
    const pHp = dot(p, Hp);
    if (!(pHp > 0)) {
      if (it === 0) for (let i = 0; i < d; i++) x[i] = minv[i]! * -g[i]!;
      break;
    }
    const a = rz / pHp;
    for (let i = 0; i < d; i++) {
      x[i]! += a * p[i]!;
      r[i]! -= a * Hp[i]!;
    }
    if (Math.sqrt(dot(r, r)) <= forcing) break;
    for (let i = 0; i < d; i++) z[i] = minv[i]! * r[i]!;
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
    const step = opts.direction === "dense" ? denseDirection(prob, g) : cgDirection(prob, g);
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
  return { x, f, g, nIter, converged, stalled };
}

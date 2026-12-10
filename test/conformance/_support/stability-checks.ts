// Acceptance logic for unstable inputs (reference/CRITERIA.md section 5). Value-level checks take plain data so the
// harness test can also apply them to sklearn's own outputs (showing which criteria sklearn 1.6.1 itself fails).
import { NumericalError, ValidationError, type FitWarning } from "../../../src/index.js";
import { CRITERIA, EPS, expectAllFinite, expectClose, linearCoefTol, safeNorm } from "./criteria.js";
import type { Accept, Matrix, StabilityCase } from "./fixtures.js";
import { checkLinearSolution } from "./linear-checks.js";

export type Outcome = Accept;

/**
 * Run `run` and classify what it did. Returns the accepted outcome or throws an Error explaining why the behaviour is
 * "silently wrong" (returned numbers that are neither the defined answer nor a warned, sane fallback) or otherwise
 * not allowed (an exception type the case does not accept).
 */
export function judge<R>(
  tc: StabilityCase, run: () => R,
  checks: { defined?: (r: R) => void; sklearn?: (r: R) => void; warned?: (r: R) => void; warnings?: (r: R) => readonly FitWarning[] },
): Outcome {
  let r: R;
  try {
    r = run();
  } catch (e) {
    if (e instanceof NumericalError && tc.accept.includes("numerical-error")) return "numerical-error";
    if (e instanceof ValidationError && tc.accept.includes("validation-error")) return "validation-error";
    const name = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    throw new Error(`threw ${name}; accepted outcomes are ${tc.accept.join(", ")}`);
  }
  const why: string[] = [];
  const attempt = (kind: Outcome, f: ((r: R) => void) | undefined): boolean => {
    if (!tc.accept.includes(kind) || f === undefined) return false;
    try {
      f(r);
      return true;
    } catch (e) {
      why.push(`not "${kind}": ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  };
  if (attempt("defined", checks.defined)) return "defined";
  if (attempt("sklearn", checks.sklearn)) return "sklearn";
  if (tc.accept.includes("warned") && checks.warned && checks.warnings) {
    const codes = tc.warnCodes ?? [];
    const ws = checks.warnings(r);
    if (!ws.some((w) => codes.includes("*") || codes.includes(w.code))) {
      why.push(`not "warned": no FitWarning with code in [${codes.join(", ")}] (got ${JSON.stringify(ws.map((w) => w.code))})`);
    } else if (attempt("warned", checks.warned)) {
      return "warned";
    }
  }
  throw new Error(`returned a result that is none of the accepted outcomes (${tc.accept.join(", ")}):\n  ${why.join("\n  ")}`);
}

// ---------------------------------------------------------------------------------------------- linear
export interface LinearResult { coef: readonly number[]; intercept: number; rank?: number }

export function linearDefinedCheck(tc: StabilityCase): (r: LinearResult) => void {
  const def = tc.defined as { coef: number[]; intercept: number; rank?: number };
  const diag = tc.diag!;
  const tolF = linearCoefTol(diag.kappa);
  return (r) => {
    expectAllFinite([...r.coef, r.intercept], "coef/intercept");
    checkLinearSolution(r.coef, r.intercept, def, diag.xMean, tolF, `vs defined answer (kappa=${diag.kappa.toPrecision(3)}, tol=${tolF.toPrecision(3)})`);
    if (def.rank !== undefined && r.rank !== undefined && r.rank !== def.rank) throw new Error(`rank ${r.rank} != ${def.rank}`);
  };
}

/** ||[y - X b - c ; sqrt(alpha) b]||, overflow-safe. */
export function penalizedResidualNorm(X: Matrix, y: ArrayLike<number>, coef: readonly number[], intercept: number, alpha: number): number {
  const v: number[] = X.map((x, i) => {
    let s = intercept;
    x.forEach((xv, j) => { s += xv * coef[j]!; });
    return y[i]! - s;
  });
  if (alpha > 0) coef.forEach((b) => v.push(Math.sqrt(alpha) * b));
  return safeNorm(v);
}

/** Warned fallback for least squares: finite, and fits the data essentially as well as the defined answer. */
export function linearWarnedCheck(tc: StabilityCase): (r: LinearResult) => void {
  const def = tc.defined as { coef: number[]; intercept: number };
  const alpha = (tc.params?.alpha as number | undefined) ?? 0;
  const y = tc.y as number[];
  const best = penalizedResidualNorm(tc.X!, y, def.coef, def.intercept, alpha);
  const tol = 1.1 * best + 1e-9 * safeNorm(y);
  return (r) => {
    expectAllFinite([...r.coef, r.intercept], "coef/intercept");
    const got = penalizedResidualNorm(tc.X!, y, r.coef, r.intercept, alpha);
    if (!(got <= tol)) throw new Error(`(penalized) residual norm ${got} > 1.1 x optimal ${best}`);
  };
}

// ------------------------------------------------------------------------------------------- scalers
export interface StandardResult { mean: readonly number[] | null; variance: readonly number[] | null; scale: readonly number[] | null; transformTrain: number[][]; transformTest?: number[][] }

export function standardCheck(tc: StabilityCase, ref: Record<string, unknown>): (r: StandardResult) => void {
  const X = tc.X!;
  const n = X.length;
  const d = X[0]!.length;
  const c0 = Math.max(CRITERIA.preprocessing.c, 10 * n * EPS);
  const mean = ref.mean as number[];
  const scale = ref.scale as number[];
  const kappa = mean.map((m, j) => 1 + (Number.isFinite(m) ? Math.abs(m) : 0) / scale[j]!);
  const M = Array.from({ length: d }, (_, j) => Math.max(...X.map((r) => (Number.isNaN(r[j]!) ? 0 : Math.abs(r[j]!)))));
  return (r) => {
    expectClose(r.mean, mean, (j) => c0 * M[j]!, "mean");
    expectClose(r.variance, ref.variance, (j, v) => c0 * kappa[j]! * v + (c0 * M[j]!) ** 2, "variance");
    expectClose(r.scale, scale, (j, s) => c0 * kappa[j]! * s, "scale");
    const tz = (k: number, z: number) => c0 * kappa[k % d]! * (1 + Math.abs(z));
    expectClose(r.transformTrain, ref.transformTrain, tz, "transform(train)");
    if (ref.transformTest !== undefined) expectClose(r.transformTest, ref.transformTest, tz, "transform(test)");
  };
}

export interface MinMaxResult { dataMin: readonly number[]; dataMax: readonly number[]; scale: readonly number[]; min: readonly number[]; transformTrain: number[][]; transformTest?: number[][] }

export function minMaxCheck(tc: StabilityCase, ref: Record<string, unknown>): (r: MinMaxResult) => void {
  const X = tc.X!;
  const n = X.length;
  const d = X[0]!.length;
  const c0 = Math.max(CRITERIA.preprocessing.c, 10 * n * EPS);
  const lo = ref.dataMin as number[];
  const hi = ref.dataMax as number[];
  const halfRange = lo.map((l, j) => hi[j]! / 2 - l / 2);
  const tz = (Xs: Matrix) => (k: number, z: number) => {
    const i = Math.floor(k / d), j = k % d;
    const hr = halfRange[j]!;
    const cond = hr > 0 ? (Math.abs(Xs[i]![j]!) / 2 + Math.abs(lo[j]!) / 2) / hr : 1;
    return c0 * (1 + Math.abs(z)) + 64 * EPS * cond;
  };
  return (r) => {
    expectClose(r.dataMin, lo, () => 0, "dataMin");
    expectClose(r.dataMax, hi, () => 0, "dataMax");
    if (ref.scale !== undefined) expectClose(r.scale, ref.scale, (_j, v) => c0 * Math.abs(v), "scale");
    if (ref.min !== undefined) expectClose(r.min, ref.min, (j, v) => c0 * (Math.abs(v) + Math.abs(lo[j]! * (ref.scale as number[])[j]!)), "min");
    expectClose(r.transformTrain, ref.transformTrain, tz(X), "transform(train)");
    if (ref.transformTest !== undefined) expectClose(r.transformTest, ref.transformTest, tz(tc.XTest!), "transform(test)");
  };
}

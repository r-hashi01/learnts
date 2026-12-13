// Least squares and ridge on columns whose mean is far larger than their spread (centering must not leave a shift of
// eps * mean behind), the documented "ill-conditioned" threshold 1e-7 itself, the error estimate printed in that
// warning, and convergence reporting when maxIter is exactly the number of Newton steps needed.
// Exact references: test/internal/fixtures/gen_large_offset.py (Python fractions).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { FitWarning } from "../../src/core/types.js";
import { fitLeastSquares, fitLogistic, fitRidge, ILL_CONDITIONED_BOUND, upperExp } from "../../src/internal/solvers.js";
import { dense, rng } from "./helpers.js";

interface Case {
  id: string;
  family: "offset" | "band";
  X: number[][];
  y: number[];
  fitIntercept: boolean;
  alpha: number;
  coef: number[];
  intercept: number;
  interceptScale: number;
}
const cases = (
  JSON.parse(readFileSync(new URL("./fixtures/large-offset.json", import.meta.url), "utf8")) as { cases: Case[] }
).cases;

/**
 * Accuracy that "no warning" must deliver, as a fixed number: 10 times the documented threshold 1e-7. Deliberately not
 * derived from ILL_CONDITIONED_BOUND, so that raising the threshold makes these tests fail instead of relaxing them.
 */
const NO_WARNING_TOL = 1e-6;

function fit(c: Case) {
  const X = dense(c.X);
  const y = Float64Array.from(c.y);
  return c.alpha === 0
    ? fitLeastSquares(X, y, { fitIntercept: c.fitIntercept })
    : fitRidge(X, y, { alpha: c.alpha, fitIntercept: c.fitIntercept });
}

function normRelErr(coef: ArrayLike<number>, exact: readonly number[]): number {
  return Math.hypot(...exact.map((e, j) => coef[j]! - e)) / Math.hypot(...exact);
}

/** The relative error printed in an "ill-conditioned" message ("... up to ~3.2e-7 ..."). */
function printedEstimate(w: FitWarning): number {
  const m = /up to ~(\d+(?:\.\d+)?e[+-]?\d+)/.exec(w.message);
  if (!m) throw new Error(`no error estimate in: ${w.message}`);
  return Number(m[1]);
}

/** No warning => coefficients and intercept accurate; a warning => its printed estimate is not below the actual error. */
function checkPromise(c: Case): { warned: boolean; err: number } {
  const r = fit(c);
  const err = normRelErr(r.coef, c.coef);
  const ill = r.warnings.find((w) => w.code === "ill-conditioned");
  const rankDeficient = r.warnings.some((w) => w.code === "rank-deficient");
  if (!ill && !rankDeficient) {
    expect(err, `${c.id}: coefficients without a warning`).toBeLessThanOrEqual(NO_WARNING_TOL);
    if (c.fitIntercept) {
      expect(Math.abs(r.intercept - c.intercept), `${c.id}: intercept without a warning`).toBeLessThanOrEqual(NO_WARNING_TOL * c.interceptScale);
    }
  }
  if (ill && !rankDeficient) expect(printedEstimate(ill), `${c.id}: printed estimate vs actual error`).toBeGreaterThanOrEqual(err);
  return { warned: ill !== undefined || rankDeficient, err };
}

describe("centering columns whose mean is far larger than their spread", () => {
  // x = 2^30 + k 2^-22 and y = 3 x1 - 2 x2 are exact in double precision: the exact answer is coef [3, -2], intercept 0.
  // The mean is ~2^52 times the step between values; one centering pass left a shift of eps * mean in each column and
  // returned [2.967, -2.010] without a warning.
  const k1 = [0, 3, 1, 4, 1, 5, 9];
  const k2 = [2, 7, 1, 8, 2, 8, 1];
  const X = dense(k1.map((a, i) => [2 ** 30 + a * 2 ** -22, 2 ** 30 + k2[i]! * 2 ** -22]));
  const y = Float64Array.from(k1, (a, i) => 2 ** 30 + (3 * a - 2 * k2[i]!) * 2 ** -22);

  it("7 exact points with mean / step ~ 2^52: LinearRegression recovers [3, -2] and intercept 0 without a warning", () => {
    const r = fitLeastSquares(X, y, { fitIntercept: true });
    expect(r.warnings).toEqual([]);
    expect(normRelErr(r.coef, [3, -2])).toBeLessThanOrEqual(1e-14);
    // The intercept's own scale is |mean y| + sum |mean x_j coef_j| ~ 6 * 2^30.
    expect(Math.abs(r.intercept)).toBeLessThanOrEqual(1e-14 * 6 * 2 ** 30);
  });

  it("the same 7 points through Ridge (tiny alpha) agree with LinearRegression", () => {
    const r = fitRidge(X, y, { alpha: 1e-30, fitIntercept: true });
    expect(r.warnings).toEqual([]);
    expect(normRelErr(r.coef, [3, -2])).toBeLessThanOrEqual(1e-14);
  });

  const offset = cases.filter((c) => c.family === "offset");
  it("the fixture covers least squares and ridge, mean / spread from 1e2 to 1e13, and nearly collinear columns", () => {
    expect(offset.length).toBe(64);
    expect(offset.some((c) => c.alpha === 0) && offset.some((c) => c.alpha > 0)).toBe(true);
    const ratios = offset.map((c) => (c as unknown as { meanOverSpread: number }).meanOverSpread);
    expect(ratios.filter((r) => r > 1e10).length).toBeGreaterThanOrEqual(10);
  });

  it.each(offset.map((c) => [c.id, c] as const))("%s: no warning => accurate; warning => estimate >= actual error", (_id, c) => {
    checkPromise(c);
  });

  it("an offset alone is not a reason to warn: at most 1 in 8 of the offset cases warn", () => {
    const warned = offset.filter((c) => fit(c).warnings.length > 0).length;
    expect(warned).toBeLessThanOrEqual(offset.length / 8);
  });
});

describe("the documented 'ill-conditioned' threshold is 1e-7", () => {
  it("ILL_CONDITIONED_BOUND is 1e-7, as README states", () => {
    expect(ILL_CONDITIONED_BOUND).toBe(1e-7);
  });

  // Nearly collinear designs whose error bound lies between 3e-7 and 3e-6: just above the threshold, far below 1e-5.
  const band = cases.filter((c) => c.family === "band");
  it.each(band.map((c) => [c.id, c] as const))("%s: bound between 1e-7 and 1e-5 => 'ill-conditioned', estimate >= actual error", (_id, c) => {
    const r = fit(c);
    const ill = r.warnings.find((w) => w.code === "ill-conditioned");
    expect(ill, `${c.id}: expected an 'ill-conditioned' warning`).toBeDefined();
    const est = printedEstimate(ill!);
    expect(est).toBeGreaterThan(1e-7);
    expect(est).toBeLessThan(1e-5);
    checkPromise(c);
  });
});

describe("the printed error estimate is rounded up", () => {
  it.each([
    [1.04e-6, "1.1e-6"],
    [1e-6, "1.0e-6"],
    [3.2e-7, "3.2e-7"],
    [9.96e-7, "1.0e-6"],
    [9.951, "1.0e+1"],
    [0.10000000000000002, "1.1e-1"],
  ])("%d -> %s", (x, s) => {
    expect(upperExp(x)).toBe(s);
    expect(Number(upperExp(x))).toBeGreaterThanOrEqual(x);
  });
});

describe("maxIter equal to the number of Newton steps needed reports convergence", () => {
  function data(n: number, p: number, K: number, seed: number) {
    const g = rng(seed);
    const X = Float64Array.from({ length: n * p }, g.normal);
    const y = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const v = X[i * p]! - 0.5 * X[i * p + 1]! + g.normal();
      y[i] = K === 2 ? (v > 0 ? 1 : 0) : Math.min(K - 1, Math.max(0, Math.floor(v + K / 2)));
    }
    return { X: { rows: n, cols: p, data: X }, y };
  }

  it.each([
    [60, 3, 2, 1],
    [200, 4, 3, 1],
    [100, 2, 2, 1e4],
  ])("n=%i p=%i classes=%i C=%d: maxIter = nIter of the default fit is converged, one less is not", (n, p, K, C) => {
    const { X, y } = data(n, p, K, n * 7 + p);
    const full = fitLogistic(X, y, K, { C, fitIntercept: true, maxIter: 100, tol: 1e-4 });
    expect(full.converged).toBe(true);
    const exact = fitLogistic(X, y, K, { C, fitIntercept: true, maxIter: full.nIter, tol: 1e-4 });
    expect(exact.nIter).toBe(full.nIter);
    expect(exact.converged).toBe(true);
    expect(exact.warnings.map((w) => w.code)).not.toContain("convergence");
    expect(Array.from(exact.coef.data)).toEqual(Array.from(full.coef.data));
    const short = fitLogistic(X, y, K, { C, fitIntercept: true, maxIter: full.nIter - 1, tol: 1e-4 });
    expect(short.converged).toBe(false);
    expect(short.warnings.map((w) => w.code)).toContain("convergence");
  });
});

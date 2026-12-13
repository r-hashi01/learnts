// 0.2.0 regressions found by an external review: near-collinear least squares with columns of very different
// scales, the rank cutoff, ill-conditioned unpenalized logistic regression, and logistic convergence for large n.
import { describe, expect, it } from "vitest";
import { fitLeastSquares, fitLogisticInternal, fitRidge } from "../../src/internal/solvers.js";
import { LogisticProblem } from "../../src/internal/optimize/logistic.js";
import { newton } from "../../src/internal/optimize/newton.js";
import { dense, rng } from "./helpers.js";

const codes = (w: readonly { code: string }[]) => w.map((x) => x.code);

// 12 points, x1 = 1e6 t, x2 ~ t (near-collinear, columns 1e6 apart), y = x1 + x2. Exact answers by Python fractions.
const t = Array.from({ length: 12 }, (_, i) => -1 + (2 * i) / 11);
const x2 = [
  -0.9999999795908088, -0.8181818437384685, -0.6363636321826479, -0.4545454602231506, -0.2727272772537656, -0.09090909306506247,
  0.09090907070922953, 0.2727272704079489, 0.4545454458933238, 0.6363636695936317, 0.8181818204396845, 0.9999999964736921,
];
const NCX = dense(t.map((v, i) => [1e6 * v, x2[i]!]));
const NCy = Float64Array.from(t, (v, i) => 1e6 * v + x2[i]!);
const NC_EXACT: Record<string, readonly number[]> = {
  ls: [0.9999999998905167, 1.000109483315574],
  "1e-6": [1.0000009999990005, 1.0026956969807392e-6],
  "1e-3": [1.000000999999003, 1.0000036978483904e-6],
};

/** "No ill-conditioned / rank-deficient warning" must mean the normwise relative error is within the promised bound. */
function expectWarnedOrAccurate(coef: Float64Array, warnings: readonly { code: string }[], exact: readonly number[]): void {
  const warned = codes(warnings).some((c) => c === "ill-conditioned" || c === "rank-deficient");
  const err = Math.hypot(...exact.map((e, j) => coef[j]! - e)) / Math.hypot(...exact);
  if (!warned) expect(err).toBeLessThanOrEqual(1e-6); // fixed: 10x the documented threshold 1e-7, not tied to ILL_CONDITIONED_BOUND
}

describe("near-collinear, columns 1e6 apart: no 'ill-conditioned' warning => coefficients accurate", () => {
  it("LinearRegression on the near-collinear design warns (the returned coef[1] is ~0.4% off)", () => {
    const r = fitLeastSquares(NCX, NCy, { fitIntercept: true });
    expectWarnedOrAccurate(r.coef, r.warnings, NC_EXACT.ls!);
    expect(codes(r.warnings)).toContain("ill-conditioned");
  });

  it.each(["1e-6", "1e-3"])("Ridge alpha=%s on the near-collinear design: warned or accurate", (alpha) => {
    const r = fitRidge(NCX, NCy, { alpha: Number(alpha), fitIntercept: true });
    expectWarnedOrAccurate(r.coef, r.warnings, NC_EXACT[alpha]!);
  });

  it("does not warn on columns in different units that are not collinear", () => {
    const g = rng(5);
    const n = 200;
    const X = dense(Array.from({ length: n }, () => [1e4 * g.normal(), 1e-3 * g.normal(), g.normal() + 50]));
    const y = Float64Array.from({ length: n }, (_, i) => 2e-4 * X.data[i * 3]! + 3e3 * X.data[i * 3 + 1]! - X.data[i * 3 + 2]! + 1e-3 * g.normal());
    expect(fitLeastSquares(X, y, { fitIntercept: true }).warnings).toEqual([]);
    expect(fitRidge(X, y, { alpha: 0.5, fitIntercept: true }).warnings).toEqual([]);
  });
});

describe("rank uses sklearn's cutoff max(n, p) * eps * s_0", () => {
  it("a singular value at 50 eps s_0 counts as zero for n = 200, p = 2", () => {
    // X = [1, 1 + d e], e = (+1, -1, ...): s_1 / s_0 = d / 2 = 50 eps, between min(n,p) eps = 2 eps and max(n,p) eps = 200 eps.
    const d = 100 * 2.220446049250313e-16;
    const X = dense(Array.from({ length: 200 }, (_, i) => [1, 1 + (i % 2 === 0 ? d : -d)]));
    const y = Float64Array.from({ length: 200 }, (_, i) => i % 3);
    const r = fitLeastSquares(X, y, { fitIntercept: false });
    const ratio = r.singularValues[1]! / r.singularValues[0]!;
    expect(ratio).toBeGreaterThan(20 * 2.220446049250313e-16);
    expect(ratio).toBeLessThan(150 * 2.220446049250313e-16);
    expect(r.rank).toBe(1);
    expect(codes(r.warnings)).toContain("rank-deficient");
  });
});

describe("unpenalized logistic: ill-conditioned design is flagged", () => {
  it("standardized condition number ~1e9 gives 'ill-conditioned'", () => {
    const g = rng(11);
    const n = 300;
    const rows: number[][] = [];
    const yi = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const a = g.normal();
      rows.push([a, a + 1e-9 * g.normal(), g.normal()]);
      yi[i] = g.uniform() < 1 / (1 + Math.exp(-(a + 0.5 * rows[i]![2]!))) ? 1 : 0;
    }
    const r = fitLogisticInternal(dense(rows), yi, 2, { C: Infinity, fitIntercept: true, maxIter: 100, tol: 1e-4 });
    expect(codes(r.warnings)).toContain("ill-conditioned");
  });
});

// An external review: 50,000 x 20, 3 classes, seed 2 of the generator below ran to maxIter=100 (30 s) in 0.1.2 and reported
// converged=true: f could no longer certify a decrease, so the line search crept with tiny steps.
function sweepData(n: number, p: number, K: number, seed: number): { X: Float64Array; y: Int32Array } {
  let s = seed * 7919;
  const rnd = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648 - 0.5;
  };
  const X = new Float64Array(n * p);
  for (let i = 0; i < n * p; i++) X[i] = rnd();
  const W = Array.from({ length: K }, () => Array.from({ length: p }, rnd));
  const y = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    let best = 0;
    let bv = -1e9;
    for (let k = 0; k < K; k++) {
      let v = 0;
      for (let j = 0; j < p; j++) v += X[i * p + j]! * W[k]![j]!;
      v += rnd();
      if (v > bv) {
        bv = v;
        best = k;
      }
    }
    y[i] = best;
  }
  return { X, y };
}

describe("convergence is real (maxIter, large n)", () => {
  const { X, y } = sweepData(50000, 20, 3, 2);
  const M = { rows: 50000, cols: 20, data: X };

  it.each(["dense", "cg"] as const)("50,000 x 20, 3 classes, seed 2 reaches the floating-point floor in a few Newton steps (%s)", (direction) => {
    const prob = new LogisticProblem(M, y, 3, 1, true);
    const res = newton(prob, { maxIter: 30, direction, noiseTerms: 50000 });
    expect(res.converged).toBe(true);
    expect(res.nIter).toBeLessThanOrEqual(10);
  }, 60000);

  it("maxIter reached is never reported as converged, whatever tol", () => {
    const r = fitLogisticInternal(M, y, 3, { C: 1, fitIntercept: true, maxIter: 2, tol: 1e3 });
    expect(r.nIter).toBe(2);
    expect(r.converged).toBe(false);
    expect(codes(r.warnings)).toContain("convergence");
  }, 60000);
});

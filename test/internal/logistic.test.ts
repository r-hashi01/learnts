import { describe, expect, it } from "vitest";
import { NumericalError } from "../../src/core/errors.js";
import { fitLogistic, fitLogisticInternal } from "../../src/internal/solvers.js";
import { dense, fixture, probaOf, randomMatrix, relErr, rng } from "./helpers.js";

const codes = (w: readonly { code: string }[]) => w.map((x) => x.code);
const opts = (C: number, fitIntercept = true) => ({ C, fitIntercept, maxIter: 100, tol: 1e-4 });
const maxDiff = (a: number[][], b: number[][]) => Math.max(...a.flatMap((r, i) => r.map((v, k) => Math.abs(v - b[i]![k]!))));

describe("fitLogistic reaches the optimum of sklearn's objective (reference: newton-cholesky, tol=1e-14)", () => {
  for (const c of fixture.logit) {
    it(c.name, () => {
      const X = dense(c.X);
      const K = Math.max(...c.y) + 1;
      const C = c.C === "inf" ? Infinity : c.C;
      for (const direction of ["dense", "cg"] as const) {
        const r = fitLogisticInternal(X, Int32Array.from(c.y), K, opts(C, c.fitIntercept), { direction });
        expect(r.converged).toBe(true);
        expect(r.warnings).toEqual([]);
        expect(relErr([...r.coef.data, ...r.intercept], [...c.coef.flat(), ...c.intercept])).toBeLessThan(1e-8);
        const P = probaOf(X, r.coef, r.intercept, K);
        expect(maxDiff(P, c.proba)).toBeLessThan(1e-10);
        // sklearn's default lbfgs stops at tol=1e-4, so it is only close to the optimum.
        if (!c.name.includes("scaled")) expect(maxDiff(P, c.lbfgsProba)).toBeLessThan(5e-3);
      }
    });
  }
});

describe("logistic: structure and unstable inputs", () => {
  const n = 60;
  const X = randomMatrix(n, 2, 31);
  const g = rng(32);
  const yb = Int32Array.from({ length: n }, (_, i) => (X.data[i * 2]! - 0.5 * X.data[i * 2 + 1]! + g.normal() > 0 ? 1 : 0));

  it("multinomial coefficients and intercepts sum to zero over classes", () => {
    const y3 = Int32Array.from({ length: n }, (_, i) => (i % 3));
    const r = fitLogistic(X, y3, 3, opts(1));
    expect(r.coef.rows).toBe(3);
    expect(Math.abs(r.intercept.reduce((a, b) => a + b, 0))).toBeLessThan(1e-14);
    for (let j = 0; j < 2; j++) expect(Math.abs(r.coef.data[j]! + r.coef.data[2 + j]! + r.coef.data[4 + j]!)).toBeLessThan(1e-14);
  });

  it("throws NumericalError for complete separation without a penalty, and fits with l2", () => {
    const rows = [[-3], [-2], [-1.5], [1], [2], [2.5]];
    const ys = Int32Array.of(0, 0, 0, 1, 1, 1);
    expect(() => fitLogistic(dense(rows), ys, 2, opts(Infinity))).toThrow(NumericalError);
    const r = fitLogistic(dense(rows), ys, 2, opts(1));
    expect(r.converged).toBe(true);
    const y3 = Int32Array.of(0, 0, 1, 1, 2, 2);
    expect(() => fitLogistic(dense(rows), y3, 3, opts(Infinity))).toThrow(NumericalError);
  });

  it("warns 'separation' for quasi-complete separation without a penalty", () => {
    const rows = [[-2, 0.3], [-1, -1], [-0.5, 2], [0, 1], [0, -1], [0, 0.5], [0, -0.2], [0.5, 1], [1, 0], [2, -2]];
    const ys = Int32Array.of(0, 0, 0, 0, 1, 1, 0, 1, 1, 1);
    const r = fitLogistic(dense(rows), ys, 2, opts(Infinity));
    expect(codes(r.warnings)).toContain("separation");
    expect(fitLogistic(dense(rows), ys, 2, opts(1)).warnings).toEqual([]);
  });

  it("returns the minimum-norm coefficients for a duplicated column without a penalty", () => {
    const rows = Array.from({ length: n }, (_, i) => [X.data[i * 2]!, X.data[i * 2 + 1]!, X.data[i * 2]!]);
    const r = fitLogistic(dense(rows), yb, 2, opts(Infinity));
    expect(codes(r.warnings)).toEqual(["rank-deficient"]);
    expect(r.coef.data[0]).toBeCloseTo(r.coef.data[2]!, 10);
    const single = fitLogistic(X, yb, 2, opts(Infinity));
    expect(r.coef.data[0]! * 2).toBeCloseTo(single.coef.data[0]!, 9);
    expect(r.intercept[0]).toBeCloseTo(single.intercept[0]!, 9);
  });

  it("a constant column with l2 gets coefficient 0 and no warning", () => {
    const rows = Array.from({ length: n }, (_, i) => [X.data[i * 2]!, 3]);
    const r = fitLogistic(dense(rows), yb, 2, opts(1));
    expect(Math.abs(r.coef.data[1]!)).toBeLessThan(1e-15);
    expect(r.warnings).toEqual([]);
  });

  it("reports non-convergence when maxIter is too small", () => {
    const r = fitLogistic(X, yb, 2, { C: 1, fitIntercept: true, maxIter: 1, tol: 1e-8 });
    expect(r.converged).toBe(false);
    expect(codes(r.warnings)).toEqual(["convergence"]);
  });

  it("is invariant to extreme column scales and offsets", () => {
    const base = fitLogistic(X, yb, 2, opts(Infinity));
    const scale = [1e-200, 1e200];
    const Xs = { ...X, data: X.data.map((v, idx) => v * scale[idx % 2]!) };
    const r = fitLogistic(Xs, yb, 2, opts(Infinity));
    expect(r.warnings).toEqual([]);
    expect(r.coef.data[0]! * 1e-200).toBeCloseTo(base.coef.data[0]!, 10);
    expect(r.coef.data[1]! * 1e200).toBeCloseTo(base.coef.data[1]!, 10);
    const Xo = { ...X, data: X.data.map((v, idx) => v + (idx % 2 ? -3 : 1e6)) };
    const o = fitLogistic(Xo, yb, 2, opts(Infinity));
    expect(o.coef.data[0]!).toBeCloseTo(base.coef.data[0]!, 7);
    expect(o.intercept[0]! + 1e6 * o.coef.data[0]! - 3 * o.coef.data[1]!).toBeCloseTo(base.intercept[0]!, 5);
  });

  it("a constant column without a penalty: minimum-norm split with the intercept, finite even at extreme scales", () => {
    for (const c of [1, 1e6, 1e-6]) {
      const rows = Array.from({ length: n }, (_, i) => [c, X.data[i * 2 + 1]! * 1e200]);
      const r = fitLogistic(dense(rows), yb, 2, opts(Infinity));
      expect(codes(r.warnings)).toEqual(["rank-deficient"]);
      // min norm over {(w0, b): b + c w0 = beta}: w0 = c b
      expect(r.coef.data[0]).toBeCloseTo(c * r.intercept[0]!, 12);
      expect(Number.isFinite(r.coef.data[1]!)).toBe(true);
    }
  });

  it("dense and CG directions agree", () => {
    const y4 = Int32Array.from({ length: n }, (_, i) => (X.data[i * 2]! > 0.5 ? 3 : i % 3));
    const a = fitLogisticInternal(X, y4, 4, opts(0.5), { direction: "dense" });
    const b = fitLogisticInternal(X, y4, 4, opts(0.5), { direction: "cg" });
    expect(relErr(b.coef.data, a.coef.data)).toBeLessThan(1e-9);
  });
});

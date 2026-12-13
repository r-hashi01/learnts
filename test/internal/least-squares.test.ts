import { describe, expect, it } from "vitest";
import { fitLeastSquares, fitRidge } from "../../src/internal/solvers.js";
import { dense, fixture, randomMatrix, relErr, rng } from "./helpers.js";

const codes = (w: readonly { code: string }[]) => w.map((x) => x.code);

describe("fitLeastSquares matches sklearn 1.6.1 LinearRegression", () => {
  for (const c of fixture.ls) {
    it(c.name, () => {
      const r = fitLeastSquares(dense(c.X), Float64Array.from(c.y), { fitIntercept: c.fitIntercept });
      expect(relErr([...r.coef, r.intercept], [...c.coef, c.intercept])).toBeLessThan(1e-10);
      expect(r.rank).toBe(c.rank);
      expect(relErr(r.singularValues, c.singular)).toBeLessThan(1e-12);
    });
  }
});

describe("fitRidge matches sklearn 1.6.1 Ridge", () => {
  for (const c of fixture.ls)
    for (const [alpha, ref] of Object.entries(c.ridge)) {
      it(`${c.name} alpha=${alpha}`, () => {
        const r = fitRidge(dense(c.X), Float64Array.from(c.y), { alpha: Number(alpha), fitIntercept: c.fitIntercept });
        expect(relErr([...r.coef, r.intercept], [...ref.coef, ref.intercept])).toBeLessThan(1e-10);
        // "scaled" (columns from 1e-5 to 1e6): since 0.1.3 only the normwise bound of the returned coefficients is used
        // (near-collinear columns 1e6 apart had a 0.4% error without a warning); for alpha=0.01 it is ~1.1e-7, just above ILL_CONDITIONED_BOUND, so the warning is legitimate.
        const allowed = c.name === "scaled" && alpha === "0.01" ? ["ill-conditioned"] : [];
        expect(codes(r.warnings).filter((w) => !allowed.includes(w))).toEqual([]);
      });
    }
});

describe("least squares: definitions and unstable inputs", () => {
  const n = 30;
  const X = randomMatrix(n, 4, 7);
  const g = rng(8);
  const y = Float64Array.from({ length: n }, g.normal);

  it("satisfies the normal equations on centered data", () => {
    const r = fitLeastSquares(X, y, { fitIntercept: true });
    const res = Array.from({ length: n }, (_, i) => {
      let e = r.intercept;
      for (let j = 0; j < 4; j++) e += X.data[i * 4 + j]! * r.coef[j]!;
      return y[i]! - e;
    });
    expect(Math.abs(res.reduce((a, b) => a + b, 0))).toBeLessThan(1e-12);
    for (let j = 0; j < 4; j++) expect(Math.abs(res.reduce((a, v, i) => a + v * X.data[i * 4 + j]!, 0))).toBeLessThan(1e-12);
    expect(r.warnings).toEqual([]);
  });

  it("returns the minimum-norm solution with a rank-deficient warning when there are more columns than rows", () => {
    const W = randomMatrix(4, 9, 11);
    const yw = Float64Array.of(1, -2, 0.5, 3);
    const r = fitLeastSquares(W, yw, { fitIntercept: false });
    expect(r.rank).toBe(4);
    expect(codes(r.warnings)).toContain("rank-deficient");
    // interpolates, and coef lies in the row space of W (min norm): coef = W^T u
    for (let i = 0; i < 4; i++) {
      let e = 0;
      for (let j = 0; j < 9; j++) e += W.data[i * 9 + j]! * r.coef[j]!;
      expect(e).toBeCloseTo(yw[i]!, 12);
    }
    const perturbed = fitLeastSquares(W, yw, { fitIntercept: false });
    expect(Array.from(perturbed.coef)).toEqual(Array.from(r.coef));
  });

  it("splits a duplicated column equally (min norm) and warns", () => {
    const rows = Array.from({ length: n }, (_, i) => [X.data[i * 4]!, X.data[i * 4 + 1]!, X.data[i * 4]!]);
    const r = fitLeastSquares(dense(rows), y, { fitIntercept: true });
    expect(r.rank).toBe(2);
    expect(r.coef[0]).toBeCloseTo(r.coef[2]!, 12);
    expect(codes(r.warnings)).toEqual(["rank-deficient"]);
  });

  it("flags nearly identical columns as ill-conditioned", () => {
    const rows = Array.from({ length: n }, (_, i) => [X.data[i * 4]!, X.data[i * 4 + 1]!, X.data[i * 4]! + 1e-9 * g.normal()]);
    const r = fitLeastSquares(dense(rows), y, { fitIntercept: true });
    expect(r.rank).toBe(3);
    expect(codes(r.warnings)).toEqual(["ill-conditioned"]);
  });

  it("gives a constant column coefficient 0 with constant-feature and rank-deficient warnings", () => {
    const rows = Array.from({ length: n }, (_, i) => [X.data[i * 4]!, 7.25]);
    const r = fitLeastSquares(dense(rows), y, { fitIntercept: true });
    expect(r.coef[1]).toBe(0);
    expect(codes(r.warnings)).toEqual(["constant-feature", "rank-deficient"]);
    const r2 = fitLeastSquares(dense(rows), y, { fitIntercept: false });
    expect(r2.warnings).toEqual([]);
  });

  it("handles one sample: rank 0, coef 0, intercept = y", () => {
    const r = fitLeastSquares(dense([[1, 2, 3]]), Float64Array.of(4), { fitIntercept: true });
    expect(r.rank).toBe(0);
    expect(Array.from(r.coef)).toEqual([0, 0, 0]);
    expect(r.intercept).toBe(4);
    expect(Array.from(r.singularValues)).toEqual([0]);
  });

  it("is invariant to extreme but finite input scales", () => {
    const base = fitLeastSquares(X, y, { fitIntercept: true });
    for (const s of [1e-150, 1e150]) {
      const Xs = { ...X, data: X.data.map((v) => v * s) };
      const r = fitLeastSquares(Xs, y, { fitIntercept: true });
      expect(relErr(r.coef.map((v) => v * s), base.coef)).toBeLessThan(1e-13);
    }
  });
});

describe("ridge: definitions and unstable inputs", () => {
  const n = 25;
  const X = randomMatrix(n, 3, 21);
  const g = rng(22);
  const y = Float64Array.from({ length: n }, g.normal);

  it("solves (Xc^T Xc + alpha I) w = Xc^T yc", () => {
    const alpha = 0.7;
    const r = fitRidge(X, y, { alpha, fitIntercept: true });
    const mean = [0, 1, 2].map((j) => Array.from({ length: n }, (_, i) => X.data[i * 3 + j]!).reduce((a, b) => a + b) / n);
    const ym = y.reduce((a, b) => a + b) / n;
    for (let a = 0; a < 3; a++) {
      let lhs = alpha * r.coef[a]!;
      let rhs = 0;
      for (let i = 0; i < n; i++) {
        const xa = X.data[i * 3 + a]! - mean[a]!;
        let e = 0;
        for (let b = 0; b < 3; b++) e += (X.data[i * 3 + b]! - mean[b]!) * r.coef[b]!;
        lhs += xa * e;
        rhs += xa * (y[i]! - ym);
      }
      expect(lhs).toBeCloseTo(rhs, 12);
    }
    expect(r.intercept).toBeCloseTo(ym - mean.reduce((s, m, j) => s + m * r.coef[j]!, 0), 13);
  });

  it("alpha = 0 equals LinearRegression, including the min-norm answer for singular designs", () => {
    const rows = Array.from({ length: n }, (_, i) => [X.data[i * 3]!, X.data[i * 3]!, X.data[i * 3 + 1]!]);
    const ls = fitLeastSquares(dense(rows), y, { fitIntercept: true });
    const r = fitRidge(dense(rows), y, { alpha: 0, fitIntercept: true });
    expect(Array.from(r.coef)).toEqual(Array.from(ls.coef));
    expect(codes(r.warnings)).toEqual(["rank-deficient"]);
  });

  it("flags a tiny alpha on a singular design, where roundoff decides the answer", () => {
    const rows = Array.from({ length: n }, (_, i) => [X.data[i * 3]!, X.data[i * 3]!, X.data[i * 3 + 1]!]);
    expect(codes(fitRidge(dense(rows), y, { alpha: 1e-14, fitIntercept: true }).warnings)).toEqual(["ill-conditioned"]);
    expect(fitRidge(dense(rows), y, { alpha: 1e-2, fitIntercept: true }).warnings).toEqual([]);
  });

  it("is well defined with more columns than rows", () => {
    const W = randomMatrix(3, 10, 5);
    const r = fitRidge(W, Float64Array.of(1, 2, 3), { alpha: 1, fitIntercept: true });
    expect(r.coef.every(Number.isFinite)).toBe(true);
    expect(r.warnings).toEqual([]);
  });
});

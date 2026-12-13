// user.md finding 1 (0.1.3): r2Score and the linear models' score() returned 1 or NaN, or lost digits,
// for targets near 1e-160 / 1e154 and beyond, because the squares under- or overflow. R^2 does not depend
// on the scale of the targets or of the weights, so learnts now returns the same value at every scale
// (an intended difference from sklearn 1.6.1, which returns 1.0 / nan there). The same hole in the
// weighted metrics (huge weights summing to Infinity -> NaN) and in meanSquaredError (sum overflow while
// the mean is finite) is closed the same way. Ordinary inputs keep the numpy-ordered computation.
import { describe, expect, it } from "vitest";
import {
  LinearRegression, Ridge, accuracyScore, confusionMatrix, f1Score, meanSquaredError, precisionScore, r2Score, recallScore,
} from "../../src/index.js";
import { ldexp, rescaleExponent } from "../../src/metrics/_numeric.js";

const a = [1, -1, 3, 2.5, 0.3];
const b = [1.1, -1, 3, 2.4, 0.5];
const R2 = 0.9943460233697701; // sklearn 1.6.1 r2_score(a, b) at scale 1 (bit-identical to learnts)

describe("r2Score does not depend on the scale of the targets", () => {
  it("scale 1 is unchanged", () => {
    expect(r2Score(a, b)).toBe(R2);
  });
  // sklearn 1.6.1 returns 1.0 for 1e-170 / 1e-200 / 1e154 and nan for >= 1e155.
  for (const s of [1e-300, 1e-200, 1e-170, 1e-160, 1e-80, 1e80, 1e154, 1e155, 1e200, 1e300, 1e307]) {
    it(`scale ${s}`, () => {
      const r = r2Score(a.map((v) => v * s), b.map((v) => v * s));
      expect(Math.abs(r - R2) / R2).toBeLessThan(1e-14);
    });
  }
  it("power-of-two scales give exactly the same bits", () => {
    for (const e of [-1000, -600, -300, 300, 600, 1000, 1020]) { // inputs stay normal numbers
      const f = (v: number) => ldexp(v, e);
      expect(r2Score(a.map(f), b.map(f)), `2^${e}`).toBe(R2);
    }
  });
  it("forceFinite false and constant yTrue behave as before at extreme scales", () => {
    expect(r2Score([1e300, 1e300, 1e300], [1e300, 1e300, 1e300], { forceFinite: false })).toBeNaN();
    expect(r2Score([1e300, 1e300, 1e300], [1e300, 1e300, -1e300], { forceFinite: false })).toBe(-Infinity);
    expect(r2Score([1e300, 1e300, 1e300], [1e300, 1e300, -1e300])).toBe(0);
    expect(r2Score([1e-300, 1e-300], [1e-300, 1e-300])).toBe(1);
  });
  it("weights: invariant to their scale", () => {
    const w = [1, 2, 3, 4, 5];
    const ref = r2Score(a, b, { sampleWeight: w });
    for (const s of [1e-300, 1e-100, 1e100, 1e300]) {
      expect(r2Score(a, b, { sampleWeight: w.map((v) => v * s) }), `w*${s}`).toBe(ref);
    }
  });
  it("LinearRegression and Ridge score() agree across scales", () => {
    const X = [[1], [2], [3], [4], [5]];
    const y = [1.2, 1.9, 3.1, 4.2, 4.8];
    const ref = new LinearRegression().fit(X, y).score(X, y);
    for (const s of [1e-200, 1e-170, 1e160, 1e200]) {
      const ys = y.map((v) => v * s);
      expect(Math.abs(new LinearRegression().fit(X, ys).score(X, ys) - ref), `${s}`).toBeLessThan(1e-12);
    }
    const rref = new Ridge({ alpha: 0 }).fit(X, y).score(X, y);
    expect(Math.abs(new Ridge({ alpha: 0 }).fit(X, y.map((v) => v * 1e-200)).score(X, y.map((v) => v * 1e-200)) - rref)).toBeLessThan(1e-12);
  });
});

describe("meanSquaredError at extreme scales", () => {
  it("is finite when the mean is representable even if the sum is not", () => {
    // 10 squared errors of 1e307: the sum overflows, the mean is 1e307 (sklearn 1.6.1: inf).
    const yt = Array(10).fill(Math.sqrt(1e307));
    const yp = Array(10).fill(0);
    expect(meanSquaredError(yt, yp) / 1e307).toBeCloseTo(1, 12);
  });
  it("scales with s^2 and is Infinity only when the MSE itself overflows", () => {
    const m = meanSquaredError(a, b);
    for (const s of [1e-100, 1e100, 1e150]) {
      const ms = meanSquaredError(a.map((v) => v * s), b.map((v) => v * s));
      expect(Math.abs(ms / (s * s) - m) / m, `${s}`).toBeLessThan(1e-14);
    }
    expect(meanSquaredError([1e200], [-1e200])).toBe(Infinity); // true value 4e400
    expect(meanSquaredError([1e-200], [0])).toBe(0); // true value 1e-400 rounds to 0
  });
  it("huge weights do not overflow", () => {
    expect(meanSquaredError(a, b, { sampleWeight: Array(5).fill(2 ** 1020) })).toBe(meanSquaredError(a, b, { sampleWeight: Array(5).fill(1) }));
    expect(meanSquaredError(a, b, { sampleWeight: Array(5).fill(1e308) }) / meanSquaredError(a, b)).toBeCloseTo(1, 14);
  });
});

describe("weighted classification metrics with huge or tiny weights", () => {
  const yt = [0, 1, 1, 0, 1, 0, 1, 1, 0, 1];
  const yp = [0, 1, 0, 0, 1, 1, 1, 1, 0, 1];
  // Powers of two rescale to weight 1 exactly, so the results are bit-identical to unit weights.
  for (const s of [2 ** 1020, 2 ** -1000, 2 ** -1060]) {
    it(`weights all ${s} give exactly the unit-weight results`, () => {
      const w = Array(10).fill(s);
      const one = Array(10).fill(1);
      expect(accuracyScore(yt, yp, { sampleWeight: w })).toBe(accuracyScore(yt, yp, { sampleWeight: one }));
      expect(precisionScore(yt, yp, { sampleWeight: w })).toBe(precisionScore(yt, yp, { sampleWeight: one }));
      expect(recallScore(yt, yp, { sampleWeight: w })).toBe(recallScore(yt, yp, { sampleWeight: one }));
      expect(f1Score(yt, yp, { sampleWeight: w, average: "weighted" })).toBe(f1Score(yt, yp, { sampleWeight: one, average: "weighted" }));
      expect(confusionMatrix(yt, yp, { sampleWeight: w, normalize: "true" })).toEqual(confusionMatrix(yt, yp, { sampleWeight: one, normalize: "true" }));
      expect(confusionMatrix(yt, yp, { sampleWeight: w, normalize: "all" })).toEqual(confusionMatrix(yt, yp, { sampleWeight: one, normalize: "all" }));
    });
  }
  for (const s of [1e308, 1e-308]) {
    it(`weights all ${s} give the unweighted ratios (sklearn 1.6.1: nan for 1e308)`, () => {
      const w = Array(10).fill(s);
      expect(accuracyScore(yt, yp, { sampleWeight: w })).toBeCloseTo(accuracyScore(yt, yp), 14);
      expect(precisionScore(yt, yp, { sampleWeight: w })).toBeCloseTo(precisionScore(yt, yp), 14);
      expect(f1Score(yt, yp, { sampleWeight: w, average: "weighted" })).toBeCloseTo(f1Score(yt, yp, { average: "weighted" }), 14);
      const cm = confusionMatrix(yt, yp, { sampleWeight: w, normalize: "pred" });
      const ref = confusionMatrix(yt, yp, { normalize: "pred" });
      cm.forEach((r, i) => r.forEach((v, j) => expect(v).toBeCloseTo(ref[i]![j]!, 14)));
    });
  }
  it("weighted counts stay in the caller's scale", () => {
    const w = Array(10).fill(1e-300);
    expect(accuracyScore(yt, yp, { sampleWeight: w, normalize: false })).toBeCloseTo(8e-300, 310);
    expect(confusionMatrix(yt, yp, { sampleWeight: w })[1]![1]! / 1e-300).toBeCloseTo(5, 12);
    expect(accuracyScore(yt, yp, { sampleWeight: Array(10).fill(1e308), normalize: false })).toBe(Infinity); // 8e308
  });
});

describe("helpers", () => {
  it("rescaleExponent leaves ordinary magnitudes alone", () => {
    expect(rescaleExponent([1e-70, 1e70])).toBe(0);
    expect(rescaleExponent([0, 0])).toBe(0);
    expect(rescaleExponent([Number.NaN])).toBe(0);
    expect(rescaleExponent([1e300])).toBe(996);
    expect(rescaleExponent([5e-324])).toBe(-1074);
  });
  it("ldexp terminates for infinite or NaN exponents (code.md F6)", () => {
    expect(ldexp(1, Infinity)).toBe(Infinity);
    expect(ldexp(1, -Infinity)).toBe(0);
    expect(ldexp(1, Number.NaN)).toBeNaN();
    expect(ldexp(2 ** -1074, 2097)).toBe(2 ** 1023);
    expect(ldexp(2 ** 1023, -2097)).toBe(2 ** -1074);
  });
});

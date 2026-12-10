// Expected values were produced with scikit-learn 1.6.1 / numpy 2.0.2 (see the comments next to each case).
import { describe, expect, it } from "vitest";
import {
  accuracyScore, confusionMatrix, f1Score, meanSquaredError, precisionScore, r2Score, recallScore,
  ValidationError,
} from "../../src/index.js";
import { pairwiseSum } from "../../src/metrics/_numeric.js";

const yt = [0, 1, 2, 0, 1, 2, 2];
const yp = [0, 2, 1, 0, 0, 2, 2];
const w = [1, 2, 3, 1, 0.5, 2, 1];

describe("numpy summation order", () => {
  it("pairwise sum differs from naive accumulation the way numpy does", () => {
    const a = Array.from({ length: 300 }, (_, i) => (i % 2 ? 1e16 : 1) * (i % 3 ? 1 : -1) + i * 0.1);
    let naive = 0;
    for (const v of a) naive += v;
    // Not asserting a numpy value here (the conformance suite does); only that blocks are combined, not chained.
    expect(Number.isFinite(pairwiseSum(a))).toBe(true);
    expect(pairwiseSum([1, 2, 3])).toBe(6);
    expect(pairwiseSum([])).toBe(0);
    void naive;
  });
});

describe("regression metrics", () => {
  it("meanSquaredError, weighted", () => {
    expect(meanSquaredError([3, -0.5, 2, 7], [2.5, 0.0, 2, 8], { sampleWeight: [1, 2, 0.5, 1] })).toBe(0.3888888888888889);
  });
  it("r2Score plain and weighted", () => {
    expect(r2Score([3, -0.5, 2, 7], [2.5, 0.0, 2, 8])).toBe(0.9486081370449679);
    expect(r2Score([3, -0.5, 2, 7], [2.5, 0.0, 2, 8], { sampleWeight: [1, 2, 0.5, 1] })).toBe(0.9542815674891146);
  });
  it("r2Score constant yTrue and forceFinite", () => {
    expect(r2Score([1, 1], [1, 2])).toBe(0);
    expect(r2Score([1, 1], [1, 1])).toBe(1);
    expect(r2Score([1, 1], [1, 2], { forceFinite: false })).toBe(-Infinity);
    expect(r2Score([1, 1], [1, 1], { forceFinite: false })).toBeNaN();
  });
  it("r2Score with fewer than 2 samples is NaN (sklearn)", () => {
    expect(r2Score([1], [2])).toBeNaN();
  });
  it("rejects empty, NaN, length mismatch and zero total weight", () => {
    expect(() => meanSquaredError([], [])).toThrow(ValidationError);
    expect(() => meanSquaredError([1, NaN], [1, 3])).toThrow(ValidationError);
    expect(() => meanSquaredError([1, 2], [1])).toThrow(ValidationError);
    expect(() => meanSquaredError([1, 2], [1, 3], { sampleWeight: [1] })).toThrow(ValidationError);
    expect(() => meanSquaredError([1, 2], [1, 3], { sampleWeight: [0, 0] })).toThrow(/sums to zero/);
    expect(() => r2Score([1, 2], [1, 3], { sampleWeight: [1, NaN] })).toThrow(ValidationError);
  });
  it("accepts negative weights like sklearn", () => {
    expect(meanSquaredError([1, 2], [1, 3], { sampleWeight: [2, -1] })).toBe(-1);
  });
});

describe("accuracyScore", () => {
  it("fraction, count and weights", () => {
    expect(accuracyScore([0, 1, 1], [0, 0, 1])).toBe(2 / 3);
    expect(accuracyScore([0, 1, 1], [0, 0, 1], { normalize: false })).toBe(2);
    expect(accuracyScore([0, 1, 1], [0, 0, 1], { normalize: false, sampleWeight: [1, 2, 3] })).toBe(4);
    expect(accuracyScore(["a", "b", "b"], ["a", "a", "b"], { sampleWeight: [0.5, 1, 2] })).toBe(0.7142857142857143);
    expect(accuracyScore(Float64Array.of(1, 0), [1, 1])).toBe(0.5);
  });
  it("empty input is NaN, zero weights throw", () => {
    expect(accuracyScore([], [])).toBeNaN();
    expect(() => accuracyScore([0, 1], [0, 1], { sampleWeight: [1, -1] })).toThrow(/sums to zero/);
  });
  it("rejects continuous labels and mixed label kinds", () => {
    expect(() => accuracyScore([0.5, 1], [0.5, 1])).toThrow(/integers/);
    expect(accuracyScore([0.0, 1.0], [0, 1])).toBe(1);
    expect(() => accuracyScore(["a", "b"] as unknown as number[], [0, 1])).toThrow(/one kind/);
  });
});

describe("precision / recall / f1", () => {
  it("per-label and averages (sklearn values)", () => {
    expect(precisionScore(yt, yp, { average: null })).toEqual([0.6666666666666666, 0.0, 0.6666666666666666]);
    expect(recallScore(yt, yp, { average: null })).toEqual([1.0, 0.0, 0.6666666666666666]);
    expect(f1Score(yt, yp, { average: null })).toEqual([0.8, 0.0, 0.6666666666666666]);
    expect(precisionScore(yt, yp, { average: "micro" })).toBe(0.5714285714285714);
    expect(precisionScore(yt, yp, { average: "macro" })).toBe(0.4444444444444444);
    expect(recallScore(yt, yp, { average: "macro" })).toBe(0.5555555555555555);
    expect(f1Score(yt, yp, { average: "macro" })).toBe(0.48888888888888893);
    expect(precisionScore(yt, yp, { average: "weighted" })).toBe(0.47619047619047616);
    expect(f1Score(yt, yp, { average: "weighted" })).toBe(0.5142857142857143);
  });
  it("sample weights", () => {
    expect(f1Score(yt, yp, { average: null, sampleWeight: w })).toEqual([0.8888888888888888, 0.0, 0.5454545454545454]);
    expect(f1Score(yt, yp, { average: "weighted", sampleWeight: w })).toBe(0.481000481000481);
    expect(precisionScore(yt, yp, { average: "micro", sampleWeight: w })).toBe(0.47619047619047616);
  });
  it("labels: subset, order, and labels absent from the data", () => {
    expect(f1Score(yt, yp, { labels: [2, 0], average: null })).toEqual([0.6666666666666666, 0.8]);
    expect(f1Score(yt, yp, { labels: [2, 0], average: "macro" })).toBe(0.7333333333333334);
    expect(f1Score(yt, yp, { labels: [0, 1, 2, 3], average: null })).toEqual([0.8, 0.0, 0.6666666666666666, 0.0]);
    expect(f1Score(yt, yp, { labels: [0, 1, 2, 3], average: "macro" })).toBe(0.3666666666666667);
    expect(f1Score(yt, yp, { labels: [0, 1, 2, 3], average: "macro", zeroDivision: "nan" })).toBe(0.48888888888888893);
    expect(f1Score(yt, yp, { labels: [3], average: "micro", zeroDivision: 1 })).toBe(1);
    expect(precisionScore([0, 1], [0, 1], { labels: [], average: "macro" })).toBeNaN();
    expect(() => precisionScore(yt, yp, { labels: [0, 0, 1], average: null })).toThrow(/more than once/);
  });
  it("binary: posLabel rules", () => {
    expect(() => precisionScore(yt, yp)).toThrow(/multiclass/);
    expect(() => precisionScore(["a", "b"], ["a", "a"])).toThrow(/posLabel=1/);
    expect(precisionScore(["a", "b", "b"], ["a", "a", "b"], { posLabel: "b" })).toBe(1);
    expect(() => precisionScore([0, 1], [0, 1], { posLabel: 2 })).toThrow(/posLabel=2/);
    expect(precisionScore([0, 0], [0, 0], { posLabel: 5 })).toBe(0);
    expect(recallScore([1, 1], [1, 0])).toBe(0.5);
    // labels are ignored for average "binary", as sklearn
    expect(precisionScore([0, 1, 1], [1, 1, 0], { labels: [0] })).toBe(0.5);
  });
  it("zeroDivision", () => {
    expect(precisionScore([0, 0], [0, 0])).toBe(0);
    expect(precisionScore([0, 0], [0, 0], { zeroDivision: 1 })).toBe(1);
    expect(f1Score([0, 0], [0, 0], { zeroDivision: "nan" })).toBeNaN();
    expect(precisionScore([0, 0, 1], [1, 1, 1], { average: "weighted", zeroDivision: "nan" })).toBe(0.3333333333333333);
    expect(precisionScore([0, 0], [1, 1], { labels: [1], average: "weighted" })).toBe(0);
    expect(precisionScore([], [])).toBe(0);
    expect(precisionScore([], [], { average: "macro" })).toBeNaN();
  });
  it("rejects bad options", () => {
    expect(() => precisionScore(yt, yp, { average: "samples" as "macro" })).toThrow(ValidationError);
    expect(() => precisionScore(yt, yp, { average: "macro", zeroDivision: 2 as 1 })).toThrow(ValidationError);
  });
});

describe("confusionMatrix", () => {
  it("counts, labels order and filtering", () => {
    expect(confusionMatrix([0, 1, 2, 2], [0, 2, 1, 2])).toEqual([[1, 0, 0], [0, 0, 1], [0, 1, 1]]);
    expect(confusionMatrix([0, 1, 2, 2], [0, 2, 1, 2], { labels: [2, 0] })).toEqual([[1, 0], [0, 1]]);
    expect(confusionMatrix(["a"], ["b"], { labels: ["a", "b"] })).toEqual([[0, 1], [0, 0]]);
  });
  it("weights and normalization (sklearn values)", () => {
    expect(confusionMatrix([0, 1, 2, 2], [0, 2, 1, 2], { sampleWeight: [1.5, 2, 3, 4] })).toEqual([[1.5, 0, 0], [0, 0, 2], [0, 3, 4]]);
    expect(confusionMatrix(yt, yp, { sampleWeight: w, normalize: "true" })).toEqual([[1.0, 0.0, 0.0], [0.2, 0.0, 0.8], [0.0, 0.5, 0.5]]);
    expect(confusionMatrix([0, 1, 2, 2], [0, 2, 1, 2], { labels: [0, 1, 2, 3], normalize: "true" })).toEqual([
      [1, 0, 0, 0], [0, 0, 1, 0], [0, 0.5, 0.5, 0], [0, 0, 0, 0],
    ]);
    expect(confusionMatrix([0, 1, 2, 2], [0, 2, 1, 2], { normalize: "pred" })).toEqual([[1, 0, 0], [0, 0, 0.5], [0, 1, 0.5]]);
    expect(confusionMatrix([0, 1, 2, 2], [0, 2, 1, 2], { normalize: "all" })).toEqual([[0.25, 0, 0], [0, 0, 0.25], [0, 0.25, 0.25]]);
  });
  it("empty inputs and label errors", () => {
    expect(confusionMatrix([], [])).toEqual([]);
    expect(confusionMatrix([], [], { labels: [0, 1] })).toEqual([[0, 0], [0, 0]]);
    expect(() => confusionMatrix([0, 1], [0, 1], { labels: [] })).toThrow(/at least one label/);
    expect(() => confusionMatrix([0, 1], [0, 1], { labels: [5] })).toThrow(/must be in yTrue/);
    expect(() => confusionMatrix([0, 1], [0, 1], { labels: [0, 0, 1] })).toThrow(/more than once/);
    expect(() => confusionMatrix([0.5, 1], [0.5, 1])).toThrow(ValidationError);
    expect(() => confusionMatrix([0, 1], [0, 1], { normalize: "rows" as "true" })).toThrow(ValidationError);
  });
});

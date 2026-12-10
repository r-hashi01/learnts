import { expect, it } from "vitest";
import { LogisticRegression, Ridge, StandardScaler, ValidationError, accuracyScore, f1Score, precisionScore, recallScore, trainTestSplitIndices } from "../../src/index.js";

// JS callers (and code ported from sklearn, where None often has a meaning) can pass null.
// null must never silently become the default.
it("rejects null options instead of using the default", () => {
  const n = null as never;
  expect(() => new LogisticRegression({ penalty: n })).toThrow(/use "none"/);
  expect(() => new LogisticRegression({ C: n })).toThrow(ValidationError);
  expect(() => new Ridge({ alpha: n })).toThrow(ValidationError);
  expect(() => new StandardScaler({ withMean: n })).toThrow(ValidationError);
  expect(() => accuracyScore([1], [1], { normalize: n })).toThrow(ValidationError);
  expect(() => trainTestSplitIndices(10, { shuffle: n })).toThrow(ValidationError);
  expect(() => precisionScore([0, 1], [0, 1], { posLabel: n })).toThrow(ValidationError);
  expect(() => recallScore([0, 1], [0, 1], { zeroDivision: n })).toThrow(ValidationError);
  expect(() => f1Score([0, 1], [0, 1], n)).toThrow(ValidationError);
});

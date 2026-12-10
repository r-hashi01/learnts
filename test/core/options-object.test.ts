import { expect, it } from "vitest";
import {
  LinearRegression, LogisticRegression, MinMaxScaler, Ridge, StandardScaler, ValidationError,
  accuracyScore, confusionMatrix, f1Score, meanSquaredError, precisionScore, r2Score, recallScore,
  trainTestSplit, trainTestSplitIndices,
} from "../../src/index.js";

// The options / hyperparameter object itself may come in as null (or a non-object) from JS callers.
// Parameter defaults only cover undefined, so every public entry must reject these with a ValidationError,
// not a TypeError from a property access, and never treat them as "use the defaults".
const bad: ReadonlyArray<[string, unknown]> = [
  ["null", null], ["number", 1], ["zero", 0], ["false", false], ["string", "x"], ["empty string", ""], ["array", []],
];

const entries: ReadonlyArray<[string, (o: never) => unknown]> = [
  ["StandardScaler", (o) => new StandardScaler(o)],
  ["MinMaxScaler", (o) => new MinMaxScaler(o)],
  ["LinearRegression", (o) => new LinearRegression(o)],
  ["Ridge", (o) => new Ridge(o)],
  ["LogisticRegression", (o) => new LogisticRegression(o)],
  ["trainTestSplitIndices", (o) => trainTestSplitIndices(10, o)],
  ["trainTestSplit", (o) => trainTestSplit([[0], [1], [2], [3]], [0, 1, 0, 1], o)],
  ["accuracyScore", (o) => accuracyScore([0, 1], [0, 1], o)],
  ["precisionScore", (o) => precisionScore([0, 1], [0, 1], o)],
  ["recallScore", (o) => recallScore([0, 1], [0, 1], o)],
  ["f1Score", (o) => f1Score([0, 1], [0, 1], o)],
  ["confusionMatrix", (o) => confusionMatrix([0, 1], [0, 1], o)],
  ["meanSquaredError", (o) => meanSquaredError([0, 1], [0, 1], o)],
  ["r2Score", (o) => r2Score([0, 1], [0, 1], o)],
];

for (const [name, call] of entries) {
  it(`${name}: rejects a null or non-object options argument with ValidationError`, () => {
    for (const [kind, v] of bad) {
      expect(() => call(v as never), kind).toThrow(ValidationError);
    }
    expect(() => call(undefined as never)).not.toThrow();
    expect(() => call({} as never)).not.toThrow();
  });
}

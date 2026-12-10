// Malformed input must throw ValidationError (reference/fixtures/errors.json). sklearn 1.6.1 raises on each of these
// (recorded as sklearnRaises), except where the case cites a DESIGN.md rule instead.
import { describe, expect, it } from "vitest";
import {
  LearntsError, LinearRegression, LogisticRegression, MinMaxScaler, Ridge, StandardScaler, ValidationError,
  accuracyScore, confusionMatrix, meanSquaredError, precisionScore, r2Score, trainTestSplitIndices,
  type Label, type MatrixLike, type TrainTestSplitOptions,
} from "../../src/index.js";
import { loadFixture, type ErrorsFixture } from "./_support/fixtures.js";

const fx = loadFixture<ErrorsFixture>("errors.json");

type Args = { X?: number[][]; y?: Label[]; XTest?: number[][]; params?: Record<string, unknown>; yTrue?: Label[]; yPred?: Label[];
  options?: Record<string, unknown>; n?: number };

function run(op: string, a: Args): unknown {
  const X = a.X as MatrixLike;
  const p = (a.params ?? {}) as never;
  switch (op) {
    case "StandardScaler.fit": return new StandardScaler(p).fit(X);
    case "StandardScaler.predict": return new StandardScaler(p).fit(X).transform(a.XTest!);
    case "MinMaxScaler.fit": return new MinMaxScaler(p).fit(X);
    case "MinMaxScaler.predict": return new MinMaxScaler(p).fit(X).transform(a.XTest!);
    case "LinearRegression.fit": return new LinearRegression(p).fit(X, a.y as number[]);
    case "LinearRegression.predict": return new LinearRegression(p).fit(X, a.y as number[]).predict(a.XTest!);
    case "Ridge.fit": return new Ridge(p).fit(X, a.y as number[]);
    case "Ridge.predict": return new Ridge(p).fit(X, a.y as number[]).predict(a.XTest!);
    case "LogisticRegression.fit": return new LogisticRegression(p).fit(X, a.y!);
    case "LogisticRegression.predict": return new LogisticRegression(p).fit(X, a.y!).predict(a.XTest!);
    case "meanSquaredError": return meanSquaredError(a.yTrue as number[], a.yPred as number[], (a.options ?? {}) as never);
    case "r2Score": return r2Score(a.yTrue as number[], a.yPred as number[], (a.options ?? {}) as never);
    case "accuracyScore": return accuracyScore(a.yTrue!, a.yPred!, (a.options ?? {}) as never);
    case "precisionScore": return precisionScore(a.yTrue!, a.yPred!, (a.options ?? {}) as never);
    case "confusionMatrix": return confusionMatrix(a.yTrue!, a.yPred!, (a.options ?? {}) as never);
    case "trainTestSplitIndices": return trainTestSplitIndices(a.n!, { randomState: 0, ...(a.options ?? {}) } as TrainTestSplitOptions);
    default: throw new Error(`unknown op ${op} in errors.json`);
  }
}

describe("malformed input throws ValidationError", () => {
  for (const tc of fx.errors) {
    it(`${tc.id} (${tc.op}; sklearn: ${tc.sklearnRaises ?? tc.source})`, () => {
      let thrown: unknown;
      try {
        run(tc.op, tc.args as Args);
      } catch (e) {
        thrown = e;
      }
      expect(thrown, "no error was thrown").toBeDefined();
      expect(thrown, `threw ${String(thrown)}`).toBeInstanceOf(ValidationError);
      expect(thrown).toBeInstanceOf(LearntsError);
      expect((thrown as Error).message.length).toBeGreaterThan(0);
    });
  }
});

// Every public constructor, method and function rejects positional arguments beyond the ones it
// declares. JavaScript drops extra arguments silently, so a scikit-learn call such as
// `model.score(X, y, sampleWeight)` used to return the unweighted value, and `fit(X, y, sampleWeight)`
// fitted without weights. TypeScript already rejects these calls; this is the run-time check for
// JavaScript callers. An extra argument is rejected even when its value is undefined.
import { describe, expect, it } from "vitest";
import * as learnts from "../../src/index.js";
import {
  LinearRegression, LogisticRegression, MinMaxScaler, Ridge, StandardScaler, ValidationError,
  accuracyScore, confusionMatrix, f1Score, meanSquaredError, precisionScore, r2Score, recallScore,
  trainTestSplit, trainTestSplitIndices,
} from "../../src/index.js";

const X = [[1, 2], [2, 1], [3, 5], [4, 3], [5, 6], [6, 4]];
const yr = [3, 3.5, 7.9, 7.2, 11.1, 10.2];
const yc = [1, 0, 1, 0, 1, 0];
const w = [10, 1, 1, 1, 1, 10];

const linear = new LinearRegression().fit(X, yr);
const ridge = new Ridge().fit(X, yr);
const logistic = new LogisticRegression().fit(X, yc);
const standard = new StandardScaler().fit(X);
const minMax = new MinMaxScaler().fit(X);

/** Loosely typed call, as from JavaScript. */
type AnyCall = (...args: unknown[]) => unknown;
const loose = (f: unknown): AnyCall => f as AnyCall;
const method = (obj: object, name: string): AnyCall => {
  const f = (obj as Record<string, unknown>)[name] as AnyCall;
  return (...args) => f.apply(obj, args);
};
const construct = (C: unknown): AnyCall => (...args) => Reflect.construct(C as new (...a: unknown[]) => unknown, args);

interface Entry {
  /** The accepted call as the message shows it, e.g. "LinearRegression.fit(X, y)". */
  readonly signature: string;
  readonly call: AnyCall;
  /** A valid call with every declared argument. */
  readonly args: readonly unknown[];
  /** What the message must say about what to do instead. */
  readonly hint: string;
}

const FIT = "fit takes no sampleWeight";
const ONLY_X = "takes only X";
const OPTS = "Pass every option as a key of the options object";
const PARAMS = "Pass every hyperparameter as a key of the one params object";

const entries: readonly Entry[] = [
  // constructors
  ...([["LinearRegression", LinearRegression], ["Ridge", Ridge], ["LogisticRegression", LogisticRegression],
    ["StandardScaler", StandardScaler], ["MinMaxScaler", MinMaxScaler]] as const).map(([name, C]): Entry => ({
    signature: `new ${name}(params)`, call: construct(C), args: [{}], hint: PARAMS,
  })),
  // unfitted models
  { signature: "LinearRegression.fit(X, y)", call: method(new LinearRegression(), "fit"), args: [X, yr], hint: FIT },
  { signature: "Ridge.fit(X, y)", call: method(new Ridge(), "fit"), args: [X, yr], hint: FIT },
  { signature: "LogisticRegression.fit(X, y)", call: method(new LogisticRegression(), "fit"), args: [X, yc], hint: FIT },
  { signature: "StandardScaler.fit(X)", call: method(new StandardScaler(), "fit"), args: [X], hint: "a scaler does not use y" },
  { signature: "StandardScaler.fitTransform(X)", call: method(new StandardScaler(), "fitTransform"), args: [X], hint: "a scaler does not use y" },
  { signature: "MinMaxScaler.fit(X)", call: method(new MinMaxScaler(), "fit"), args: [X], hint: "a scaler does not use y" },
  { signature: "MinMaxScaler.fitTransform(X)", call: method(new MinMaxScaler(), "fitTransform"), args: [X], hint: "a scaler does not use y" },
  // fitted models
  { signature: "FittedLinearRegression.predict(X)", call: method(linear, "predict"), args: [X], hint: ONLY_X },
  { signature: "FittedLinearRegression.score(X, y)", call: method(linear, "score"), args: [X, yr], hint: "use r2Score(y, fitted.predict(X), { sampleWeight })" },
  { signature: "FittedRidge.predict(X)", call: method(ridge, "predict"), args: [X], hint: ONLY_X },
  { signature: "FittedRidge.score(X, y)", call: method(ridge, "score"), args: [X, yr], hint: "use r2Score(y, fitted.predict(X), { sampleWeight })" },
  ...["predict", "predictProba", "predictLogProba", "decisionFunction"].map((m): Entry => ({
    signature: `FittedLogisticRegression.${m}(X)`, call: method(logistic, m), args: [X], hint: ONLY_X,
  })),
  { signature: "FittedLogisticRegression.score(X, y)", call: method(logistic, "score"), args: [X, yc], hint: "use accuracyScore(y, fitted.predict(X), { sampleWeight })" },
  ...(["transform", "inverseTransform"] as const).flatMap((m): Entry[] => [
    { signature: `FittedStandardScaler.${m}(X)`, call: method(standard, m), args: [X], hint: "no copy argument" },
    { signature: `FittedMinMaxScaler.${m}(X)`, call: method(minMax, m), args: [X], hint: "no copy argument" },
  ]),
  // functions
  { signature: "trainTestSplitIndices(nSamples, options)", call: loose(trainTestSplitIndices), args: [6, { randomState: 0 }], hint: OPTS },
  { signature: "trainTestSplit(X, y, options)", call: loose(trainTestSplit), args: [X, yc, { randomState: 0 }], hint: "call trainTestSplitIndices(nSamples, options) and index every array" },
  { signature: "accuracyScore(yTrue, yPred, options)", call: loose(accuracyScore), args: [yc, yc, {}], hint: OPTS },
  ...([["precisionScore", precisionScore], ["recallScore", recallScore], ["f1Score", f1Score]] as const).map(([name, f]): Entry => ({
    signature: `${name}(yTrue, yPred, options)`, call: loose(f), args: [yc, yc, {}], hint: OPTS,
  })),
  { signature: "confusionMatrix(yTrue, yPred, options)", call: loose(confusionMatrix), args: [yc, yc, {}], hint: OPTS },
  { signature: "meanSquaredError(yTrue, yPred, options)", call: loose(meanSquaredError), args: [yr, yr, {}], hint: OPTS },
  { signature: "r2Score(yTrue, yPred, options)", call: loose(r2Score), args: [yr, yr, {}], hint: OPTS },
];

/** Name of the entry point in a signature: "new Ridge(params)" -> "Ridge", "FittedRidge.score(X, y)" -> "FittedRidge.score". */
const entryName = (signature: string): string => signature.replace(/^new /, "").replace(/\(.*$/, "");

describe("extra positional arguments", () => {
  it("the table covers every public constructor, method and function", () => {
    const fitted: Record<string, object> = {
      FittedLinearRegression: linear, FittedRidge: ridge, FittedLogisticRegression: logistic,
      FittedStandardScaler: standard, FittedMinMaxScaler: minMax,
    };
    const errorClasses = new Set(["LearntsError", "ValidationError", "NumericalError"]);
    const publicNames: string[] = [];
    const methodsOf = (owner: string, proto: object) => {
      for (const m of Object.getOwnPropertyNames(proto)) {
        if (m === "constructor" || m === "scores") continue; // `scores` is private
        publicNames.push(`${owner}.${m}`);
      }
    };
    for (const [name, value] of Object.entries(learnts)) {
      if (typeof value !== "function" || errorClasses.has(name)) continue;
      publicNames.push(name);
      if (/^class\b/.test(Function.prototype.toString.call(value))) methodsOf(name, value.prototype as object);
    }
    for (const [name, model] of Object.entries(fitted)) methodsOf(name, Object.getPrototypeOf(model) as object);
    expect(entries.map((e) => entryName(e.signature)).sort()).toEqual(publicNames.sort());
  });

  for (const e of entries) {
    describe(e.signature, () => {
      const max = e.args.length;
      it("accepts the declared arguments", () => {
        expect(() => e.call(...e.args)).not.toThrow();
      });
      it("rejects one more argument, also when it is undefined", () => {
        for (const extra of [w, { sampleWeight: w }, 1, undefined]) {
          let err: unknown;
          try { e.call(...e.args, extra); } catch (x) { err = x; }
          expect(err, String(extra)).toBeInstanceOf(ValidationError);
          const msg = (err as Error).message;
          expect(msg).toContain(`${e.signature} accepts at most ${max === 1 ? "1 argument" : `${max} arguments`}, got ${max + 1}.`);
          expect(msg).toContain(e.hint);
        }
        expect(() => e.call(...e.args, undefined, undefined)).toThrow(`got ${max + 2}.`);
      });
    });
  }

  it("trailing optional arguments may still be passed as undefined", () => {
    expect(() => new Ridge(undefined)).not.toThrow();
    expect(r2Score(yr, yr, undefined)).toBe(1);
    expect(trainTestSplitIndices(6, undefined).test.length).toBe(2);
    expect(trainTestSplit(X, yc, undefined).XTest.length).toBe(2);
    expect(accuracyScore(yc, yc, undefined)).toBe(1);
  });

  it("score and fit with a positional sample weight fail instead of returning unweighted results", () => {
    const score = linear.score as unknown as AnyCall;
    expect(() => score.call(linear, X, yr, w)).toThrow(
      "FittedLinearRegression.score(X, y) accepts at most 2 arguments, got 3. score takes no sampleWeight in learnts 0.2; " +
      "for a weighted score use r2Score(y, fitted.predict(X), { sampleWeight }).",
    );
    // The suggested replacement gives the weighted value, which differs from the unweighted score.
    expect(r2Score(yr, linear.predict(X), { sampleWeight: w })).not.toBe(linear.score(X, yr));
    const fit = LinearRegression.prototype.fit as unknown as AnyCall;
    expect(() => fit.call(new LinearRegression(), X, yr, w)).toThrow(/^LinearRegression\.fit\(X, y\) accepts at most 2 arguments, got 3\. fit takes no sampleWeight in learnts 0\.2/);
  });

  it("a third array for trainTestSplit points to trainTestSplitIndices", () => {
    const split = trainTestSplit as unknown as AnyCall;
    for (const z of [yr, new Float64Array(yr)]) {
      expect(() => split(X, yc, z)).toThrow(/options must be an object, got an array\. trainTestSplit splits one X and one y/);
    }
    expect(() => split(X, yc, yr, { randomState: 0 })).toThrow(/trainTestSplit\(X, y, options\) accepts at most 3 arguments, got 4\. trainTestSplit splits one X and one y/);
  });
});

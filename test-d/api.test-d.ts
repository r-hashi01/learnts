// Compile-only API tests: `npm run test:types`. A `@ts-expect-error` line that compiles is itself an error.
import {
  StandardScaler, MinMaxScaler, LinearRegression, Ridge, LogisticRegression,
  trainTestSplit, precisionScore, confusionMatrix, accuracyScore,
  type FittedLinearRegression, type FittedLogisticRegression, type DenseMatrix,
} from "../src/index.js";

declare function run(f: () => void): void; // body never executes; only types matter
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function assertType<T extends true>(): T | void {}

run(() => {
  const X = [[1, 2], [3, 4], [5, 6]];
  const Xf = [Float64Array.of(1, 2), Float64Array.of(3, 4)];
  const Xd: DenseMatrix = { rows: 2, cols: 2, data: Float64Array.of(1, 2, 3, 4) };
  const y = [1, 2, 3];

  // Unfitted estimators have no predict/transform: a type error, not a runtime error.
  // @ts-expect-error predict before fit
  new LinearRegression().predict(X);
  // @ts-expect-error predict before fit
  new Ridge().predict(X);
  // @ts-expect-error predict before fit
  new LogisticRegression().predict(X);
  // @ts-expect-error predictProba before fit
  new LogisticRegression().predictProba(X);
  // @ts-expect-error transform before fit
  new StandardScaler().transform(X);
  // @ts-expect-error transform before fit
  new MinMaxScaler().transform(X);
  // @ts-expect-error coef before fit
  new LinearRegression().coef;

  // Fitted models are distinct types and expose predict.
  const lr: FittedLinearRegression = new LinearRegression().fit(X, y);
  const p: number[] = lr.predict(Xf);
  lr.predict(Xd);
  new LinearRegression().fit(Xd, Float64Array.of(1, 2));
  // Fitted state is read-only.
  // @ts-expect-error coef is readonly
  lr.coef[0] = 1;
  // Fitted classes are exported as types only, so they cannot be constructed by hand.
  void p;

  // Hyperparameter typos are caught.
  // @ts-expect-error unknown option
  new Ridge({ alpah: 1 });
  // @ts-expect-error penalty is a closed set
  new LogisticRegression({ penalty: "l1" });

  // Label types flow from fit to predict.
  const clf = new LogisticRegression().fit(X, ["cat", "dog", "cat"]);
  assertType<Equal<typeof clf, FittedLogisticRegression<"cat" | "dog">>>();
  const labels: ("cat" | "dog")[] = clf.predict(X);
  const ys: string[] = ["a", "b"];
  const clf2 = new LogisticRegression().fit(X, ys);
  assertType<Equal<ReturnType<typeof clf2.predict>, string[]>>();
  const clf3 = new LogisticRegression().fit(X, Int32Array.of(0, 1, 0));
  assertType<Equal<ReturnType<typeof clf3.predict>, number[]>>();
  void labels;

  // 1-D input where 2-D is required is a type error.
  // @ts-expect-error X must be 2-D
  new LinearRegression().fit([1, 2, 3], y);

  // Metrics: average null returns per-class scores.
  const s: number = precisionScore([0, 1], [0, 1]);
  const per: number[] = precisionScore(["a", "b"], ["a", "a"], { average: null });
  // @ts-expect-error per-class result is not a number
  const bad: number = precisionScore([0, 1], [1, 1], { average: null });
  // @ts-expect-error posLabel must match the label type
  precisionScore(["a", "b"], ["a", "a"], { posLabel: 1 });
  const cm: number[][] = confusionMatrix(["a"], ["b"], { labels: ["a", "b"] });
  accuracyScore(Float64Array.of(1, 0), [1, 1]);
  void s; void per; void bad; void cm;

  // StandardScaler.nSamplesSeen is per-feature when NaN counts differ (sklearn `n_samples_seen_`).
  const ss = new StandardScaler().fit(X);
  assertType<Equal<typeof ss.nSamplesSeen, number | readonly number[]>>();

  // Splits keep label types.
  const split = trainTestSplit(X, ["a", "b", "c"], { randomState: 0 });
  assertType<Equal<typeof split.yTrain, ("a" | "b" | "c")[]>>();
});

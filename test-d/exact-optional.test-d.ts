// Criterion U5 (0.1.3): with `exactOptionalPropertyTypes` (on in tsconfig.base.json, which test-d uses),
// an optional option or hyperparameter must also accept an explicit `undefined`, e.g. a `number | undefined`
// variable, because learnts treats undefined as "use the default" at run time.
import {
  StandardScaler, MinMaxScaler, LinearRegression, Ridge, LogisticRegression,
  trainTestSplit, trainTestSplitIndices, meanSquaredError, r2Score, accuracyScore, precisionScore, recallScore,
  f1Score, confusionMatrix, type FittedLogisticRegression, type Average,
} from "../src/index.js";

declare function run(f: () => void): void; // body never executes; only types matter
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function assertType<T extends true>(): T | void {}

// Guard: this file only tests something when the flag is on. Without exactOptionalPropertyTypes the
// line below compiles and the @ts-expect-error itself becomes the error.
// @ts-expect-error exactOptionalPropertyTypes must be enabled for these tests
const _flagCheck: { a?: number } = { a: undefined };

run(() => {
  const X = [[1, 2], [3, 4], [5, 6], [7, 8]];
  const y = [0, 1, 0, 1];
  const n: number | undefined = undefined as number | undefined;
  const b: boolean | undefined = undefined as boolean | undefined;
  const w: number[] | undefined = undefined as number[] | undefined;

  new StandardScaler({ withMean: b, withStd: b });
  new MinMaxScaler({ featureRange: undefined as readonly [number, number] | undefined, clip: b });
  new LinearRegression({ fitIntercept: b });
  new Ridge({ alpha: n, fitIntercept: b });
  new LogisticRegression({ penalty: undefined as "l2" | "none" | undefined, C: n, fitIntercept: b, maxIter: n, tol: n });

  trainTestSplitIndices(10, { testSize: n, trainSize: n, randomState: n, shuffle: b, stratify: w });
  trainTestSplit(X, y, { testSize: n, trainSize: n, randomState: n, shuffle: b, stratify: w });

  meanSquaredError(y, y, { sampleWeight: w });
  r2Score(y, y, { sampleWeight: w, forceFinite: b });
  accuracyScore(y, y, { normalize: b, sampleWeight: w });
  const zd = undefined as 0 | 1 | "nan" | undefined;
  const pos = undefined as number | undefined;
  const labels = undefined as number[] | undefined;
  const p1 = precisionScore(y, y, { labels, posLabel: pos, sampleWeight: w, zeroDivision: zd, average: undefined });
  assertType<Equal<typeof p1, number>>();
  const avg = undefined as Average | undefined;
  const r1 = recallScore(y, y, { average: avg });
  assertType<Equal<typeof r1, number>>();
  const r2 = f1Score(y, y, { average: null, zeroDivision: zd });
  assertType<Equal<typeof r2, number[]>>();
  const r3 = f1Score(y, y, { average: undefined as Average | null | undefined });
  assertType<Equal<typeof r3, number | number[]>>();
  f1Score(y, y, { average: avg, zeroDivision: zd });
  confusionMatrix(y, y, { labels, sampleWeight: w, normalize: undefined as "true" | "pred" | "all" | undefined });

  // A typical pattern: forward an optional seed.
  function split(seed?: number) {
    return trainTestSplitIndices(10, { randomState: seed });
  }
  split();

  // The fitted model's resolved hyperparameters are never undefined.
  const f = null as unknown as FittedLogisticRegression<number>;
  assertType<Equal<typeof f.params.C, number>>();
  assertType<Equal<typeof f.params.penalty, "l2" | "none">>();
  assertType<Equal<typeof f.params.maxIter, number>>();
  assertType<Equal<typeof f.params.fitIntercept, boolean>>();

  // Unknown keys in a literal are still type errors (the run-time check covers variables and JS).
  // @ts-expect-error random_state is not an option (did you mean randomState?)
  trainTestSplitIndices(10, { random_state: 0 });
  // @ts-expect-error solver is not an option
  new LogisticRegression({ solver: "lbfgs" });
});
export { _flagCheck };

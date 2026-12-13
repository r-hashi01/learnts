// Every public constructor and every public function that takes an options object
// rejects keys it does not know with a ValidationError naming the key and the entry point. A scikit-learn
// spelling gets a "did you mean" with the learnts name; a scikit-learn option learnts lacks is called out
// as unsupported; anything else lists the accepted keys. This holds for plain JS and for TS callers that
// pass the object through a variable (where TypeScript's excess-property check does not apply).
import { describe, expect, it } from "vitest";
import {
  LinearRegression, LogisticRegression, MinMaxScaler, Ridge, StandardScaler, ValidationError,
  accuracyScore, confusionMatrix, f1Score, meanSquaredError, precisionScore, r2Score, recallScore,
  trainTestSplit, trainTestSplitIndices,
  type AccuracyOptions, type ConfusionMatrixOptions, type LinearRegressionParams, type LogisticRegressionParams,
  type MinMaxScalerParams, type PrfOptions, type R2ScoreOptions, type RegressionMetricOptions, type RidgeParams,
  type StandardScalerParams, type TrainTestSplitOptions, type Average,
} from "../../src/index.js";

/** Every key of T, required: a test object of this type must list every option the interface declares. */
type AllKeys<T> = { [K in keyof T]-?: Exclude<T[K], undefined> };

interface Entry {
  readonly name: string;
  readonly call: (o: unknown) => unknown;
  /** Valid values for every declared option (type-checked against the public interface). */
  readonly full: object;
  /** [key, expected message fragment] */
  readonly bad: ReadonlyArray<readonly [string, string]>;
}

const X4 = [[0], [1], [2], [3], [4], [5], [6], [7]];
const y4 = [0, 1, 0, 1, 0, 1, 0, 1];
const prfFull: AllKeys<PrfOptions<number> & { average: Average | null }> = {
  labels: [0, 1], posLabel: 1, sampleWeight: [1, 1, 1, 1], zeroDivision: 0, average: "macro",
};

const entries: readonly Entry[] = [
  {
    name: "StandardScaler", call: (o) => new StandardScaler(o as never),
    full: { withMean: true, withStd: false } satisfies AllKeys<StandardScalerParams>,
    bad: [["with_mean", 'did you mean "withMean"'], ["with_std", 'did you mean "withStd"'], ["copy", 'does not support "copy"'], ["mean", 'Accepted options: "withMean", "withStd"']],
  },
  {
    name: "MinMaxScaler", call: (o) => new MinMaxScaler(o as never),
    full: { featureRange: [-1, 1], clip: true } satisfies AllKeys<MinMaxScalerParams>,
    bad: [["feature_range", 'did you mean "featureRange"'], ["copy", 'does not support "copy"'], ["range", 'Accepted options: "featureRange", "clip"']],
  },
  {
    name: "LinearRegression", call: (o) => new LinearRegression(o as never),
    full: { fitIntercept: false } satisfies AllKeys<LinearRegressionParams>,
    bad: [["fit_intercept", 'did you mean "fitIntercept"'], ["copy_X", 'does not support "copy_X"'], ["n_jobs", 'does not support "n_jobs"'], ["positive", 'does not support "positive"'], ["normalize", 'Accepted options: "fitIntercept"']],
  },
  {
    name: "Ridge", call: (o) => new Ridge(o as never),
    full: { alpha: 2, fitIntercept: false } satisfies AllKeys<RidgeParams>,
    bad: [["fit_intercept", 'did you mean "fitIntercept"'], ["Alpha", 'did you mean "alpha"'], ["solver", 'does not support "solver"'], ["max_iter", 'does not support "max_iter"'], ["tol", 'does not support "tol"'], ["random_state", 'does not support "random_state"'], ["lambda", 'Accepted options: "alpha", "fitIntercept"']],
  },
  {
    name: "LogisticRegression", call: (o) => new LogisticRegression(o as never),
    full: { penalty: "none", C: 2, fitIntercept: false, maxIter: 5, tol: 1e-6 } satisfies AllKeys<LogisticRegressionParams>,
    bad: [
      ["max_iter", 'did you mean "maxIter"'], ["fit_intercept", 'did you mean "fitIntercept"'], ["c", 'did you mean "C"'],
      ["solver", 'does not support "solver"'], ["class_weight", 'does not support "class_weight"'], ["classWeight", 'does not support "classWeight"'],
      ["multi_class", 'does not support "multi_class"'], ["n_jobs", 'does not support "n_jobs"'], ["l1_ratio", 'does not support "l1_ratio"'],
      ["dual", 'does not support "dual"'], ["warm_start", 'does not support "warm_start"'], ["verbose", 'does not support "verbose"'],
      ["intercept_scaling", 'does not support "intercept_scaling"'], ["random_state", 'does not support "random_state"'],
      ["lr", 'Accepted options: "penalty", "C", "fitIntercept", "maxIter", "tol"'],
    ],
  },
  {
    name: "trainTestSplitIndices", call: (o) => trainTestSplitIndices(8, o as never),
    full: { testSize: 2, trainSize: 4, randomState: 0, shuffle: true, stratify: y4 } satisfies AllKeys<TrainTestSplitOptions>,
    bad: [["random_state", 'did you mean "randomState"'], ["test_size", 'did you mean "testSize"'], ["train_size", 'did you mean "trainSize"'], ["seed", "Accepted options:"]],
  },
  {
    name: "trainTestSplit", call: (o) => trainTestSplit(X4, y4, o as never),
    full: { testSize: 2, trainSize: 4, randomState: 0, shuffle: true, stratify: y4 } satisfies AllKeys<TrainTestSplitOptions>,
    bad: [["random_state", 'did you mean "randomState"'], ["test_size", 'did you mean "testSize"'], ["arrays", "Accepted options:"]],
  },
  {
    name: "accuracyScore", call: (o) => accuracyScore([0, 1, 1, 0], [0, 1, 0, 0], o as never),
    full: { normalize: false, sampleWeight: [1, 2, 1, 1] } satisfies AllKeys<AccuracyOptions>,
    bad: [["sample_weight", 'did you mean "sampleWeight"'], ["weights", 'Accepted options: "normalize", "sampleWeight"']],
  },
  ...(["precisionScore", "recallScore", "f1Score"] as const).map((name): Entry => ({
    name,
    call: (o) => ({ precisionScore, recallScore, f1Score })[name]([0, 1, 1, 0], [0, 1, 0, 0], o as never),
    full: prfFull,
    bad: [["pos_label", 'did you mean "posLabel"'], ["zero_division", 'did you mean "zeroDivision"'], ["sample_weight", 'did you mean "sampleWeight"'], ["avg", "Accepted options:"]],
  })),
  {
    name: "confusionMatrix", call: (o) => confusionMatrix([0, 1, 1, 0], [0, 1, 0, 0], o as never),
    full: { labels: [1, 0], sampleWeight: [1, 1, 2, 1], normalize: "true" } satisfies AllKeys<ConfusionMatrixOptions<number>>,
    bad: [["sample_weight", 'did you mean "sampleWeight"'], ["Normalize", 'did you mean "normalize"'], ["classes", 'Accepted options: "labels", "sampleWeight", "normalize"']],
  },
  {
    name: "meanSquaredError", call: (o) => meanSquaredError([1, 2, 3], [1, 2, 4], o as never),
    full: { sampleWeight: [1, 1, 2] } satisfies AllKeys<RegressionMetricOptions>,
    bad: [["squared", 'does not support "squared"'], ["multioutput", 'does not support "multioutput"'], ["sample_weight", 'did you mean "sampleWeight"'], ["root", 'Accepted options: "sampleWeight"']],
  },
  {
    name: "r2Score", call: (o) => r2Score([1, 2, 3], [1, 2, 4], o as never),
    full: { sampleWeight: [1, 1, 2], forceFinite: false } satisfies AllKeys<R2ScoreOptions>,
    bad: [["force_finite", 'did you mean "forceFinite"'], ["multioutput", 'does not support "multioutput"'], ["adjusted", 'Accepted options: "sampleWeight", "forceFinite"']],
  },
];

describe("unknown option keys", () => {
  it("covers all 14 public entry points that take options", () => {
    expect(entries.map((e) => e.name).sort()).toEqual([
      "LinearRegression", "LogisticRegression", "MinMaxScaler", "Ridge", "StandardScaler",
      "accuracyScore", "confusionMatrix", "f1Score", "meanSquaredError", "precisionScore", "r2Score", "recallScore",
      "trainTestSplit", "trainTestSplitIndices",
    ]);
  });

  for (const e of entries) {
    describe(e.name, () => {
      it("accepts every declared option (with a value, and as undefined)", () => {
        expect(() => e.call(e.full)).not.toThrow();
        for (const k of Object.keys(e.full)) expect(() => e.call({ [k]: undefined }), k).not.toThrow();
        expect(() => e.call({})).not.toThrow();
        expect(() => e.call(undefined)).not.toThrow();
      });
      for (const [key, fragment] of e.bad) {
        it(`rejects ${JSON.stringify(key)} naming the key and ${e.name}`, () => {
          // Alone, next to valid options, and with an undefined value: always rejected.
          for (const o of [{ [key]: 1 }, { ...e.full, [key]: 1 }, { [key]: undefined }]) {
            let err: unknown;
            try { e.call(o); } catch (x) { err = x; }
            expect(err, JSON.stringify(o)).toBeInstanceOf(ValidationError);
            const msg = (err as Error).message;
            expect(msg).toContain(`Unknown option ${JSON.stringify(key)} for ${e.name}.`);
            expect(msg).toContain(fragment);
          }
        });
      }
    });
  }

  it("snake_case gets the camelCase hint; a case-only difference gets just the suggestion", () => {
    expect(() => trainTestSplitIndices(10, { random_state: 0 } as never)).toThrow(
      'Unknown option "random_state" for trainTestSplitIndices. learnts uses camelCase names: did you mean "randomState"?',
    );
    expect(() => new LogisticRegression({ c: 1 } as never)).toThrow('Unknown option "c" for LogisticRegression. did you mean "C"?');
  });

  it("TS callers passing the options through a variable are stopped at run time too", () => {
    // No excess-property check applies to a variable: this compiles (testSize overlaps), so only the
    // run-time check can catch the sklearn spelling that used to be ignored (non-reproducible split).
    const opts = { random_state: 0, testSize: 0.2 };
    expect(() => trainTestSplitIndices(10, opts)).toThrow(ValidationError);
    const lr = { max_iter: 5, C: 1 };
    expect(() => new LogisticRegression(lr)).toThrow(/did you mean "maxIter"/);
    const p = { pos_label: 0, average: "binary" as const };
    expect(() => precisionScore([0, 0, 1, 1], [0, 1, 1, 1], p)).toThrow(/did you mean "posLabel"/);
  });

  it("an inherited key is treated like an own key: accepted keys are used, unknown keys are rejected", () => {
    // Accepted options are read through the prototype chain, so an unknown inherited key must not be ignored.
    const inherited = Object.create({ testSize: 0.5, randomState: 0 }) as TrainTestSplitOptions;
    expect(trainTestSplitIndices(10, inherited)).toEqual(trainTestSplitIndices(10, { testSize: 0.5, randomState: 0 }));
    expect(() => trainTestSplitIndices(10, Object.create({ testSize: 0.5, random_state: 0 }) as TrainTestSplitOptions)).toThrow(
      'Unknown option "random_state" (inherited through the prototype chain) for trainTestSplitIndices. learnts uses camelCase names: did you mean "randomState"?',
    );
    for (const e of entries) {
      const [key, fragment] = e.bad[0]!;
      for (const o of [Object.create({ [key]: 1 }), Object.create({ ...e.full, [key]: undefined }), Object.create(Object.create({ [key]: 1 }))]) {
        let err: unknown;
        try { e.call(o); } catch (x) { err = x; }
        expect(err, `${e.name} ${key}`).toBeInstanceOf(ValidationError);
        expect((err as Error).message).toContain(`Unknown option ${JSON.stringify(key)} (inherited through the prototype chain) for ${e.name}.`);
        expect((err as Error).message).toContain(fragment);
      }
      expect(() => e.call(Object.create(e.full)), e.name).not.toThrow();
    }
  });

  it("an unfitted model can be passed as params (its methods are not enumerable keys)", () => {
    expect(new LogisticRegression(new LogisticRegression({ C: 2, maxIter: 7 })).maxIter).toBe(7);
    expect(new Ridge(new Ridge({ alpha: 3 })).alpha).toBe(3);
    expect(new LinearRegression(new LinearRegression({ fitIntercept: false })).fitIntercept).toBe(false);
    expect(new StandardScaler(new StandardScaler({ withStd: false })).withStd).toBe(false);
    expect(new MinMaxScaler(new MinMaxScaler({ clip: true })).clip).toBe(true);
  });

  it("symbol keys and non-enumerable keys are not options and are ignored", () => {
    expect(() => new Ridge({ [Symbol("tag")]: 1 } as RidgeParams)).not.toThrow();
    expect(() => new Ridge(Object.defineProperty({}, "tag", { value: 1, enumerable: false }) as RidgeParams)).not.toThrow();
  });
});

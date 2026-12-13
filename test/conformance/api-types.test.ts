// Type requirements of the case, checked by the compiler (`npx tsc -p tsconfig.json --noEmit` type-checks this file;
// every `@ts-expect-error` that stops being an error fails the type check) plus a few runtime facts.
// Independent of the maintainer's test-d/api.test-d.ts; see also test/conformance/package.test.ts for the published package.
import { describe, expect, it } from "vitest";
import * as api from "../../src/index.js";
import {
  LinearRegression, LogisticRegression, MinMaxScaler, Ridge, StandardScaler, trainTestSplit,
  type DenseMatrix, type FittedLogisticRegression, type FittedStandardScaler,
} from "../../src/index.js";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assertType = <T extends true>(): T | undefined => undefined;

// Never called: only compiled.
export function compileTimeChecks(): void {
  const X = [[1, 2], [3, 4], [5, 6]];
  const Xro: ReadonlyArray<readonly number[]> = X;
  const Xf: Float64Array[] = [Float64Array.of(1, 2), Float64Array.of(3, 4)];
  const Xd: DenseMatrix = { rows: 2, cols: 2, data: Float64Array.of(1, 2, 3, 4) };
  const y = [1, 2, 3];
  const yf = Float64Array.of(1, 2);

  // 1. Unfitted estimators expose no fitted API: calling it is a type error.
  // @ts-expect-error predict before fit
  new LinearRegression().predict(X);
  // @ts-expect-error score before fit
  new LinearRegression().score(X, y);
  // @ts-expect-error coef before fit
  void new LinearRegression().coef;
  // @ts-expect-error predict before fit
  new Ridge({ alpha: 2 }).predict(X);
  // @ts-expect-error intercept before fit
  void new Ridge().intercept;
  // @ts-expect-error predict before fit
  new LogisticRegression().predict(X);
  // @ts-expect-error predictProba before fit
  new LogisticRegression().predictProba(X);
  // @ts-expect-error predictLogProba before fit
  new LogisticRegression().predictLogProba(X);
  // @ts-expect-error decisionFunction before fit
  new LogisticRegression().decisionFunction(X);
  // @ts-expect-error classes before fit
  void new LogisticRegression().classes;
  // @ts-expect-error transform before fit
  new StandardScaler().transform(X);
  // @ts-expect-error inverseTransform before fit
  new StandardScaler().inverseTransform(X);
  // @ts-expect-error mean before fit
  void new StandardScaler().mean;
  // @ts-expect-error transform before fit
  new MinMaxScaler().transform(X);

  // 2. number[][], readonly rows, Float64Array rows, DenseMatrix and Float64Array targets are accepted as they are.
  const lr = new LinearRegression().fit(Xro, yf);
  const p1: number[] = lr.predict(X);
  lr.predict(Xf);
  lr.predict(Xd);
  new Ridge().fit(Xf, y).predict(Xd);
  new StandardScaler().fit(Xd).transform(Xf);
  new MinMaxScaler({ featureRange: [-1, 1] }).fit(Xf).inverseTransform(Xd);
  new LogisticRegression().fit(Xd, Int32Array.of(0, 1));
  void p1;

  // ... but not 1-D data or non-numbers where a matrix is required.
  // @ts-expect-error X must be 2-D
  new Ridge().fit([1, 2, 3], y);
  // @ts-expect-error X must be 2-D
  new StandardScaler().fit(Float64Array.of(1, 2));
  // @ts-expect-error entries must be numbers
  new StandardScaler().fit([["1", "2"]]);

  // 3. Fitted models are distinct, read-only types.
  const ss: FittedStandardScaler = new StandardScaler().fit(X);
  // @ts-expect-error fitted state is readonly
  ss.mean = null;
  // @ts-expect-error fitted arrays are readonly
  lr.coef[0] = 0;
  // @ts-expect-error fitted arrays are readonly
  lr.coef.push(1);
  // @ts-expect-error fitted models cannot be re-fitted in place (no fit on the fitted type)
  lr.fit(X, y);
  // @ts-expect-error Fitted* classes are exported as types only
  void api.FittedLinearRegression;

  // 4. Label types flow from fit to predict.
  const clf = new LogisticRegression().fit(X, ["spam", "ham", "spam"] as const);
  assertType<Equal<typeof clf, FittedLogisticRegression<"spam" | "ham">>>();
  const lab: ("spam" | "ham")[] = clf.predict(X);
  // @ts-expect-error predict returns the fitted label type, not numbers
  const wrong: number[] = clf.predict(X);
  const clfN = new LogisticRegression().fit(X, Float64Array.of(0, 1, 0));
  assertType<Equal<ReturnType<typeof clfN.predict>, number[]>>();
  void lab; void wrong;

  // 5. Options are checked.
  // @ts-expect-error unknown option
  new LinearRegression({ normalize: true });
  // @ts-expect-error C must be a number
  new LogisticRegression({ C: "1" });
  // @ts-expect-error featureRange is a pair
  new MinMaxScaler({ featureRange: [0, 1, 2] });

  const split = trainTestSplit(X, ["a", "b", "c"] as const, { testSize: 1, randomState: 0 });
  assertType<Equal<typeof split.yTest, ("a" | "b" | "c")[]>>();
}

const VALUE_EXPORTS = [
  "LearntsError", "ValidationError", "NumericalError",
  "StandardScaler", "MinMaxScaler", "trainTestSplit", "trainTestSplitIndices",
  "LinearRegression", "Ridge", "LogisticRegression",
  "meanSquaredError", "r2Score", "accuracyScore", "precisionScore", "recallScore", "f1Score", "confusionMatrix",
];

describe("public API surface (runtime)", () => {
  it("exports the documented values; no Fitted* class and no internal helper is exported as a value", () => {
    const keys = Object.keys(api);
    for (const k of VALUE_EXPORTS) expect(keys).toContain(k);
    expect(keys.filter((k) => k.startsWith("Fitted"))).toEqual([]);
    for (const k of ["toDense", "toVector", "toLabels", "fitLeastSquares", "fitRidge", "fitLogistic", "notImplemented"]) expect(keys).not.toContain(k);
  });
  it("unfitted estimators carry no fitted API at runtime either (absent, or a ValidationError that points to fit's result)", () => {
    // 0.1.3 may add untyped predict/transform stubs to unfitted classes that throw a helpful error (0.1.3 usability); they
    // must never compute anything. Fitted data fields must be absent (undefined) or throw the same way.
    for (const e of [new LinearRegression(), new Ridge(), new LogisticRegression(), new StandardScaler(), new MinMaxScaler()]) {
      const r = e as unknown as Record<string, unknown>;
      for (const k of ["predict", "predictProba", "transform"]) {
        if (!(k in e)) continue;
        expect(typeof r[k], k).toBe("function");
        let err: unknown;
        try { (r[k] as (x: unknown) => unknown).call(e, [[1, 2]]); } catch (x) { err = x; }
        expect(err, `${e.constructor.name}.${k} before fit`).toBeInstanceOf(api.ValidationError);
        expect((err as Error).message).toMatch(/fit/);
      }
      for (const k of ["coef", "intercept", "mean", "classes"]) {
        let v: unknown;
        let err: unknown;
        try { v = r[k]; } catch (x) { err = x; }
        if (err !== undefined) expect(err).toBeInstanceOf(api.ValidationError);
        else expect(v, `${e.constructor.name}.${k} before fit`).toBeUndefined();
      }
    }
  });
  it("outputs are fresh arrays: mutating one result does not change the next result", () => {
    const m = new LinearRegression().fit([[0], [1], [2]], [1, 3, 5]);
    const a = m.predict([[3]]);
    a[0] = 123;
    expect(m.predict([[3]])[0]).toBeCloseTo(7, 12);
  });
});

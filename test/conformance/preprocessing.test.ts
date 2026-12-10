// Conformance: StandardScaler, MinMaxScaler vs scikit-learn 1.6.1 (reference/fixtures/preprocessing.json).
// Tolerances: reference/CRITERIA.md section 2.
import { describe, expect, it } from "vitest";
import { MinMaxScaler, StandardScaler } from "../../src/index.js";
import { CRITERIA, EPS, expectClose, expectIdentical } from "./_support/criteria.js";
import { loadFixture, type Matrix, type PreprocessingFixture } from "./_support/fixtures.js";
import { asMatrix, expectPlainArray, expectUnchanged, MATRIX_FORMS, snapshot } from "./_support/inputs.js";

const fx = loadFixture<PreprocessingFixture>("preprocessing.json");

function cFor(n: number): number {
  return Math.max(CRITERIA.preprocessing.c, 10 * n * EPS);
}
const colMaxAbs = (X: Matrix) => X[0]!.map((_, j) => Math.max(...X.map((r) => Math.abs(r[j]!))));

describe("StandardScaler conformance", () => {
  for (const tc of fx.standardScaler) {
    describe(tc.name, () => {
      const c = cFor(tc.X.length);
      const e = tc.expected;
      const d = tc.X[0]!.length;
      const mean = e.mean ?? new Array<number>(d).fill(0);
      const scale = e.scale ?? new Array<number>(d).fill(1);
      const M = colMaxAbs(tc.X);
      const fit = () => new StandardScaler(tc.params).fit(tc.X);
      const tolZ = (X: Matrix, Z: Matrix) => (k: number) => {
        const i = Math.floor(k / d), j = k % d;
        const mj = Math.abs(mean[j]!), sj = scale[j]!;
        return c * ((Math.abs(X[i]![j]!) + mj) / sj + Math.abs(Z[i]![j]!) * (1 + mj / sj));
      };

      it("fitted statistics (mean, variance, scale, nSamplesSeen, nFeaturesIn)", () => {
        const m = fit();
        expect(m.nSamplesSeen).toBe(e.nSamplesSeen);
        expect(m.nFeaturesIn).toBe(e.nFeaturesIn);
        if (e.mean === null) expect(m.mean).toBeNull();
        else expectClose(m.mean, e.mean, (j) => c * M[j]!, "mean");
        if (e.variance === null) expect(m.variance).toBeNull();
        else expectClose(m.variance, e.variance, (j, v) => c * (v + Math.abs(mean[j]!) * Math.sqrt(v)) + (c * M[j]!) ** 2, "variance");
        if (e.scale === null) expect(m.scale).toBeNull();
        else expectClose(m.scale, e.scale, (j, s) => c * (s + Math.abs(mean[j]!)), "scale");
      });
      it("transform(train)", () => {
        const Z = fit().transform(tc.X);
        expectPlainArray(Z, 2, "transform");
        expectClose(Z, e.transformTrain, tolZ(tc.X, e.transformTrain), "transform(train)");
      });
      it("transform(test)", () => {
        expectClose(fit().transform(tc.XTest), e.transformTest, tolZ(tc.XTest, e.transformTest), "transform(test)");
      });
      it("inverseTransform(reference transform(test))", () => {
        const Zr = e.transformTest;
        const Xb = fit().inverseTransform(Zr);
        expectPlainArray(Xb, 2, "inverseTransform");
        expectClose(Xb, e.inverseTransformOfTransformTest, (k) => {
          const i = Math.floor(k / d), j = k % d;
          const z = Math.abs(Zr[i]![j]!);
          return c * (2 * z * scale[j]! + Math.abs(mean[j]!) * (1 + z));
        }, "inverseTransform");
      });
      it("fitTransform equals fit().transform()", () => {
        const { model, transformed } = new StandardScaler(tc.params).fitTransform(tc.X);
        expectIdentical(transformed, fit().transform(tc.X), "fitTransform.transformed");
        expectIdentical(model.transform(tc.XTest), fit().transform(tc.XTest), "fitTransform.model");
      });
      it("number[][], Float64Array[] and DenseMatrix inputs give identical results; inputs are not mutated", () => {
        const outs = MATRIX_FORMS.map((form) => {
          const X = asMatrix(tc.X, form);
          const XT = asMatrix(tc.XTest, form);
          const sX = snapshot(X), sXT = snapshot(XT);
          const m = new StandardScaler(tc.params).fit(X);
          const Z = m.transform(XT);
          const B = m.inverseTransform(asMatrix(Z, form));
          expectUnchanged(sX, X, `${form} X`);
          expectUnchanged(sXT, XT, `${form} XTest`);
          return { mean: m.mean, variance: m.variance, scale: m.scale, Z, B };
        });
        for (const o of outs.slice(1)) {
          expect(o.mean).toEqual(outs[0]!.mean);
          expect(o.variance).toEqual(outs[0]!.variance);
          expect(o.scale).toEqual(outs[0]!.scale);
          expectIdentical(o.Z, outs[0]!.Z, "transform across input forms");
          expectIdentical(o.B, outs[0]!.B, "inverseTransform across input forms");
        }
      });
    });
  }
});

describe("MinMaxScaler conformance", () => {
  for (const tc of fx.minMaxScaler) {
    describe(tc.name, () => {
      const c = cFor(tc.X.length);
      const e = tc.expected;
      const d = tc.X[0]!.length;
      const params = tc.params.featureRange
        ? { ...tc.params, featureRange: [tc.params.featureRange[0], tc.params.featureRange[1]] as const }
        : { ...(tc.params.clip === undefined ? {} : { clip: tc.params.clip }) };
      const fit = () => new MinMaxScaler(params).fit(tc.X);
      const tolZ = (X: Matrix, Z: Matrix) => (k: number) => {
        const i = Math.floor(k / d), j = k % d;
        return c * (Math.abs(X[i]![j]!) * e.scale[j]! + Math.abs(e.min[j]!) + Math.abs(Z[i]![j]!));
      };

      it("fitted statistics (dataMin, dataMax, dataRange, scale, min)", () => {
        const m = fit();
        expect(m.nSamplesSeen).toBe(e.nSamplesSeen);
        expect(m.nFeaturesIn).toBe(e.nFeaturesIn);
        expectIdentical(m.dataMin, e.dataMin, "dataMin");
        expectIdentical(m.dataMax, e.dataMax, "dataMax");
        expectClose(m.dataRange, e.dataRange, (_j, v) => c * Math.abs(v), "dataRange");
        expectClose(m.scale, e.scale, (_j, v) => c * Math.abs(v), "scale");
        expectClose(m.min, e.min, (j, v) => c * (Math.abs(v) + Math.abs(e.dataMin[j]! * e.scale[j]!)), "min");
      });
      it("transform(train)", () => {
        const Z = fit().transform(tc.X);
        expectPlainArray(Z, 2, "transform");
        expectClose(Z, e.transformTrain, tolZ(tc.X, e.transformTrain), "transform(train)");
      });
      it("transform(test) (out-of-range rows; clip when requested)", () => {
        expectClose(fit().transform(tc.XTest), e.transformTest, tolZ(tc.XTest, e.transformTest), "transform(test)");
      });
      it("inverseTransform(reference transform(test))", () => {
        const Zr = e.transformTest;
        expectClose(fit().inverseTransform(Zr), e.inverseTransformOfTransformTest, (k, x) => {
          const i = Math.floor(k / d), j = k % d;
          return c * ((Math.abs(Zr[i]![j]!) + Math.abs(e.min[j]!)) / e.scale[j]! + Math.abs(x));
        }, "inverseTransform");
      });
      it("fitTransform equals fit().transform()", () => {
        const { model, transformed } = new MinMaxScaler(params).fitTransform(tc.X);
        expectIdentical(transformed, fit().transform(tc.X), "fitTransform.transformed");
        expectIdentical(model.transform(tc.XTest), fit().transform(tc.XTest), "fitTransform.model");
      });
      it("number[][], Float64Array[] and DenseMatrix inputs give identical results; inputs are not mutated", () => {
        const outs = MATRIX_FORMS.map((form) => {
          const X = asMatrix(tc.X, form);
          const XT = asMatrix(tc.XTest, form);
          const sX = snapshot(X), sXT = snapshot(XT);
          const m = new MinMaxScaler(params).fit(X);
          const Z = m.transform(XT);
          expectUnchanged(sX, X, `${form} X`);
          expectUnchanged(sXT, XT, `${form} XTest`);
          return { scale: m.scale, min: m.min, Z };
        });
        for (const o of outs.slice(1)) {
          expect(o.scale).toEqual(outs[0]!.scale);
          expect(o.min).toEqual(outs[0]!.min);
          expectIdentical(o.Z, outs[0]!.Z, "transform across input forms");
        }
      });
    });
  }
});

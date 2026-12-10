// Conformance: LogisticRegression vs the optimum of scikit-learn 1.6.1's objective (reference/fixtures/logistic.json).
// Outputs are compared, not coefficients. reference/CRITERIA.md section 4.
import { describe, expect, it } from "vitest";
import { LogisticRegression, type Label, type LogisticRegressionParams } from "../../src/index.js";
import { expectIdentical } from "./_support/criteria.js";
import { loadFixture, type LogisticCase, type LogisticFixture } from "./_support/fixtures.js";
import { asMatrix, expectPlainArray, expectUnchanged, MATRIX_FORMS, snapshot } from "./_support/inputs.js";
import { checkAgainstOptimum, checkConsistency, fitLogistic } from "./_support/logistic-checks.js";

const fx = loadFixture<LogisticFixture>("logistic.json");

describe("LogisticRegression conformance", () => {
  for (const tc of fx.logisticRegression) {
    describe(tc.name, () => {
      it("default parameters: converged, outputs within 5e-3 of the optimum, labels, sklearn stopping rule", () => {
        checkAgainstOptimum(fitLogistic(tc, "default"), tc, tc.optimum, "default");
      });
      it("tol=1e-10: outputs within 1e-6 of the optimum (same objective as sklearn)", () => {
        checkAgainstOptimum(fitLogistic(tc, "tight"), tc, tc.optimum, "tight");
      });
      it("outputs are internally consistent (proba / log-proba / decision / predict / score)", () => {
        const m = fitLogistic(tc, "default");
        checkConsistency(m, tc.XTest, undefined);
        checkConsistency(m, tc.X, tc.y);
      });
      it("output shapes and types (plain arrays, label type preserved, coef/intercept shapes as sklearn)", () => {
        const m = fitLogistic(tc, "default");
        const K = tc.classes.length;
        const P = m.predictProba(tc.XTest);
        expectPlainArray(P, 2, "predictProba");
        const pred = m.predict(tc.XTest);
        expectPlainArray(pred, 1, "predict");
        pred.forEach((v) => expect(typeof v).toBe(typeof tc.classes[0]));
        expect(m.coef.length).toBe(K === 2 ? 1 : K);
        expect(m.coef.every((r) => r.length === tc.X[0]!.length)).toBe(true);
        expect(m.intercept.length).toBe(K === 2 ? 1 : K);
        if (tc.params.fitIntercept === false) expect(m.intercept.every((v) => v === 0)).toBe(true);
        expect(m.nFeaturesIn).toBe(tc.X[0]!.length);
      });
      it("all input forms give identical results; inputs are not mutated", () => {
        const yForms: Label[][] | (Label[] | Float64Array | Int32Array)[] =
          typeof tc.y[0] === "number" ? [tc.y.slice(), Float64Array.from(tc.y as number[]), Int32Array.from(tc.y as number[])] : [tc.y.slice()];
        const outs: number[][][] = [];
        for (const form of MATRIX_FORMS) {
          for (const y of yForms) {
            const X = asMatrix(tc.X, form);
            const XT = asMatrix(tc.XTest, form);
            const sX = snapshot(X), sy = snapshot(y), sXT = snapshot(XT);
            const est = new LogisticRegression(tc.params as LogisticRegressionParams);
            const m = Array.isArray(y) ? est.fit(X, y as Label[]) : est.fit(X, y);
            outs.push(m.predictProba(XT));
            expectUnchanged(sX, X, `${form} X`);
            expectUnchanged(sy, y, "y");
            expectUnchanged(sXT, XT, `${form} XTest`);
          }
        }
        for (const o of outs.slice(1)) expectIdentical(o, outs[0], "predictProba across input forms");
      });
    });
  }
});

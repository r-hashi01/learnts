// Conformance: LinearRegression and Ridge vs scikit-learn 1.6.1 (reference/fixtures/linear.json).
// Coefficient tolerance (normwise): max(1e-9, 1e3 * kappa * eps), see reference/CRITERIA.md section 3.
import { describe, expect, it } from "vitest";
import { LinearRegression, Ridge } from "../../src/index.js";
import { expectClose, expectIdentical, linearCoefTol, safeNorm } from "./_support/criteria.js";
import { checkLinearSolution } from "./_support/linear-checks.js";
import { loadFixture, type LinearCase, type LinearFixture } from "./_support/fixtures.js";
import { asMatrix, asVector, expectPlainArray, expectUnchanged, MATRIX_FORMS, snapshot, VECTOR_FORMS } from "./_support/inputs.js";

const fx = loadFixture<LinearFixture>("linear.json");

interface FittedLinear {
  readonly coef: readonly number[];
  readonly intercept: number;
  readonly nFeaturesIn: number;
  readonly warnings: readonly { code: string; message: string }[];
  predict(X: number[][]): number[];
  score(X: number[][], y: number[]): number;
}

function predictTol(X: number[][], coef: number[], b: number, xMean: number[], tolF: number) {
  const nb = safeNorm(coef);
  return (i: number) => {
    const x = X[i]!;
    let s = Math.abs(b);
    for (let j = 0; j < x.length; j++) s += Math.abs(x[j]! * coef[j]!);
    return tolF * (s + safeNorm(x.map((v, j) => v - xMean[j]!)) * nb);
  };
}

function suite(kind: "LinearRegression" | "Ridge", cases: LinearCase[]) {
  describe(`${kind} conformance`, () => {
    for (const tc of cases) {
      describe(tc.name, () => {
        const tolF = linearCoefTol(tc.diag.kappa);
        const e = tc.expected;
        const make = () => (kind === "LinearRegression" ? new LinearRegression(tc.params) : new Ridge(tc.params));
        const fit = (): FittedLinear => make().fit(tc.X, tc.y) as FittedLinear;

        it("coef and intercept", () => {
          const m = fit();
          expect(m.nFeaturesIn).toBe(e.nFeaturesIn);
          checkLinearSolution(m.coef, m.intercept, e, tc.diag.xMean, tolF, "vs sklearn");
        });
        if (kind === "LinearRegression") {
          it("rank and singularValues", () => {
            const m = make().fit(tc.X, tc.y) as ReturnType<LinearRegression["fit"]>;
            expect(m.rank).toBe(e.rank);
            const s1 = e.singularValues![0]!;
            expectClose(m.singularValues, e.singularValues, () => Math.max(1e-10, tolF) * s1, "singularValues");
          });
        }
        it("predict(test) and predict(train)", () => {
          const m = fit();
          const pT = m.predict(tc.XTest);
          expectPlainArray(pT, 1, "predict");
          expectClose(pT, e.predictTest, predictTol(tc.XTest, e.coef, e.intercept, tc.diag.xMean, tolF), "predict(test)");
          expectClose(m.predict(tc.X), e.predictTrain, predictTol(tc.X, e.coef, e.intercept, tc.diag.xMean, tolF), "predict(train)");
        });
        it("score (R^2) on train and test", () => {
          const m = fit();
          expectClose(m.score(tc.X, tc.y), e.scoreTrain, (_k, v) => 100 * tolF * Math.max(1, Math.abs(v)), "score(train)");
          expectClose(m.score(tc.XTest, tc.yTest), e.scoreTest, (_k, v) => 100 * tolF * Math.max(1, Math.abs(v)), "score(test)");
        });
        it("no spurious warnings on a well-conditioned problem", () => {
          expect(fit().warnings).toEqual([]);
        });
        it("all input forms give identical results; inputs are not mutated; fit is repeatable", () => {
          const outs: { coef: readonly number[]; intercept: number; p: number[] }[] = [];
          for (const form of MATRIX_FORMS) {
            for (const vf of VECTOR_FORMS) {
              const X = asMatrix(tc.X, form);
              const y = asVector(tc.y, vf);
              const XT = asMatrix(tc.XTest, form);
              const sX = snapshot(X), sy = snapshot(y), sXT = snapshot(XT);
              const est = make();
              const m = est.fit(X, y);
              const p = m.predict(XT);
              expectUnchanged(sX, X, `${form} X`);
              expectUnchanged(sy, y, `${vf} y`);
              expectUnchanged(sXT, XT, `${form} XTest`);
              outs.push({ coef: m.coef, intercept: m.intercept, p });
              // the unfitted estimator is not changed by fit, so a second fit gives the same model
              const m2 = est.fit(X, y);
              expectIdentical(m2.coef, m.coef, "refit coef");
            }
          }
          for (const o of outs.slice(1)) {
            expectIdentical(o.coef, outs[0]!.coef, "coef across input forms");
            expectIdentical(o.intercept, outs[0]!.intercept, "intercept across input forms");
            expectIdentical(o.p, outs[0]!.p, "predict across input forms");
          }
        });
      });
    }
  });
}

suite("LinearRegression", fx.linearRegression);
suite("Ridge", fx.ridge);

// Estimator classes wired to the real numerical core. Expected values: scikit-learn 1.6.1.
// Tolerances here are sanity bounds only; the inspection suite owns the acceptance criteria.
import { describe, expect, it } from "vitest";
import { LinearRegression, LogisticRegression, Ridge } from "../../src/index.js";

const X = [[1, 2], [2, 1], [3, 5], [4, 3], [5, 8], [6, 5]];
const y = [3.1, 2.9, 7.2, 6.8, 12.1, 10.9];

function close(a: readonly number[], b: readonly number[], rtol: number): void {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(rtol * Math.max(1, Math.abs(b[i]!))));
}

describe("linear models end to end", () => {
  it("LinearRegression", () => {
    const m = new LinearRegression().fit(X, y);
    close(m.coef, [1.0981549815498155, 0.8166051660516606], 1e-10);
    close([m.intercept], [0.05670356703567059], 1e-10);
    expect(m.rank).toBe(2);
    close(m.singularValues, [6.57505966347654, 2.5037153236188376], 1e-10);
  });
  it("Ridge", () => {
    const m = new Ridge({ alpha: 0.7 }).fit(X, y);
    close(m.coef, [1.0477885934539757, 0.8253086823022143], 1e-10);
    close([m.intercept], [0.19817186036889467], 1e-10);
  });
  it("LogisticRegression binary with string labels", () => {
    const yl = ["a", "a", "b", "a", "b", "b"] as const;
    const m = new LogisticRegression().fit(X, [...yl]);
    expect(m.classes).toEqual(["a", "b"]);
    expect(m.coef.length).toBe(1);
    expect(m.predict(X)).toEqual(["a", "a", "b", "a", "b", "b"]);
    const p = m.predictProba(X);
    close(p.map((r) => r[1]!), [0.06786564939464812, 0.034070289282880306, 0.7267171529831558, 0.31947813125920727, 0.9898089995852979, 0.8620382391964212], 1e-4);
  });
  it("LogisticRegression multinomial", () => {
    const m = new LogisticRegression({ C: 10 }).fit(X, [0, 1, 2, 0, 1, 2]);
    expect(m.coef.length).toBe(3);
    expect(m.predict(X)).toEqual([0, 0, 1, 0, 2, 2]);
    close(m.predictProba(X.slice(0, 1))[0]!, [0.5779552983512088, 0.32526909272456334, 0.09677560892422779], 1e-4);
  });
});

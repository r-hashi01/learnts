// Error-message fixes of 0.1.3: 1-D X shows how to pass one sample, and a non-number is described with its type.
import { describe, expect, it } from "vitest";
import {
  LinearRegression, LogisticRegression, MinMaxScaler, Ridge, StandardScaler, ValidationError, accuracyScore, r2Score,
  trainTestSplitIndices, type FitWarning,
} from "../../src/index.js";
import { describeValue } from "../../src/core/errors.js";

function messageOf(f: () => unknown): string {
  try { f(); } catch (e) { expect(e).toBeInstanceOf(ValidationError); return (e as Error).message; }
  throw new Error("expected a ValidationError");
}

describe("1-D X (criterion U2)", () => {
  const fitted = new LinearRegression().fit([[1, 2], [2, 1], [3, 5]], [1, 2, 3]);
  it("predict with one row passed as a 1-D array shows both fixes", () => {
    const m = messageOf(() => fitted.predict([1, 2] as never));
    expect(m).toContain("got a 1-D array of length 2");
    expect(m).toContain("[[x0, x1, ...]]"); // one sample, several features: the fix for this call
    expect(m).toContain("[[x0], [x1], ...]"); // several samples, one feature
    // Following the first hint works:
    expect(fitted.predict([[1, 2]])).toHaveLength(1);
  });
  it("fit and transform give the same guidance", () => {
    expect(messageOf(() => new StandardScaler().fit([1, 2, 3] as never))).toContain("[[x0, x1, ...]]");
    const s = new MinMaxScaler().fit([[0, 0], [1, 1]]);
    expect(messageOf(() => s.transform([0.5, 0.5] as never))).toContain("[[x0, x1, ...]]");
  });
});

describe("values of the wrong type are described with their type", () => {
  it("describeValue", () => {
    expect(describeValue("1")).toBe('"1" (a string)');
    expect(describeValue(1)).toBe("1");
    expect(describeValue(Number.NaN)).toBe("NaN");
    expect(describeValue(true)).toBe("true (a boolean)");
    expect(describeValue(1n)).toBe("1n (a bigint)");
    expect(describeValue(null)).toBe("null");
    expect(describeValue(undefined)).toBe("undefined");
    expect(describeValue([1])).toBe("an array");
    expect(describeValue({})).toBe("an object");
    expect(describeValue(() => 1)).toBe("a function");
    expect(describeValue(Symbol("s"))).toBe("a symbol");
  });
  it("in matrices, vectors and labels", () => {
    expect(messageOf(() => new LinearRegression().fit([[1], ["1"]] as never, [1, 2]))).toBe('X[1][0] is not a number; got "1" (a string).');
    expect(messageOf(() => r2Score([1, "2"] as never, [1, 2]))).toBe('yTrue[1] is not a number; got "2" (a string).');
    expect(messageOf(() => r2Score([1, [2]] as never, [1, 2]))).toContain("got a nested array");
    expect(messageOf(() => accuracyScore([1, true] as never, [1, 1]))).toBe("yTrue[1] must be a string or number label; got true (a boolean).");
  });
  it("in hyperparameters and options", () => {
    expect(messageOf(() => new Ridge({ alpha: "1" } as never))).toBe('alpha must be a finite number >= 0; got "1" (a string).');
    expect(messageOf(() => new LogisticRegression({ C: "1" } as never))).toBe('C must be a number > 0; got "1" (a string).');
    expect(messageOf(() => new LogisticRegression({ maxIter: "5" } as never))).toContain('got "5" (a string)');
    expect(messageOf(() => new LinearRegression({ fitIntercept: "false" } as never))).toBe('fitIntercept must be a boolean; got "false" (a string).');
    expect(messageOf(() => new StandardScaler({ withMean: 0 } as never))).toBe("withMean must be a boolean; got 0.");
    expect(messageOf(() => trainTestSplitIndices(10, { randomState: "42" } as never))).toContain('got "42" (a string)');
    expect(messageOf(() => trainTestSplitIndices(10, { testSize: "0.2" } as never))).toContain('got "0.2" (a string)');
  });
});

describe("FitWarning codes", () => {
  it('"separation" is one of the documented codes', () => {
    const codes: ReadonlyArray<FitWarning["code"]> = ["convergence", "rank-deficient", "ill-conditioned", "constant-feature", "separation"];
    expect(codes).toContain("separation");
  });
});

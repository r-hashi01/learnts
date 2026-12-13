// README says fitted models are immutable; 0.1.3 makes that hold at run time for the scalers' arrays and
// for unfitted estimators too (ux.md U4). ESM is strict mode, so writes throw a TypeError.
import { describe, expect, it } from "vitest";
import { LinearRegression, LogisticRegression, MinMaxScaler, Ridge, StandardScaler } from "../../src/index.js";

const X = [[1, 2], [3, 5], [4, 9], [Number.NaN, 1]];

function expectFrozenArray(a: unknown, name: string): void {
  expect(Array.isArray(a), name).toBe(true);
  expect(Object.isFrozen(a), name).toBe(true);
  expect(() => { (a as number[])[0] = 100; }, name).toThrow(TypeError);
  expect(() => { (a as number[]).push(1); }, name).toThrow(TypeError);
}

describe("fitted scalers: every per-feature array is frozen", () => {
  it("FittedStandardScaler", () => {
    const s = new StandardScaler().fit(X);
    expect(Object.isFrozen(s)).toBe(true);
    for (const k of ["mean", "variance", "scale", "nSamplesSeen"] as const) expectFrozenArray(s[k], k); // nSamplesSeen is per-feature here (NaN)
    const before = s.transform([[2, 2]]);
    try { (s.scale as number[])[0] = 100; } catch { /* expected */ }
    expect(s.transform([[2, 2]])).toEqual(before);
    const m = new StandardScaler({ withStd: false }).fit([[1], [2]]);
    expectFrozenArray(m.mean, "mean (withStd false)");
  });
  it("FittedMinMaxScaler", () => {
    const s = new MinMaxScaler({ featureRange: [-1, 1] }).fit(X);
    expect(Object.isFrozen(s)).toBe(true);
    for (const k of ["featureRange", "dataMin", "dataMax", "dataRange", "scale", "min"] as const) expectFrozenArray(s[k], k);
  });
});

describe("unfitted estimators are frozen", () => {
  const cases: ReadonlyArray<[string, object, string, unknown]> = [
    ["StandardScaler", new StandardScaler(), "withMean", false],
    ["MinMaxScaler", new MinMaxScaler(), "clip", true],
    ["LinearRegression", new LinearRegression(), "fitIntercept", false],
    ["Ridge", new Ridge({ alpha: 1 }), "alpha", 5],
    ["LogisticRegression", new LogisticRegression(), "C", 5],
  ];
  for (const [name, m, key, v] of cases) {
    it(name, () => {
      expect(Object.isFrozen(m)).toBe(true);
      expect(() => { (m as Record<string, unknown>)[key] = v; }).toThrow(TypeError);
      expect(() => { (m as Record<string, unknown>).extra = 1; }).toThrow(TypeError);
    });
  }
  it("fitting still works and leaves the unfitted model unchanged", () => {
    const r = new Ridge({ alpha: 2 });
    const f = r.fit([[0], [1], [2]], [0, 1, 2]);
    expect(f.alpha).toBe(2);
    expect(r.alpha).toBe(2);
    expect(new MinMaxScaler().fitTransform([[0], [2]]).transformed).toEqual([[0], [1]]);
  });
});

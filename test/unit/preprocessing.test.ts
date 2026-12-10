// Expected values were produced with scikit-learn 1.6.1 / numpy 2.0.2.
import { describe, expect, it } from "vitest";
import { MinMaxScaler, StandardScaler, ValidationError } from "../../src/index.js";

const X = [[1, 2, 5], [3, NaN, 5], [4, 8, 5], [NaN, 10, 5]];

describe("StandardScaler", () => {
  it("ignores NaN in fit, keeps it in transform, constant column gets scale 1", () => {
    const s = new StandardScaler().fit(X);
    expect(s.mean).toEqual([2.6666666666666665, 6.666666666666667, 5.0]);
    expect(s.variance).toEqual([1.5555555555555554, 11.555555555555557, 0.0]);
    expect(s.scale).toEqual([1.247219128924647, 3.39934634239519, 1.0]);
    expect(s.nSamplesSeen).toEqual([3, 3, 4]);
    expect(s.transform(X)).toEqual([
      [-1.3363062095621219, -1.3728129459672882, 0.0],
      [0.2672612419124245, NaN, 0.0],
      [1.0690449676496978, 0.392232270276368, 0.0],
      [NaN, 0.98058067569092, 0.0],
    ]);
  });
  it("scalar nSamplesSeen without NaN, transform / inverseTransform on new data", () => {
    const s = new StandardScaler().fit([[1, 0], [2, 0], [4, 0]]);
    expect(s.nSamplesSeen).toBe(3);
    expect(s.transform([[1, 7]])).toEqual([[-1.0690449676496978, 7.0]]);
    expect(s.inverseTransform([[0.5, 1]])).toEqual([[2.956942897795657, 1.0]]);
  });
  it("near-constant feature (variance at rounding level) gets scale 1", () => {
    const s = new StandardScaler().fit([[1e8 + 1e-8], [1e8], [1e8 + 1e-8]]);
    expect(s.variance![0]).toBe(4.934324553889585e-17);
    expect(s.scale).toEqual([1]);
  });
  it("withMean / withStd switches", () => {
    const a = new StandardScaler({ withMean: false }).fit([[1], [3]]);
    expect(a.mean).toEqual([2]);
    expect(a.transform([[2]])).toEqual([[2]]);
    const b = new StandardScaler({ withStd: false }).fit([[1], [3]]);
    expect(b.variance).toBeNull();
    expect(b.scale).toBeNull();
    expect(b.transform([[2]])).toEqual([[0]]);
    const c = new StandardScaler({ withMean: false, withStd: false }).fit([[1], [3]]);
    expect(c.mean).toBeNull();
    expect(c.transform([[2]])).toEqual([[2]]);
  });
  it("validates input and feature count, does not alias input", () => {
    const s = new StandardScaler().fit([[1, 2], [3, 4]]);
    expect(() => s.transform([[1, 2, 3]])).toThrow(/expecting 2 features/);
    expect(() => s.inverseTransform([[1]])).toThrow(ValidationError);
    expect(() => new StandardScaler().fit([[Infinity]])).toThrow(ValidationError);
    expect(() => new StandardScaler().fit([])).toThrow(ValidationError);
    const input = [[1, 2], [3, 4]];
    const { transformed } = new StandardScaler().fitTransform(input);
    expect(input).toEqual([[1, 2], [3, 4]]);
    expect(transformed).toEqual([[-1, -1], [1, 1]]);
  });
  it("accepts DenseMatrix and typed rows", () => {
    const s = new StandardScaler().fit({ rows: 2, cols: 1, data: Float64Array.of(1, 3) });
    expect(s.transform([Float64Array.of(3)])).toEqual([[1]]);
  });
});

describe("MinMaxScaler", () => {
  it("featureRange, clip, NaN and constant column (sklearn values)", () => {
    const m = new MinMaxScaler({ featureRange: [-1, 1], clip: true }).fit([[1, 5], [3, 5], [NaN, 5], [2, 5]]);
    expect(m.dataMin).toEqual([1, 5]);
    expect(m.dataMax).toEqual([3, 5]);
    expect(m.dataRange).toEqual([2, 0]);
    expect(m.scale).toEqual([1, 2]);
    expect(m.min).toEqual([-2, -11]);
    expect(m.nSamplesSeen).toBe(4);
    expect(m.transform([[0, 5], [2, 6], [5, NaN]])).toEqual([[-1, -1], [0, 1], [1, NaN]]);
    expect(m.inverseTransform([[-1, -1], [3, 0]])).toEqual([[1, 5], [5, 5.5]]);
  });
  it("default range [0, 1] without clip extrapolates", () => {
    const m = new MinMaxScaler().fit([[0], [10]]);
    expect(m.transform([[5], [20]])).toEqual([[0.5], [2]]);
  });
  it("all-NaN column gives NaN statistics", () => {
    const m = new MinMaxScaler().fit([[1, NaN], [2, NaN]]);
    expect(m.dataMin[1]).toBeNaN();
    expect(m.transform([[1, 3]])[0]![1]).toBeNaN();
  });
  it("rejects a bad featureRange and feature-count mismatch", () => {
    expect(() => new MinMaxScaler({ featureRange: [1, 1] })).toThrow(/smaller than maximum/);
    expect(() => new MinMaxScaler({ featureRange: [0, Infinity] })).toThrow(ValidationError);
    const m = new MinMaxScaler().fit([[0, 1], [1, 2]]);
    expect(() => m.transform([[1]])).toThrow(/expecting 2 features/);
  });
});

// Values near the overflow threshold. sklearn returns scale = 1 (StandardScaler) or scale = 0 (MinMaxScaler)
// and a wrong column here; learnts returns the defined values. Expected values are exact (rational
// arithmetic), compared with a relative tolerance of a few ulp.
const closeTo = (a: readonly number[], e: readonly number[], rtol = 1e-14) => {
  expect(a.length).toBe(e.length);
  a.forEach((v, k) => expect(Math.abs(v - e[k]!)).toBeLessThanOrEqual(rtol * Math.max(1, Math.abs(e[k]!))));
};

describe("scalers on values whose squares or range overflow", () => {
  it("StandardScaler: squares overflow, variance is Infinity, scale and transform are finite and correct", () => {
    const H = [[-1e170, 1], [1e170, 2], [0, 3], [5e169, 4]];
    const s = new StandardScaler().fit(H);
    expect(s.mean).toEqual([1.25e169, 2.5]);
    expect(s.variance).toEqual([Infinity, 1.25]);
    closeTo(s.scale!, [7.39509972887452e169, 1.118033988749895]);
    closeTo(s.transform(H).map((r) => r[0]!), [-1.52127765851133, 1.1832159566199232, -0.1690308509457033, 0.50709255283711]);
    // the ordinary column is untouched (numpy summation order, bit for bit)
    expect(s.transform(H).map((r) => r[1]!)).toEqual([-1.3416407864998738, -0.4472135954999579, 0.4472135954999579, 1.3416407864998738]);
  });

  it("StandardScaler: the column sum itself overflows; NaN still ignored; withStd false", () => {
    const H = [[1e308, 1e200], [1e308, NaN], [-1e308, -3e200], [1.5e308, 2e200]];
    const s = new StandardScaler().fit(H);
    closeTo(s.mean!, [6.25e307, 0]);
    expect(s.variance).toEqual([Infinity, Infinity]);
    closeTo(s.scale!, [9.601432184835761e307, 2.1602468994692866e200]);
    const T = s.transform(H);
    closeTo(T.map((r) => r[0]!), [0.39056673294247163, 0.39056673294247163, -1.6924558427507104, 0.9113223768657671]);
    expect(Number.isNaN(T[1]![1]!)).toBe(true);
    closeTo([T[0]![1]!, T[2]![1]!, T[3]![1]!], [0.4629100498862757, -1.3887301496588271, 0.9258200997725514]);
    const back = s.inverseTransform(T);
    closeTo([back[0]![0]! / 1e308, back[2]![0]! / 1e308, back[3]![0]! / 1e308], [1, -1, 1.5]);
    closeTo(new StandardScaler({ withStd: false }).fit(H).mean!, [6.25e307, 0]);
  });

  it("StandardScaler: transform does not overflow on x - mean", () => {
    const s = new StandardScaler().fit([[-1.7e308], [1.7e308]]);
    expect(s.mean).toEqual([0]);
    expect(s.scale).toEqual([1.7e308]);
    const t = new StandardScaler().fit([[1.7e308], [1.6e308]]);
    expect(t.transform([[-1.7e308]])[0]![0]!).toBeCloseTo(-67, 10); // (-1.7e308 - 1.65e308) / 5e306
  });

  it("MinMaxScaler: range overflows, dataRange is Infinity, transform and inverse are correct", () => {
    const H = [[-1e308, 1], [1e308, 2], [0, 3], [5e307, 5]];
    const m = new MinMaxScaler().fit(H);
    expect(m.dataMin).toEqual([-1e308, 1]);
    expect(m.dataMax).toEqual([1e308, 5]);
    expect(m.dataRange).toEqual([Infinity, 4]);
    expect(m.scale[0]!).toBeGreaterThan(0); // 1 / 2e308 (subnormal), not 0 as in sklearn
    expect(m.min).toEqual([0.5, -0.25]);
    expect(m.transform(H)).toEqual([[0, 0], [1, 0.25], [0.5, 0.5], [0.75, 1]]);
    expect(m.inverseTransform([[0, 0], [1, 0.25], [0.5, 0.5], [0.75, 1]])).toEqual(H);
    const r = new MinMaxScaler({ featureRange: [-1e-10, 1e-10], clip: true }).fit(H);
    closeTo(r.transform([[-1e308, 1], [1e308, 5], [1.2e308, 3]]).map((x) => x[0]! * 1e10), [-1, 1, 1]);
  });
});

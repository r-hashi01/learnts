// Expected splits were produced with scikit-learn 1.6.1 / numpy 2.0.2 train_test_split(np.arange(n), ...).
import { describe, expect, it } from "vitest";
import { trainTestSplit, trainTestSplitIndices, ValidationError } from "../../src/index.js";
import { RandomState } from "../../src/model-selection/_mt19937.js";

describe("numpy RandomState port", () => {
  it("reproduces MT19937 init_genrand output", () => {
    const r = new RandomState(5489);
    expect([r.nextUint32(), r.nextUint32()]).toEqual([3499211612, 581869302]);
  });
});

describe("trainTestSplitIndices matches sklearn for integer seeds", () => {
  const cases: Array<[number, Parameters<typeof trainTestSplitIndices>[1], number[], number[]]> = [
    [10, { randomState: 42 }, [0, 7, 2, 9, 4, 3, 6], [8, 1, 5]],
    [7, { testSize: 2, randomState: 0 }, [1, 3, 0, 5, 4], [6, 2]],
    [10, { trainSize: 0.33, randomState: 3 }, [0, 3, 8], [5, 4, 1, 2, 9, 6, 7]],
    [10, { trainSize: 4, testSize: 3, randomState: 3 }, [2, 9, 6, 7], [5, 4, 1]],
    [10, { testSize: 0.3, shuffle: false }, [0, 1, 2, 3, 4, 5, 6], [7, 8, 9]],
    [8, { randomState: 2 ** 32 - 1 }, [6, 0, 5, 4, 2, 3], [1, 7]],
    [12, { randomState: 1, testSize: 0.5, stratify: ["a", "b", "a", "a", "b", "c", "c", "a", "b", "c", "a", "a"] },
      [2, 11, 6, 1, 8, 3], [4, 5, 9, 0, 7, 10]],
  ];
  it.each(cases)("n=%i %j", (n, opts, train, test) => {
    expect(trainTestSplitIndices(n, opts)).toEqual({ train, test });
  });
});

describe("trainTestSplit", () => {
  it("splits X and y with the same indices and keeps label types", () => {
    const X = Array.from({ length: 10 }, (_, i) => [i, i * 10]);
    const y = Array.from({ length: 10 }, (_, i) => `s${i}`);
    const s = trainTestSplit(X, y, { randomState: 42 });
    expect(s.XTest).toEqual([[8, 80], [1, 10], [5, 50]]);
    expect(s.yTest).toEqual(["s8", "s1", "s5"]);
    expect(s.yTrain).toEqual(["s0", "s7", "s2", "s9", "s4", "s3", "s6"]);
    expect(s.XTrain[0]).toEqual([0, 0]);
  });
  it("is reproducible for a seed and covers every row exactly once", () => {
    const a = trainTestSplitIndices(50, { randomState: 7 });
    expect(trainTestSplitIndices(50, { randomState: 7 })).toEqual(a);
    expect([...a.train, ...a.test].sort((p, q) => p - q)).toEqual(Array.from({ length: 50 }, (_, i) => i));
    const u = trainTestSplitIndices(50);
    expect(u.train.length).toBe(37);
    expect(u.test.length).toBe(13);
  });
  it("stratify keeps class proportions; ties are broken as sklearn does", () => {
    const strat = Array.from({ length: 40 }, (_, i) => (i < 30 ? 0 : 1));
    const { train, test } = trainTestSplitIndices(40, { randomState: 0, testSize: 0.25, stratify: strat });
    // 7.5 / 2.5 expected members of class 1: sklearn's _approximate_mode gives 8 / 2 for this seed.
    expect(test).toEqual([15, 32, 30, 9, 3, 0, 26, 21, 19, 7]);
    expect(train.filter((i) => strat[i] === 1).length).toBe(8);
  });
  it("validates sizes, seeds and stratify like sklearn", () => {
    expect(() => trainTestSplitIndices(10, { testSize: 0 })).toThrow(ValidationError);
    expect(() => trainTestSplitIndices(10, { testSize: 10 })).toThrow(ValidationError);
    expect(() => trainTestSplitIndices(10, { testSize: 2.5 })).toThrow(ValidationError);
    expect(() => trainTestSplitIndices(10, { testSize: 0.6, trainSize: 0.6 })).toThrow(/sum of testSize and trainSize/);
    expect(() => trainTestSplitIndices(10, { testSize: 6, trainSize: 5 })).toThrow(ValidationError);
    expect(() => trainTestSplitIndices(1)).toThrow(/train set will be empty/);
    expect(() => trainTestSplitIndices(10, { randomState: -1 })).toThrow(/randomState/);
    expect(() => trainTestSplitIndices(10, { randomState: 1.5 })).toThrow(/randomState/);
    expect(() => trainTestSplitIndices(4, { stratify: [0, 0, 0, 1] })).toThrow(/only 1 member/);
    expect(() => trainTestSplitIndices(4, { stratify: [0, 0, 1, 1], shuffle: false })).toThrow(/shuffle=false/);
    expect(() => trainTestSplitIndices(4, { stratify: [0, 0, 1] })).toThrow(ValidationError);
    expect(() => trainTestSplitIndices(6, { stratify: [0, 0, 1, 1, 2, 2], testSize: 2 })).toThrow(/number of classes/);
    expect(() => trainTestSplit([[1], [2]], [1])).toThrow(ValidationError);
  });
});

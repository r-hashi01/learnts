// Conformance: trainTestSplit / trainTestSplitIndices (reference/fixtures/split.json).
// Sizes, shuffle=false and stratified counts follow sklearn 1.6.1 exactly. Whether shuffled indices must equal sklearn's
// (numpy RandomState) is a decision of the project owner; reference/decisions.json records it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { trainTestSplit, trainTestSplitIndices, type TrainTestSplitOptions } from "../../src/index.js";
import { REPO_ROOT, loadFixture, type SplitFixture, type SplitOptionsFixture } from "./_support/fixtures.js";

const fx = loadFixture<SplitFixture>("split.json");
const decisions = JSON.parse(readFileSync(`${REPO_ROOT}reference/decisions.json`, "utf8")) as {
  trainTestSplitReproducesSklearnIndices: boolean | null;
};
const exactIndices = decisions.trainTestSplitReproducesSklearnIndices;

const opts = (o: SplitOptionsFixture) => o as TrainTestSplitOptions;

function expectPartition(n: number, train: number[], test: number[], nTrain: number, nTest: number) {
  expect(train.length).toBe(nTrain);
  expect(test.length).toBe(nTest);
  const all = [...train, ...test];
  expect(new Set(all).size).toBe(all.length); // disjoint, no repeats
  for (const i of all) expect(Number.isInteger(i) && i >= 0 && i < n).toBe(true);
}

describe("trainTestSplit conformance", () => {
  it("the split-index decision is recorded (reference/decisions.json)", () => {
    expect(exactIndices === true || exactIndices === false).toBe(true);
  });

  for (const tc of fx.sizes) {
    const label = `n=${tc.n} ${JSON.stringify(tc.options)}`;
    it(`sizes and partition: ${label}`, () => {
      const s = trainTestSplitIndices(tc.n, opts(tc.options));
      expectPartition(tc.n, s.train, s.test, tc.nTrain, tc.nTest);
      // reproducible for the same seed
      expect(trainTestSplitIndices(tc.n, opts(tc.options))).toEqual(s);
    });
    it.skipIf(exactIndices !== true)(`same indices as sklearn: ${label}`, () => {
      const s = trainTestSplitIndices(tc.n, opts(tc.options));
      expect(s.train).toEqual(tc.sklearnTrain);
      expect(s.test).toEqual(tc.sklearnTest);
    });
  }

  it("different seeds give different shuffles (n=100)", () => {
    const a = trainTestSplitIndices(100, { randomState: 0 });
    const b = trainTestSplitIndices(100, { randomState: 1 });
    expect(a.test).not.toEqual(b.test);
  });

  for (const tc of fx.noShuffle) {
    it(`shuffle=false is deterministic and equals sklearn: n=${tc.n} ${JSON.stringify(tc.options)}`, () => {
      const s = trainTestSplitIndices(tc.n, opts(tc.options));
      expect(s.train).toEqual(tc.train);
      expect(s.test).toEqual(tc.test);
    });
  }

  for (const tc of fx.stratified) {
    const label = `n=${tc.n} ${JSON.stringify(tc.options)}`;
    it(`stratified: per-class counts within floor/ceil of the exact proportion: ${label}`, () => {
      const s = trainTestSplitIndices(tc.n, { ...opts(tc.options), stratify: tc.labels });
      expectPartition(tc.n, s.train, s.test, tc.nTrain, tc.nTest);
      tc.classes.forEach((c, k) => {
        const inTest = s.test.filter((i) => tc.labels[i] === c).length;
        const inTrain = s.train.filter((i) => tc.labels[i] === c).length;
        const exactTest = (tc.nTest * tc.classCounts[k]!) / tc.n;
        const exactTrain = (tc.nTrain * tc.classCounts[k]!) / tc.n;
        expect(inTest >= Math.floor(exactTest) && inTest <= Math.ceil(exactTest)).toBe(true);
        expect(inTrain >= Math.floor(exactTrain) && inTrain <= Math.ceil(exactTrain)).toBe(true);
      });
    });
    it.skipIf(exactIndices !== true)(`stratified: same indices as sklearn: ${label}`, () => {
      const s = trainTestSplitIndices(tc.n, { ...opts(tc.options), stratify: tc.labels });
      expect(s.train).toEqual(tc.sklearnTrain);
      expect(s.test).toEqual(tc.sklearnTest);
    });
  }

  it("trainTestSplit(X, y) selects rows by trainTestSplitIndices; label types preserved; inputs not mutated", () => {
    const X = Array.from({ length: 12 }, (_, i) => [i, 10 * i]);
    const y = Array.from({ length: 12 }, (_, i) => `c${i % 3}`);
    const Xc = JSON.stringify(X), yc = JSON.stringify(y);
    const o = { testSize: 0.25, randomState: 7 };
    const s = trainTestSplit(X, y, o);
    const idx = trainTestSplitIndices(12, o);
    expect(s.XTrain).toEqual(idx.train.map((i) => X[i]));
    expect(s.XTest).toEqual(idx.test.map((i) => X[i]));
    expect(s.yTrain).toEqual(idx.train.map((i) => y[i]));
    expect(s.yTest).toEqual(idx.test.map((i) => y[i]));
    expect(JSON.stringify(X)).toBe(Xc);
    expect(JSON.stringify(y)).toBe(yc);
    expect(s.XTrain[0]).not.toBe(X[idx.train[0]!]); // rows are copies, not aliases
    const f = trainTestSplit(X.map((r) => Float64Array.from(r)), Float64Array.from(y.map((_, i) => i)), o);
    expect(f.yTest).toEqual(idx.test);
  });
});

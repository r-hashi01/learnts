// External review (0.2.0): the overflow path of StandardScaler.fit computed 2^e with a loop that never ends for
// e = Infinity (a column whose max |x| is Infinity). fit rejects Infinity, so this is unreachable today;
// the test lets Infinity through the validation (as mutation M23 did) and checks that fit returns.
import { expect, it, vi } from "vitest";

vi.mock("../../src/core/matrix.js", async (importOriginal) => {
  const m = await importOriginal<typeof import("../../src/core/matrix.js")>();
  return {
    ...m,
    toDense: (X: number[][], name?: string, opts?: { allowNaN?: boolean }) => {
      const D = m.toDense(X.map((r) => r.map((v) => (v === Infinity ? 0 : v))), name, opts);
      X.forEach((r, i) => r.forEach((v, j) => { if (v === Infinity) D.data[i * D.cols + j] = Infinity; }));
      return D;
    },
  };
});

const { StandardScaler } = await import("../../src/index.js");

it("fit with an infinite value terminates (no hang)", () => {
  const s = new StandardScaler().fit([[Infinity, 1e300], [1, -1e300], [2, 1e300]]);
  expect(s.mean).toHaveLength(2);
  expect(Number.isFinite(s.scale![1]!)).toBe(true); // the overflow path still works for the finite column
}, 5000);

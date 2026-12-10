// Input forms the public API must accept unchanged (case requirement: number[][] and Float64Array as-is).
import type { DenseMatrix, MatrixLike } from "../../../src/index.js";

export const MATRIX_FORMS = ["number[][]", "Float64Array[]", "DenseMatrix"] as const;
export type MatrixForm = (typeof MATRIX_FORMS)[number];

export function asMatrix(X: number[][], form: MatrixForm): MatrixLike {
  switch (form) {
    case "number[][]":
      return X.map((r) => r.slice());
    case "Float64Array[]":
      return X.map((r) => Float64Array.from(r));
    case "DenseMatrix": {
      const rows = X.length;
      const cols = rows > 0 ? X[0]!.length : 0;
      const data = new Float64Array(rows * cols);
      X.forEach((r, i) => r.forEach((v, j) => { data[i * cols + j] = v; }));
      const D: DenseMatrix = { rows, cols, data };
      return D;
    }
  }
}

export const VECTOR_FORMS = ["number[]", "Float64Array"] as const;
export type VectorForm = (typeof VECTOR_FORMS)[number];
export function asVector(y: number[], form: VectorForm): number[] | Float64Array {
  return form === "number[]" ? y.slice() : Float64Array.from(y);
}

/** Deep snapshot of a numeric input, to verify that the library does not mutate what it is given. */
export function snapshot(x: MatrixLike | ArrayLike<number> | ReadonlyArray<string | number>): unknown {
  if (Array.isArray(x)) return x.map((r: unknown) => (typeof r === "object" && r !== null ? Array.from(r as ArrayLike<number>) : r));
  if (ArrayBuffer.isView(x)) return Array.from(x as Float64Array);
  const d = x as DenseMatrix;
  return { rows: d.rows, cols: d.cols, data: Array.from(d.data) };
}

export function expectUnchanged(before: unknown, x: MatrixLike | ArrayLike<number> | ReadonlyArray<string | number>, label: string): void {
  const after = snapshot(x);
  if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error(`${label}: the input was mutated by the library`);
}

/** Outputs must be plain JS arrays (DESIGN.md: outputs are number[] / number[][]). */
export function expectPlainArray(v: unknown, depth: 1 | 2, label: string): void {
  if (!Array.isArray(v)) throw new Error(`${label}: expected a plain Array, got ${Object.prototype.toString.call(v)}`);
  if (depth === 2) v.forEach((r, i) => { if (!Array.isArray(r)) throw new Error(`${label}[${i}]: expected a plain Array row`); });
}

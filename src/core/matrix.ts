import { ValidationError, describeValue } from "./errors.js";
import type { DenseMatrix, Label, MatrixLike, VectorLike } from "./types.js";

export interface MatrixCheckOptions {
  /** Allow NaN entries (treated as missing by the caller). Infinity is always rejected. Default false. */
  readonly allowNaN?: boolean;
  /** Minimum number of rows. Default 1. */
  readonly minRows?: number;
}

function isDense(X: MatrixLike): X is DenseMatrix {
  return !Array.isArray(X) && typeof (X as DenseMatrix).rows === "number" && (X as DenseMatrix).data instanceof Float64Array;
}

function checkValue(v: number, allowNaN: boolean, name: string, i: number, j?: number): void {
  if (Number.isFinite(v)) return;
  if (allowNaN && Number.isNaN(v)) return;
  const at = j === undefined ? `[${i}]` : `[${i}][${j}]`;
  throw new ValidationError(`${name}${at} is ${v}; inputs must be finite${allowNaN ? " (NaN allowed)" : ""}.`);
}

/** Validate a matrix input and copy it into a fresh row-major {@link DenseMatrix}. Never aliases the input. */
export function toDense(X: MatrixLike, name = "X", opts: MatrixCheckOptions = {}): DenseMatrix {
  const allowNaN = opts.allowNaN ?? false;
  const minRows = opts.minRows ?? 1;
  let rows: number;
  let cols: number;
  let data: Float64Array;
  if (isDense(X)) {
    rows = X.rows;
    cols = X.cols;
    if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 0 || cols < 0 || X.data.length !== rows * cols) {
      throw new ValidationError(`${name}: DenseMatrix has rows=${rows}, cols=${cols} but data.length=${X.data.length}.`);
    }
    data = Float64Array.from(X.data);
    for (let k = 0; k < data.length; k++) checkValue(data[k]!, allowNaN, name, Math.floor(k / cols), k % cols);
  } else {
    if (!Array.isArray(X)) throw new ValidationError(`${name} must be an array of rows or a DenseMatrix.`);
    rows = X.length;
    const first = X[0];
    cols = first === undefined ? 0 : first.length;
    if (first !== undefined && (typeof first !== "object" || first === null || typeof first.length !== "number")) {
      throw new ValidationError(
        `${name} must be 2-D (an array of rows); got a 1-D array of length ${rows}. ` +
          `For one sample with several features, wrap it as one row: [[x0, x1, ...]]. ` +
          `For several samples of a single feature, use one row per sample: [[x0], [x1], ...].`,
      );
    }
    data = new Float64Array(rows * cols);
    for (let i = 0; i < rows; i++) {
      const r = X[i]!;
      if (r.length !== cols) throw new ValidationError(`${name} is ragged: row 0 has ${cols} columns, row ${i} has ${r.length}.`);
      for (let j = 0; j < cols; j++) {
        const v = r[j]!;
        if (typeof v !== "number") throw new ValidationError(`${name}[${i}][${j}] is not a number; got ${describeValue(v)}.`);
        checkValue(v, allowNaN, name, i, j);
        data[i * cols + j] = v;
      }
    }
  }
  if (rows < minRows) throw new ValidationError(`${name} has ${rows} sample(s); at least ${minRows} required.`);
  if (cols < 1) throw new ValidationError(`${name} has 0 features; at least 1 required.`);
  return { rows, cols, data };
}

/** Validate a numeric vector and copy it into a fresh Float64Array. */
export function toVector(y: VectorLike, name = "y", opts: { readonly allowNaN?: boolean } = {}): Float64Array {
  if (y === null || typeof y !== "object" || typeof y.length !== "number") throw new ValidationError(`${name} must be an array or typed array.`);
  const out = new Float64Array(y.length);
  for (let i = 0; i < y.length; i++) {
    const v = y[i];
    if (typeof v !== "number") {
      throw new ValidationError(
        Array.isArray(v) ? `${name}[${i}] is not a number; got a nested array (${name} must be 1-D).` : `${name}[${i}] is not a number; got ${describeValue(v)}.`,
      );
    }
    checkValue(v, opts.allowNaN ?? false, name, i);
    out[i] = v;
  }
  return out;
}

/**
 * Validate a label vector and return it as a plain array.
 * All labels must be of one kind (all strings or all finite numbers).
 */
export function toLabels<L extends Label>(y: ReadonlyArray<L> | ArrayLike<number>, name = "y"): L[] {
  if (y === null || typeof y !== "object" || typeof y.length !== "number") throw new ValidationError(`${name} must be an array or typed array.`);
  const out: L[] = new Array(y.length);
  let kind: "string" | "number" | undefined;
  for (let i = 0; i < y.length; i++) {
    const v = (y as ArrayLike<unknown>)[i];
    const k = typeof v;
    if (k !== "string" && k !== "number") throw new ValidationError(`${name}[${i}] must be a string or number label; got ${describeValue(v)}.`);
    if (k === "number" && !Number.isFinite(v as number)) throw new ValidationError(`${name}[${i}] is ${String(v)}; labels must be finite.`);
    if (kind === undefined) kind = k;
    else if (kind !== k) throw new ValidationError(`${name} mixes string and number labels (index ${i}).`);
    out[i] = v as L;
  }
  return out;
}

/** Sorted unique labels, matching numpy's `np.unique` order (numeric ascending, or string code-unit order). */
export function uniqueLabels<L extends Label>(...ys: ReadonlyArray<ReadonlyArray<L>>): L[] {
  const s = new Set<L>();
  for (const y of ys) for (const v of y) s.add(v);
  const arr = [...s];
  if (arr.length > 0 && typeof arr[0] === "number") (arr as number[]).sort((a, b) => a - b);
  else (arr as string[]).sort(compareCodePoints);
  return arr;
}

/** Compare strings by Unicode code point (numpy's order), not by UTF-16 code unit (JS `<`). */
export function compareCodePoints(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const ca = a.codePointAt(i)!;
    const cb = b.codePointAt(i)!;
    if (ca !== cb) return ca < cb ? -1 : 1;
    if (ca > 0xffff) i++; // both strings share this surrogate pair
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

export function checkSameLength(a: { length: number }, b: { length: number }, an: string, bn: string): void {
  if (a.length !== b.length) throw new ValidationError(`${an} has ${a.length} samples but ${bn} has ${b.length}.`);
}

/** Convert a DenseMatrix to a plain `number[][]` (fresh copy). */
export function toRows(M: DenseMatrix): number[][] {
  const out: number[][] = new Array(M.rows);
  for (let i = 0; i < M.rows; i++) out[i] = Array.from(M.data.subarray(i * M.cols, (i + 1) * M.cols));
  return out;
}

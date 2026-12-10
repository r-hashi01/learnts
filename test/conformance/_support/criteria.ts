// Acceptance criteria of the inspection (reference/CRITERIA.md is the prose version; keep both in sync).
export const EPS = 2 ** -52;

export const CRITERIA = {
  /** StandardScaler, MinMaxScaler: elementwise, scaled by the conditioning of the formula (CRITERIA.md 2). */
  preprocessing: { c: 1e-12 },
  /** Metrics: relative 1e-12 (absolute for values in [0, 1]); unweighted counts exact. */
  metrics: { rtol: 1e-12 },
  /** LinearRegression / Ridge: normwise coefficient tolerance max(floor, factor * kappa * eps). */
  linear: { floor: 1e-9, kappaFactor: 1e3 },
  /** LogisticRegression, compared on outputs against the exact optimum of sklearn's objective (CRITERIA.md 4). */
  logistic: {
    defaultProba: 5e-3, defaultLabelGap: 1e-2,
    tightTol: 1e-10, tightMaxIter: 10_000, tightProba: 1e-6, tightDecision: 1e-5, tightLabelGap: 2e-6,
    atOptimumProba: 1e-9, consistency: 1e-12,
  },
} as const;

export function linearCoefTol(kappa: number): number {
  return Math.max(CRITERIA.linear.floor, CRITERIA.linear.kappaFactor * kappa * EPS);
}

/** 2-norm without overflow or underflow. */
export function safeNorm(v: ArrayLike<number>): number {
  let m = 0;
  for (let i = 0; i < v.length; i++) m = Math.max(m, Math.abs(v[i]!));
  if (m === 0 || !Number.isFinite(m)) return m;
  let s = 0;
  for (let i = 0; i < v.length; i++) {
    const t = v[i]! / m;
    s += t * t;
  }
  return Math.sqrt(s) * m;
}

export function flat(a: ArrayLike<number> | ReadonlyArray<ArrayLike<number>>): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) {
    const v = (a as ArrayLike<unknown>)[i];
    if (typeof v === "number") out.push(v);
    else for (const x of Array.from(v as ArrayLike<number>)) out.push(x);
  }
  return out;
}

export function shapeOf(a: unknown): number[] {
  if (Array.isArray(a) || ArrayBuffer.isView(a)) {
    const arr = a as ArrayLike<unknown>;
    if (arr.length > 0 && (Array.isArray(arr[0]) || ArrayBuffer.isView(arr[0]))) return [arr.length, ...shapeOf(arr[0])];
    return [arr.length];
  }
  return [];
}

/** Same value, with NaN equal to NaN and +0 equal to -0. */
export function sameNumber(a: number, b: number): boolean {
  return a === b || (Number.isNaN(a) && Number.isNaN(b));
}

/**
 * Elementwise |actual - expected| <= tol(k, expected). Non-finite expected values must match exactly.
 * Throws one Error describing the worst violation (and how many elements failed).
 */
export function expectClose(
  actual: unknown, expected: unknown, tol: (k: number, e: number) => number, label: string,
): void {
  const sa = shapeOf(actual);
  const se = shapeOf(expected);
  if (sa.join("x") !== se.join("x")) throw new Error(`${label}: shape ${sa.join("x") || "scalar"} != expected ${se.join("x") || "scalar"}`);
  const a = typeof actual === "number" ? [actual] : flat(actual as number[][]);
  const e = typeof expected === "number" ? [expected] : flat(expected as number[][]);
  let bad = 0;
  let worst: { k: number; a: number; e: number; d: number; t: number; r: number } | undefined;
  for (let k = 0; k < e.length; k++) {
    const ak = a[k]!;
    const ek = e[k]!;
    if (!Number.isFinite(ek)) {
      if (!sameNumber(ak, ek)) {
        bad++;
        worst ??= { k, a: ak, e: ek, d: Number.NaN, t: 0, r: Number.POSITIVE_INFINITY };
      }
      continue;
    }
    const t = tol(k, ek);
    const d = Math.abs(ak - ek);
    if (!(d <= t)) {
      bad++;
      const r = Number.isNaN(d) ? Number.POSITIVE_INFINITY : d / Math.max(t, Number.MIN_VALUE);
      if (worst === undefined || r > worst.r) worst = { k, a: ak, e: ek, d, t, r };
    }
  }
  if (bad > 0 && worst) {
    const idx = sa.length === 2 ? `[${Math.floor(worst.k / sa[1]!)}][${worst.k % sa[1]!}]` : `[${worst.k}]`;
    throw new Error(`${label}: ${bad}/${e.length} element(s) out of tolerance; worst at ${idx}: actual=${worst.a} expected=${worst.e} |diff|=${worst.d} tol=${worst.t}`);
  }
}

/** Bitwise-identical numbers (used to check that number[][], Float64Array[] and DenseMatrix inputs agree). */
export function expectIdentical(actual: unknown, expected: unknown, label: string): void {
  expectClose(actual, expected, () => 0, label);
}

export function expectAllFinite(v: unknown, label: string): void {
  const a = typeof v === "number" ? [v] : flat(v as number[][]);
  const k = a.findIndex((x) => !Number.isFinite(x));
  if (k >= 0) throw new Error(`${label}: non-finite value ${a[k]} at flat index ${k}`);
}

export function centerRows(Z: number[][]): number[][] {
  return Z.map((r) => {
    const m = r.reduce((s, v) => s + v, 0) / r.length;
    return r.map((v) => v - m);
  });
}

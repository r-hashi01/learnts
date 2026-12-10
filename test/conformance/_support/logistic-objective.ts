// Independent implementation of the objective that sklearn 1.6.1 LogisticRegression(solver="lbfgs") minimizes:
//   f(W, b) = (1/n) sum_i loss_i + ||W||_F^2 / (2 C n)        (intercept b not penalized; penalty "none" => C = Infinity)
//   binary  (2 classes):  one row w, z = x.w + b, loss = log(1 + e^z) - t z, t = [y == classes[1]]
//   K >= 3 (multinomial): rows w_k, z_k = x.w_k + b_k, loss = logsumexp(z) - z_y
// sklearn's lbfgs stops when max |grad f| <= tol. Verified against numpy in test/conformance/harness.test.ts.

export interface ObjectiveResult {
  objective: number;
  gradCoef: number[][];
  gradIntercept: number[];
  /** max |gradient| over coefficients and (when fitIntercept) intercepts */
  gradInf: number;
}

function log1pExp(z: number): number {
  return z > 0 ? z + Math.log1p(Math.exp(-z)) : Math.log1p(Math.exp(z));
}

export function logisticObjective(
  coef: ReadonlyArray<ArrayLike<number>>, intercept: ArrayLike<number>, X: ReadonlyArray<ArrayLike<number>>,
  yIndex: ArrayLike<number>, C: number, fitIntercept: boolean,
): ObjectiveResult {
  const n = X.length;
  const K = coef.length;
  const d = coef[0]!.length;
  const lam = Number.isFinite(C) ? 1 / (C * n) : 0;
  const gW = Array.from({ length: K }, () => new Array<number>(d).fill(0));
  const gb = new Array<number>(K).fill(0);
  let loss = 0;
  const z = new Array<number>(K).fill(0);
  for (let i = 0; i < n; i++) {
    const x = X[i]!;
    for (let k = 0; k < K; k++) {
      let s = fitIntercept ? intercept[k]! : 0;
      for (let j = 0; j < d; j++) s += x[j]! * coef[k]![j]!;
      z[k] = s;
    }
    const yi = yIndex[i]!;
    const r = new Array<number>(K).fill(0);
    if (K === 1) {
      const t = yi === 1 ? 1 : 0;
      const zi = z[0]!;
      loss += log1pExp(zi) - t * zi;
      const p1 = zi >= 0 ? 1 / (1 + Math.exp(-zi)) : Math.exp(zi) / (1 + Math.exp(zi));
      r[0] = p1 - t;
    } else {
      let m = Number.NEGATIVE_INFINITY;
      for (const v of z) m = Math.max(m, v);
      let se = 0;
      for (const v of z) se += Math.exp(v - m);
      const lse = m + Math.log(se);
      loss += lse - z[yi]!;
      for (let k = 0; k < K; k++) r[k] = Math.exp(z[k]! - lse) - (k === yi ? 1 : 0);
    }
    for (let k = 0; k < K; k++) {
      const rk = r[k]!;
      gb[k] = gb[k]! + rk;
      const row = gW[k]!;
      for (let j = 0; j < d; j++) row[j] = row[j]! + rk * x[j]!;
    }
  }
  let pen = 0;
  for (let k = 0; k < K; k++) {
    for (let j = 0; j < d; j++) {
      const w = coef[k]![j]!;
      pen += w * w;
      gW[k]![j] = gW[k]![j]! / n + lam * w;
    }
    gb[k] = fitIntercept ? gb[k]! / n : 0;
  }
  let gInf = 0;
  for (const row of gW) for (const v of row) gInf = Math.max(gInf, Math.abs(v));
  for (const v of gb) gInf = Math.max(gInf, Math.abs(v));
  return { objective: loss / n + 0.5 * lam * pen, gradCoef: gW, gradIntercept: gb, gradInf: gInf };
}

export function classIndex<L>(y: ReadonlyArray<L>, classes: ReadonlyArray<L>): number[] {
  return y.map((v) => {
    const k = classes.indexOf(v);
    if (k < 0) throw new Error(`label ${String(v)} not in classes`);
    return k;
  });
}

/** Stable log-probabilities from decision values (binary: 1-D z for class 1; multiclass: rows of logits). */
export function logProbaFromDecision(df: number[] | number[][]): number[][] {
  if (df.length > 0 && typeof df[0] === "number") {
    return (df as number[]).map((z) => [-log1pExp(z), -log1pExp(-z)]);
  }
  return (df as number[][]).map((r) => {
    let m = Number.NEGATIVE_INFINITY;
    for (const v of r) m = Math.max(m, v);
    let se = 0;
    for (const v of r) se += Math.exp(v - m);
    const lse = m + Math.log(se);
    return r.map((v) => v - lse);
  });
}

export function topTwoGap(p: number[]): number {
  const s = [...p].sort((a, b) => b - a);
  return s[0]! - (s[1] ?? 0);
}

// Least-squares solution checks shared by conformance and stability tests (CRITERIA.md section 3).
import { safeNorm } from "./criteria.js";

/** Normwise coefficient check + intercept check (CRITERIA.md 3).  */
export function checkLinearSolution(
  coef: readonly number[], intercept: number, ref: { coef: number[]; intercept: number }, xMean: number[], tolF: number, label: string,
): void {
  if (coef.length !== ref.coef.length) throw new Error(`${label}: coef has length ${coef.length}, expected ${ref.coef.length}`);
  const diff = coef.map((v, j) => v - ref.coef[j]!);
  const nb = safeNorm(ref.coef);
  const nd = safeNorm(diff);
  if (!(nd <= tolF * nb)) throw new Error(`${label}: ||coef - ref||/||ref|| = ${nd / nb} > ${tolF} (coef=${JSON.stringify(coef)} ref=${JSON.stringify(ref.coef)})`);
  let s = 0;
  for (let j = 0; j < xMean.length; j++) s += Math.abs(xMean[j]! * ref.coef[j]!);
  const tolB = tolF * (Math.abs(ref.intercept) + s) + safeNorm(xMean) * tolF * nb;
  const db = Math.abs(intercept - ref.intercept);
  if (!(db <= tolB)) throw new Error(`${label}: |intercept - ref| = ${db} > ${tolB} (intercept=${intercept} ref=${ref.intercept})`);
}

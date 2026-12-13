/** Base class of every error thrown by learnts. */
export class LearntsError extends Error {
  /** Always "LearntsError". */
  override name = "LearntsError";
}

/** The input is malformed: wrong shape, empty, ragged, non-finite, inconsistent lengths, bad option value. */
export class ValidationError extends LearntsError {
  /** Always "ValidationError". */
  override name = "ValidationError";
}

/**
 * The input is well-formed but the requested computation cannot produce a trustworthy result
 * (for example a singular system with no regularization where no defined fallback exists).
 * Thrown instead of returning silently wrong numbers.
 */
export class NumericalError extends LearntsError {
  /** Always "NumericalError". */
  override name = "NumericalError";
}

/**
 * Resolve an optional option: `undefined` takes the default, `null` is rejected.
 * (`??` would silently map `null` to the default, which misleads users porting sklearn code where
 * `None` often means something else, e.g. `penalty=None`.)
 */
export function withDefault<T>(value: T | undefined, fallback: NoInfer<T>, name: string): T {
  if (value === undefined) return fallback;
  if (value === null) throw new ValidationError(`${name} must not be null; omit it to use the default.`);
  return value;
}

/**
 * Check an options / hyperparameter object at a public entry point. Parameter defaults (`= {}`)
 * only cover `undefined`; `null` or a non-object would otherwise surface as a TypeError deep
 * inside (or be silently ignored). Both are rejected with a ValidationError.
 */
export function checkOptionsObject(value: unknown, name: string): void {
  if (value === undefined) return;
  if (value === null) throw new ValidationError(`${name} must not be null; omit it to use the defaults.`);
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ValidationError(`${name} must be an object, got ${Array.isArray(value) ? "an array" : typeof value}.`);
  }
}

/**
 * Describe a received value for an error message so its type is visible: `"1" (a string)`,
 * `1n (a bigint)`, `true (a boolean)`, `an array`, `an object`. Numbers, `null` and `undefined`
 * print as themselves.
 */
export function describeValue(v: unknown): string {
  switch (typeof v) {
    case "number": return String(v);
    case "undefined": return "undefined";
    case "string": return `${JSON.stringify(v)} (a string)`;
    case "bigint": return `${String(v)}n (a bigint)`;
    case "boolean": return `${String(v)} (a boolean)`;
    case "symbol": return "a symbol";
    case "function": return "a function";
    default:
      if (v === null) return "null";
      return Array.isArray(v) ? "an array" : "an object";
  }
}

/** Lower-case and drop `_` / `-`, so `random_state`, `RandomState` and `randomState` compare equal. */
function normalizeKey(k: string): string {
  return k.replace(/[_-]/g, "").toLowerCase();
}

/**
 * Check an options / hyperparameter object at a public entry point: `undefined` is fine, `null` or a
 * non-object is rejected (see {@link checkOptionsObject}), and so is any own key that the entry point
 * does not accept. Unknown keys used to be ignored silently, so a scikit-learn spelling such as
 * `random_state` ran with the default instead. The message names the key and `who`, and then:
 * - suggests the accepted key with the same letters (`random_state` -> `randomState`, `c` -> `C`);
 * - or, for a scikit-learn option learnts does not have (`unsupported`, keyed by the normalized
 *   name), says so and why;
 * - otherwise lists the accepted keys.
 */
export function checkOptions(
  value: unknown,
  who: string,
  accepted: readonly string[],
  unsupported: Readonly<Record<string, string>> = {},
  name = "options",
): void {
  checkOptionsObject(value, name);
  if (value === undefined) return;
  const allowed = new Set(accepted);
  for (const key of Object.keys(value as object)) {
    if (allowed.has(key)) continue;
    const norm = normalizeKey(key);
    const match = accepted.find((a) => normalizeKey(a) === norm);
    const head = `Unknown option ${JSON.stringify(key)} for ${who}.`;
    if (match !== undefined) {
      const hint = /[_-]/.test(key) ? " learnts uses camelCase names:" : "";
      throw new ValidationError(`${head}${hint} did you mean ${JSON.stringify(match)}?`);
    }
    const why = Object.prototype.hasOwnProperty.call(unsupported, norm) ? unsupported[norm] : undefined;
    if (why !== undefined) {
      throw new ValidationError(`${head} learnts does not support ${JSON.stringify(key)}: ${why}`);
    }
    const list = accepted.length === 0 ? "none" : accepted.map((a) => JSON.stringify(a)).join(", ");
    throw new ValidationError(`${head} Accepted options: ${list}.`);
  }
}

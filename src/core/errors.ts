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

/**
 * Reject positional arguments beyond the `max` that a public method or function declares. JavaScript
 * drops extra arguments silently, so a scikit-learn call such as `model.score(X, y, sampleWeight)`
 * would return the unweighted value. Pass `arguments.length` as `count`: an extra argument is
 * rejected even when its value is `undefined`, the same way an unknown option key is rejected even
 * when its value is `undefined` (a call that forwards an optional `sampleWeight` should fail on the
 * first run, not only once a weight is actually passed). `call` shows the accepted arguments, e.g.
 * `"LinearRegression.fit(X, y)"`; `hint` says what to do instead.
 */
export function checkArgCount(count: number, max: number, call: string, hint: string): void {
  if (count <= max) return;
  const most = max === 1 ? "1 argument" : `${max} arguments`;
  throw new ValidationError(`${call} accepts at most ${most}, got ${count}. ${hint}`);
}

/** Hint for an extra argument to a method that takes only `X` (predict, transform, ...). */
export function onlyXHint(method: string): string {
  return `${method} takes only X; any other input (sample weights, a copy flag, ...) is not supported, and an extra argument would be ignored.`;
}

/** Hint for an extra argument to a function whose options all go into one object. */
export function optionsObjectHint(example: string): string {
  return `Pass every option as a key of the options object, e.g. ${example}.`;
}

/** Hint for an extra argument to a constructor. */
export function paramsObjectHint(example: string): string {
  return `Pass every hyperparameter as a key of the one params object, e.g. ${example}.`;
}

/** Lower-case and drop `_` / `-`, so `random_state`, `RandomState` and `randomState` compare equal. */
function normalizeKey(k: string): string {
  return k.replace(/[_-]/g, "").toLowerCase();
}

/**
 * Check an options / hyperparameter object at a public entry point: `undefined` is fine, `null` or a
 * non-object is rejected (see {@link checkOptionsObject}), and so is any enumerable key that the entry
 * point does not accept, own or inherited (an accepted key is read through the prototype chain, so an
 * unknown inherited key is checked too instead of being ignored; class methods are not enumerable, so
 * an unfitted model can still be passed as params). Unknown keys used to be ignored silently, so a scikit-learn spelling such as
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
  for (const key in value as object) {
    if (allowed.has(key)) continue;
    const norm = normalizeKey(key);
    const match = accepted.find((a) => normalizeKey(a) === norm);
    const inherited = Object.prototype.hasOwnProperty.call(value, key) ? "" : " (inherited through the prototype chain)";
    const head = `Unknown option ${JSON.stringify(key)}${inherited} for ${who}.`;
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

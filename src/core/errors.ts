/** Base class of every error thrown by learnts. */
export class LearntsError extends Error {
  override name = "LearntsError";
}

/** The input is malformed: wrong shape, empty, ragged, non-finite, inconsistent lengths, bad option value. */
export class ValidationError extends LearntsError {
  override name = "ValidationError";
}

/**
 * The input is well-formed but the requested computation cannot produce a trustworthy result
 * (for example a singular system with no regularization where no defined fallback exists).
 * Thrown instead of returning silently wrong numbers.
 */
export class NumericalError extends LearntsError {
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

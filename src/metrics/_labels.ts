/** Internal label validation shared by the classification metrics and classifiers. Not public API. */
import { ValidationError } from "../core/errors.js";
import { toLabels } from "../core/matrix.js";
import type { Label } from "../core/types.js";

/**
 * Validate class labels as sklearn's `type_of_target` / `check_classification_targets` do:
 * strings, or numbers that are integers. A numeric label with a fractional part makes the target
 * "continuous", which sklearn rejects for classification ("continuous is not supported").
 */
export function toClassLabels<L extends Label>(y: ReadonlyArray<L> | ArrayLike<number>, name: string): L[] {
  const out = toLabels<L>(y, name);
  for (let i = 0; i < out.length; i++) {
    const v = out[i]!;
    if (typeof v === "number" && !Number.isInteger(v)) {
      throw new ValidationError(
        `${name}[${i}] is ${v}: numeric class labels must be integers (sklearn treats non-integer labels as a continuous target, which classification does not support).`,
      );
    }
  }
  return out;
}

/** Both label vectors must use the same label kind (all strings or all numbers). */
export function checkSameLabelKind(a: ReadonlyArray<Label>, b: ReadonlyArray<Label>, an: string, bn: string): void {
  if (a.length === 0 || b.length === 0) return;
  if (typeof a[0] !== typeof b[0]) {
    throw new ValidationError(`${an} has ${typeof a[0]} labels but ${bn} has ${typeof b[0]} labels; labels must be of one kind.`);
  }
}

/**
 * Validate a user-supplied `labels` option. Duplicates are rejected (sklearn silently produces
 * misaligned rows for them). Labels absent from the data are allowed, as in sklearn.
 */
export function checkLabelsOption<L extends Label>(labels: ReadonlyArray<L>, ref: ReadonlyArray<Label>, name = "labels"): L[] {
  const out = toLabels<L>(labels, name);
  if (out.length > 0 && ref.length > 0 && typeof out[0] !== typeof ref[0]) {
    throw new ValidationError(`${name} are ${typeof out[0]}s but the targets are ${typeof ref[0]}s.`);
  }
  const seen = new Set<L>();
  for (const l of out) {
    if (seen.has(l)) throw new ValidationError(`${name} contains ${JSON.stringify(l)} more than once.`);
    seen.add(l);
  }
  return out;
}

# learnts design contract (v0.1)

This file is the contract that contributions build against.

## Public API rules

- ESM only, zero runtime dependencies, `sideEffects: false`. Subpath entry points:
  `@r-hashi01/learnts` and its `/preprocessing`, `/model-selection`, `/linear-model`, `/metrics` subpaths.
  The npm name is scoped because npm refuses the unscoped `learnts` as too similar to `learn_ts`.
- `src/` compiles with `lib: ["ES2022"]` and `types: []`: no Node built-ins, no DOM. This is what
  guarantees "runs in Node and browsers". Do not add `@types/node` usage under `src/`.
- Names are camelCase versions of sklearn names (`fit_intercept` -> `fitIntercept`,
  `train_test_split` -> `trainTestSplit`, `coef_` -> `coef`). Hyperparameters are one options object.
- Fit state is a separate type. `new X(params)` holds only hyperparameters and has no `predict` /
  `transform`. `fit()` does not mutate; it returns a `FittedX` (immutable, all fields `readonly`).
  `FittedX` classes are exported as types only so users cannot build inconsistent instances.
- Inputs: vectors are `ArrayLike<number>`; matrices are `ReadonlyArray<ArrayLike<number>>` or a row-major
  `DenseMatrix`. Labels are `string | number` (never mixed). Validate every public input with
  `src/core/matrix.ts` (`toDense`, `toVector`, `toLabels`); never alias or mutate user input.
- Outputs: plain `number[]` / `number[][]`; classifiers return the label type they were fitted with.
- Errors: `ValidationError` for malformed input (shape, NaN/Inf, empty, length mismatch, bad option,
  feature-count mismatch between fit and predict). `NumericalError` when no trustworthy result exists.
  Recoverable numerical issues (non-convergence, rank deficiency handled by a defined fallback,
  ill-conditioning) go into `FittedX.warnings: FitWarning[]` with a stable `code`. Never return
  silently wrong numbers; never `console.log`.
- Options: resolve defaults with `withDefault(value, default, name)` from `src/core/errors.ts`, never `??`.
  `undefined` means "use the default"; `null` is a `ValidationError` (sklearn porters write `None`,
  which often means something else, e.g. `penalty=None`).
- Options objects are closed: a key the function does not accept is a `ValidationError` naming the key
  (and the camelCase name when a snake_case key was given). Optional option types are written
  `?: T | undefined`, so they type-check under `exactOptionalPropertyTypes`.
- Every object a user can hold (unfitted and fitted models, and the arrays on them) is frozen at run time,
  not only `readonly` in the types.
- `test-d/api.test-d.ts` pins the public types (`npm run test:types`). Changing a public signature means
  updating it there too and saying so in `CHANGELOG.md`.

## Scope of v0.1

- Targets `y` for regressors are 1-D only (no multi-output). No `sample_weight` in `fit` (metrics accept
  `sampleWeight`). LogisticRegression: penalty `l2` or `none`, binary = one sigmoid vector, >= 3 classes =
  multinomial softmax, as sklearn >= 1.5 with lbfgs.
- Defaults follow sklearn 1.6 unless a deviation is documented in the JSDoc and README.

## Layout

| Path | Contents |
|---|---|
| `src/core/**`, `src/index.ts`, `src/*/index.ts` | input validation, errors, shared types, entry points |
| `src/internal/**` | numerical core: QR, SVD, least-squares and logistic solvers (not exported) |
| `src/preprocessing`, `src/model-selection`, `src/linear-model`, `src/metrics` | the public estimators and functions |
| `reference/**` | pinned Python environment, fixture generators and the acceptance criteria |
| `test/conformance/**`, `test/stability/**` | comparisons with the pinned scikit-learn and unstable-input checks |
| `test/unit/**`, `test/core/**`, `test/internal/**`, `test-d/**` | unit, core, solver and type tests |

## Commands

`npm run check` = typecheck + type tests + vitest + build + distribution checks.

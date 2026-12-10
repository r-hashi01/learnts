# learnts design contract (v0.1)

Owner: the 棟梁 (library-design-ts). This file is the contract the party builds against.
Case record: /Users/ryusei/Documents/others/smeister/cases/001-sklearn-ts.md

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
- `test-d/api.test-d.ts` pins the public types (`npm run test:types`). Changing a public signature means
  updating it there too, and telling the 棟梁.

## Scope of v0.1 (decided by the 棟梁)

- Targets `y` for regressors are 1-D only (no multi-output). No `sample_weight` in `fit` (metrics accept
  `sampleWeight`). LogisticRegression: penalty `l2` or `none`, binary = one sigmoid vector, >= 3 classes =
  multinomial softmax, as sklearn >= 1.5 with lbfgs.
- Defaults follow sklearn 1.6 unless a deviation is documented in the JSDoc and README.

## Ownership (who edits what)

| Path | Owner |
|---|---|
| `package.json`, `tsconfig*.json`, `src/core/**`, `src/index.ts`, `src/*/index.ts`, `test-d/**`, `DESIGN.md`, `README.md` | 棟梁 |
| `src/internal/solvers.ts` (implementations), `src/internal/linalg/**`, `src/internal/optimize/**`, `test/internal/**` | numerics |
| `src/preprocessing/*`, `src/model-selection/*`, `src/linear-model/*`, `src/metrics/*` (implementations), `test/unit/**` | machine-learning |
| `reference/**` (pinned Python env, fixture generators, criteria), `test/conformance/**`, `test/stability/**` | inspection |

If you must change a file you do not own (e.g. a public signature is wrong for sklearn semantics),
make the smallest change, keep `npm run check` green, and report it.

## Commands

`npm run check` = typecheck + type tests + vitest + build. npm needs `--cache "$TMPDIR/npm-cache"` in
this sandbox (`~/.npm` is read-only); pip likewise needs `--no-cache-dir` or a cache under `$TMPDIR`.

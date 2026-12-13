# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). Before 1.0.0, minor versions may contain breaking changes.

## [0.2.0] - 2026-12-13

### Fixed

- `LinearRegression` and `Ridge`: on nearly collinear designs with very different column scales, the
  coefficients could be wrong (0.4% on a 12-point example) without an `"ill-conditioned"` warning. The
  warning now uses the normwise error bound of the returned coefficients only, so a fit without it has
  coefficients within the documented accuracy. The bound is conservative: such designs (especially
  `Ridge` with columns of very different scales) now get the warning more often, also when the
  coefficients happen to be accurate.
- `LinearRegression` and `Ridge` with `fitIntercept` (the default): when a column's mean was much larger
  than its spread (about 1e10 times), the rounding of the mean shifted the centered data and the
  coefficients could be wrong by up to about 1% without a warning (also in 0.1.2). Columns and the target
  are now centered twice (mean, then the mean of the residuals), and the intercept is computed from the
  same two-part means. The error estimate in the `"ill-conditioned"` message is now an upper bound of the
  actual error (it was sometimes far below it), so its figure is about 4 times larger than before and the
  warning appears somewhat more often on nearly collinear data.
- `LogisticRegression`: on large data (e.g. 50,000 x 20 with 3 classes) the solver could creep to
  `maxIter` (tens of seconds) because rounding noise in the loss made the line search reject full Newton
  steps, and then report `converged: true` without a warning. The line search now recognises the
  rounding floor; the same fits take about 0.15 s. Stopping at `maxIter` before the optimum now always
  gives `converged: false` and a `"convergence"` warning (a `maxIter` equal to the steps needed reports
  convergence), and `tol` no longer turns such a run into a
  converged one. Unpenalized fits whose Hessian is numerically singular take the Newton step from an SVD
  instead of creeping. Large fits are faster: passes over the data handle four rows at a time, and large
  multiclass problems use a preconditioned conjugate-gradient Newton step (100,000 x 50 with 5 classes:
  about 1.3 s, was 4 to 7 s). Results on problems that converged before agree with 0.1.2 to within 3e-7 in probability.
- `r2Score` and `score()` returned 1 or NaN when the values were beyond about 1e+-75 (sum-of-squares
  under/overflow); they now return the same value at any scale. `meanSquaredError` no longer returns
  Infinity when only the sum overflows, and weighted classification metrics no longer return NaN for
  huge weights.
- The README said fitted models are immutable, but fitted scaler arrays could be written. Unfitted
  models and every array on fitted models are now frozen.

### Changed

The first three entries are breaking changes (hence a minor version; see above).

- **Unknown option keys throw `ValidationError`** in every constructor and function (before, they were
  silently ignored, so `{ random_state: 0 }` gave a different split on each call and
  `precisionScore(..., { pos_label: 0 })` returned the score of class 1). The message names the camelCase
  key (`did you mean "randomState"?`) or says that the scikit-learn option is not supported. A key whose
  value is `undefined` counts too. Pass only the options a function accepts.
- **Extra positional arguments throw `ValidationError`** in every public constructor, method and
  function (before, they were ignored, so scikit-learn's `fit(X, y, sample_weight)` fitted unweighted and
  `score(X, y, sample_weight)` returned the unweighted score). An extra `undefined` counts too, and so do
  callbacks such as `batches.map(fitted.predict, fitted)` (use `batches.map((X) => fitted.predict(X))`).
  Scalers' `fit(X, y)` and `transform(X, copy)` are rejected. Inherited enumerable option keys are now
  checked like own keys.
- Unfitted models and fitted arrays are frozen: assigning to them, or adding fields in a subclass, throws
  `TypeError` (ES modules are strict).
- Option types are written `?: T | undefined`, so they type-check under `exactOptionalPropertyTypes`.
- Every entry point has a `"default"` export condition (the same ES module), so `require()` works on
  Node 20.19+ and 22.12+ (require of ES modules). ES module resolution is unchanged.
- Error messages: a 1-D `X` now shows how to pass one sample (`[[x0, x1, ...]]`); bad values are
  described with their type (`got "1" (a string)`). `FitWarning["code"]` lists `"separation"`.

### Documentation

- `npm pack` builds `dist` first (`prepack`), so a pack from a fresh clone contains the build.
- README: regression example, porting table from scikit-learn (including `fitTransform` returning
  `{ model, transformed }`), errors and warning codes, performance by size, saving models (not yet
  possible; planned for the next minor version, 0.3), module formats and browsers, and measured probability differences from
  scikit-learn (the earlier "~1e-3" was too small). The README examples run as tests.

## [0.1.2] - 2026-12-10

### Fixed

- An options / hyperparameter object that is `null`, a number, a string or an array now throws
  `ValidationError` in every constructor and function. Before, `null` threw a `TypeError` and a
  non-object was silently treated as "all defaults".

### Documentation

- README lists the `null` rule under "Behaviour that intentionally differs from scikit-learn".

## [0.1.1] - 2026-12-10

First release on npm.

### Changed

- The npm package is `@r-hashi01/learnts`. npm refuses the unscoped name `learnts` as too similar to the
  existing package `learn_ts`, so 0.1.0 was tagged in git but never published to npm. Import paths are
  `@r-hashi01/learnts`, `@r-hashi01/learnts/preprocessing`, and so on. The code is the same as 0.1.0.

## [0.1.0] - 2026-12-10 (git tag only, not published to npm)

First tagged version.

### Added

- `learnts/preprocessing`: `StandardScaler`, `MinMaxScaler` (NaN treated as missing, as scikit-learn).
- `learnts/model-selection`: `trainTestSplit`, `trainTestSplitIndices`. With an integer `randomState`
  the indices equal scikit-learn 1.6.1's, with or without `stratify`.
- `learnts/linear-model`: `LinearRegression`, `Ridge`, `LogisticRegression` (`penalty: "l2" | "none"`,
  binary and multinomial).
- `learnts/metrics`: `meanSquaredError`, `r2Score`, `accuracyScore`, `precisionScore`, `recallScore`,
  `f1Score`, `confusionMatrix`.
- Separate unfitted / fitted types: `fit()` returns an immutable `FittedX`; calling `predict` or
  `transform` on an unfitted model is a compile-time error. Label types flow from `fit` to `predict`.
- Inputs as `number[][]`, `Float64Array[]`, row-major `DenseMatrix`, or any typed array for vectors.
- ESM only, zero runtime dependencies, Node and browsers, tree-shakeable subpath entry points.
- `ValidationError` / `NumericalError` and `fitted.warnings` instead of silently wrong numbers.

Results are checked against scikit-learn 1.6.1 under the criteria in [`reference/CRITERIA.md`](https://github.com/r-hashi01/learnts/blob/main/reference/CRITERIA.md).
Intentional differences from scikit-learn are listed in the README.

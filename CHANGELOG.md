# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). Before 1.0.0, minor versions may contain breaking changes.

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

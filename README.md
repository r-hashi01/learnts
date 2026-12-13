# learnts

A small, typed, dependency-free TypeScript take on part of scikit-learn: preprocessing, linear models
and metrics. Runs in Node and in browsers, ships as ES modules (usable from `require` on recent Node),
and lets you import only what you use.

Not affiliated with the scikit-learn project. Numerical results are checked against a pinned
scikit-learn 1.6.1 (see [How results are checked](#how-results-are-checked)).

```sh
npm install @r-hashi01/learnts
```

## Quick start: classification

```ts
import { StandardScaler } from "@r-hashi01/learnts/preprocessing";
import { LogisticRegression } from "@r-hashi01/learnts/linear-model";
import { trainTestSplit } from "@r-hashi01/learnts/model-selection";
import { accuracyScore } from "@r-hashi01/learnts/metrics";

const X = [
  [5.1, 3.5], [4.9, 3.0], [4.7, 3.2], [4.6, 3.1], [5.0, 3.6], [5.4, 3.9],
  [7.0, 3.2], [6.4, 3.2], [6.9, 3.1], [5.5, 2.3], [6.5, 2.8], [5.7, 2.8],
];
const y = [
  "setosa", "setosa", "setosa", "setosa", "setosa", "setosa",
  "versicolor", "versicolor", "versicolor", "versicolor", "versicolor", "versicolor",
] as const; // in JavaScript, drop `as const`

const { XTrain, XTest, yTrain, yTest } = trainTestSplit(X, y, { testSize: 0.25, randomState: 0, stratify: y });
const scaler = new StandardScaler().fit(XTrain);           // fit() returns a new, fitted object
const clf = new LogisticRegression({ C: 1 }).fit(scaler.transform(XTrain), yTrain);
if (clf.warnings.length > 0) console.warn(clf.warnings);    // learnts never prints; check warnings yourself
const pred = clf.predict(scaler.transform(XTest));          // type: ("setosa" | "versicolor")[]
console.log(accuracyScore(yTest, pred));
```

## Quick start: regression

```ts
import { LinearRegression, Ridge } from "@r-hashi01/learnts/linear-model";
import { meanSquaredError, r2Score } from "@r-hashi01/learnts/metrics";

// floor area (m^2), rooms, age (years) -> price
const X = [[50, 2, 30], [65, 3, 12], [80, 3, 25], [95, 4, 8], [120, 5, 3], [40, 1, 40], [70, 3, 15], [100, 4, 20]];
const y = [210, 300, 320, 410, 520, 150, 310, 400];

const ols = new LinearRegression().fit(X, y);
console.log(ols.coef, ols.intercept);     // like scikit-learn's coef_ and intercept_
if (ols.warnings.length > 0) console.warn(ols.warnings); // e.g. "rank-deficient", "ill-conditioned"

const ridge = new Ridge({ alpha: 1.0 }).fit(X, y);
const pred = ridge.predict([[85, 3, 10]]);  // one sample = one row: [[...]], not [...]
console.log(pred[0], r2Score(y, ridge.predict(X)), meanSquaredError(y, ridge.predict(X)));
```

Matrices can be `number[][]`, `Float64Array[]`, or a row-major `{ rows, cols, data: Float64Array }`
(`DenseMatrix`), which avoids one array per row for large inputs.

## What is different from scikit-learn

- **Fitting returns a new, fitted object.** `new LinearRegression()` has no `predict`; `fit()` returns a
  fitted model that does, and leaves the unfitted one unchanged. Write `const fitted = model.fit(X, y)`,
  not `model.fit(X, y); model.predict(X)` (in TypeScript that is a compile-time error; in JavaScript it
  is `TypeError: model.predict is not a function`).
- **Objects are frozen.** Fitted models and unfitted estimators are frozen at runtime (`Object.freeze`),
  including their arrays (`coef`, `mean`, `scale`, `classes`, `warnings`, ...). Assigning to them throws
  a `TypeError` in strict mode (all ES modules). To change a hyperparameter, construct a new estimator.
- **Unknown options throw.** Every constructor and every function that takes an options object throws
  `ValidationError` on a key it does not know, instead of silently using the default. scikit-learn
  spellings get a suggestion:
  `Unknown option "random_state" for trainTestSplit. learnts uses camelCase names: did you mean "randomState"?`.
  scikit-learn options that learnts does not have (for example `solver` on `LogisticRegression`) are
  named as unsupported, with the reason. Inherited enumerable keys are checked like own keys.
- **Extra positional arguments throw.** A method or function given more positional arguments than it
  declares throws `ValidationError` (even when the extra value is `undefined`). There is no
  `sampleWeight` in `fit` or `score`, so scikit-learn's `fit(X, y, sample_weight)` and
  `score(X, y, sample_weight)` are rejected instead of silently running unweighted; for a weighted score
  use `r2Score(y, fitted.predict(X), { sampleWeight })` (regressors) or
  `accuracyScore(y, fitted.predict(X), { sampleWeight })` (`LogisticRegression`). Scalers' `fit` /
  `fitTransform` take only `X`. Pass methods as callbacks through an arrow function
  (`batches.map((X) => fitted.predict(X))`), not `batches.map(fitted.predict, fitted)`, which passes
  the index and the array as extra arguments.
- **Plain arrays in, plain arrays out.** Matrices are `number[][]`, `Float64Array[]`, or a `DenseMatrix`.
  Vectors are `number[]` or any typed array. No numpy needed. Outputs are `number[]` / `number[][]`.
- **Labels keep their type.** A classifier fitted on `"cat" | "dog"` labels predicts `("cat" | "dog")[]`.
  `precisionScore(..., { average: null })` is typed `number[]`; other averages are typed `number`.
- **No silent garbage.** Malformed input throws `ValidationError`; problems with no trustworthy answer
  throw `NumericalError`; recoverable issues (non-convergence, rank deficiency, ...) are listed in
  `fitted.warnings` instead of being printed. See [Errors and warnings](#errors-and-warnings).
- **camelCase names.** See [Porting from scikit-learn](#porting-from-scikit-learn).

## Porting from scikit-learn

| scikit-learn | learnts | Notes |
|---|---|---|
| `model.fit(X, y)` (returns `self`, mutates `model`) | `const fitted = model.fit(X, y)` | `model` is unchanged and has no `predict` |
| `scaler.fit_transform(X)` | `const { model, transformed } = scaler.fitTransform(X)` | returns an object, not just the array |
| `X_tr, X_te, y_tr, y_te = train_test_split(X, y, test_size=0.2, random_state=0)` | `const { XTrain, XTest, yTrain, yTest } = trainTestSplit(X, y, { testSize: 0.2, randomState: 0 })` | an object, not a tuple; same indices as scikit-learn 1.6.1 for the same integer `randomState` |
| `train_test_split(np.arange(n), ...)` | `const { train, test } = trainTestSplitIndices(n, { ... })` | indices only |
| `fit_intercept`, `max_iter`, `with_mean`, `with_std`, `feature_range`, `pos_label`, `zero_division`, `sample_weight`, `force_finite` | `fitIntercept`, `maxIter`, `withMean`, `withStd`, `featureRange`, `posLabel`, `zeroDivision`, `sampleWeight`, `forceFinite` | snake_case keys throw `ValidationError` (see above) |
| `coef_`, `intercept_`, `classes_`, `n_iter_`, `n_features_in_` | `coef`, `intercept`, `classes`, `nIter`, `nFeaturesIn` | no trailing underscore |
| `mean_`, `var_`, `scale_`, `data_min_`, `data_max_`, `data_range_`, `min_` | `mean`, `variance`, `scale`, `dataMin`, `dataMax`, `dataRange`, `min` | |
| `LogisticRegression.coef_` shape `(1, p)` for 2 classes, `(K, p)` for K classes | `coef: number[][]`, same shapes | `intercept` is `number[]` (length 1 or K) |
| `decision_function(X)` | `decisionFunction(X): number[] \| number[][]` | 1-D for 2 classes, 2-D otherwise (as scikit-learn) |
| `predict_proba`, `predict_log_proba` | `predictProba`, `predictLogProba` | `number[][]`, columns in `classes` order |
| `ConvergenceWarning` printed by Python | `fitted.warnings` / `fitted.converged` | nothing is printed |
| `None` as an option value | omit the option | `null` throws; `penalty=None` is `penalty: "none"` |
| `mean_squared_error(..., squared=False)` | `Math.sqrt(meanSquaredError(...))` | `squared` was removed in scikit-learn 1.6 and throws here |
| `pickle` / `joblib.dump` | not available in 0.2 (planned for 0.3) | see [Saving and loading models](#saving-and-loading-models) |

## Behaviour that intentionally differs from scikit-learn 1.6.1

Where scikit-learn is silently wrong or permissive, learnts is stricter:

- Hyperparameters are validated in the constructor (`alpha >= 0`, `C > 0`, ...), not at `fit` time.
- `LogisticRegression` is solved with a damped Newton method to the true optimum of scikit-learn's
  objective, not stopped early as scikit-learn's default lbfgs is. Predicted probabilities therefore
  differ from scikit-learn's default output. Measured on iris, wine, breast_cancer and digits
  (raw and standardized, `C` = 1 and 100), the largest difference was 2.9e-2 when scikit-learn reported
  convergence, and up to 0.87 when it raised `ConvergenceWarning` (unscaled data). On standardized data
  learnts agrees with scikit-learn run to `tol=1e-12, max_iter=100000` within 3e-6. `nIter` counts
  Newton steps.
- `tol` (LogisticRegression) is accepted for compatibility but does not stop the solver early: it
  always runs to the optimum at floating-point precision (typically 5 to 10 Newton steps), so results
  do not depend on `tol`. It is used only when the line search stalls before that point; such a fit
  counts as converged if the largest gradient entry is <= `tol`. Stopping at `maxIter` before reaching that
  point is never converged.
- `LogisticRegression({ penalty: "none" })` on perfectly separable data throws `NumericalError` (the
  maximum-likelihood estimate does not exist); quasi-separation returns a model with a `"separation"`
  warning. Use the default `penalty: "l2"` for such data.
- `Ridge({ alpha: 0 })` on a singular design returns the minimum-norm least-squares solution with a
  `"rank-deficient"` warning (scikit-learn's Cholesky path returns rounding-dependent coefficients).
- Rank-deficient or ill-conditioned least squares returns scikit-learn's minimum-norm solution with a
  `"rank-deficient"` / `"ill-conditioned"` warning in `fitted.warnings`.
- `r2Score` and `score()` give the same value at any scale of `yTrue` / `yPred` (and of `sampleWeight`):
  values beyond about 1e+-75 are rescaled by a power of two first. scikit-learn returns 1.0 or NaN
  there. Likewise `meanSquaredError` is `Infinity` only when the mean itself overflows, and weighted
  classification metrics do not turn into NaN for huge weights.
- NaN / Infinity in `sampleWeight`, a zero total weight, duplicate entries in `labels`, and mixed
  string/number labels throw `ValidationError`.
- `null` never means "use the default". An option set to `null`, or an options / hyperparameter object
  that is `null` or not an object, throws `ValidationError`; omit the option instead. (Code ported from
  Python often passes `None`, which in scikit-learn can mean something else, e.g. `penalty=None`.)
- Unknown option keys throw `ValidationError` (scikit-learn raises `TypeError` for unknown keyword
  arguments; learnts used to ignore them before 0.2.0).
- `zeroDivision` has no `"warn"`; the default `0` gives scikit-learn's `"warn"` value without a warning.
- `trainTestSplit` sizes: a number in (0, 1) is a fraction, an integer >= 1 is a count (JavaScript has
  no int/float distinction, so `testSize: 1` means one sample).
- `trainTestSplit` with an integer `randomState` returns exactly the indices scikit-learn 1.6.1 returns
  (numpy's legacy `RandomState` is ported), with or without `stratify`.

0.2 limits: regression targets are 1-D, `fit` takes no `sampleWeight`, LogisticRegression supports
`penalty: "l2" | "none"` only, and fitted models cannot be saved and restored (see below).

## Errors and warnings

All errors thrown by learnts extend `LearntsError` (which extends `Error`), so `instanceof` works:

```ts
import { LearntsError, NumericalError, ValidationError } from "@r-hashi01/learnts";
import { Ridge } from "@r-hashi01/learnts/linear-model";

try {
  new Ridge({ alpha: -1 });
} catch (e) {
  if (e instanceof ValidationError) console.log("bad input:", e.message);
  else if (e instanceof NumericalError) console.log("no trustworthy answer:", e.message);
  else if (e instanceof LearntsError) console.log("other learnts error:", e.message);
  else throw e;
}
```

**`ValidationError`**: the call itself is wrong. Thrown when

- an options / hyperparameter object has an unknown key, a `null` value, a value of the wrong type
  (`alpha: "1"`), or a value out of range (`alpha < 0`, `C <= 0`, `maxIter` not an integer >= 0,
  `featureRange` with min >= max, sizes that do not fit the data, `randomState` outside [0, 2^32 - 1]);
- `X` is not 2-D, is empty, is ragged, has 0 features, or a `DenseMatrix` whose `data.length` is not
  `rows * cols`; a 1-D array passed where `X` is expected (one sample is `[[x0, x1, ...]]`);
- `X` or `y` contains NaN or Infinity where finite numbers are required, or `y` is nested;
- lengths disagree (`X` and `y`, `yTrue` and `yPred`, `sampleWeight`, `stratify`);
- `predict` / `transform` gets a different number of features than `fit` saw;
- labels are not strings or numbers, mix strings and numbers, or a classifier sees only one class;
- a metric option does not fit the labels (`posLabel` not present, `average: "binary"` on multiclass
  targets, duplicate `labels`, `sampleWeight` summing to zero).

**`NumericalError`**: the input is well-formed but there is no trustworthy answer. Thrown when

- `LogisticRegression({ penalty: "none" })` is fitted on perfectly separable data;
- intermediate values or the solution overflow the double-precision range (rescale the inputs);
- the SVD used by the least-squares solvers does not converge.

**Warnings** are plain objects `{ code, message }` in `fitted.warnings` (empty when all is well).
Nothing is printed. The codes are stable:

| `code` | Produced by | Meaning | What to do |
|---|---|---|---|
| `"convergence"` | `LogisticRegression` | the solver stopped at `maxIter` before reaching the optimum, or its line search stalled above `tol` (`fitted.converged` is `false`; the message says which) | scale the features, raise `maxIter` |
| `"rank-deficient"` | `LinearRegression`, `Ridge` (`alpha: 0`), `LogisticRegression` (`penalty: "none"`) | columns are linearly dependent; the minimum-norm solution was returned (as scikit-learn) | drop duplicate / constant columns if you need unique coefficients |
| `"ill-conditioned"` | the same three | a first-order bound on the coefficients' relative error exceeds 1e-7, so individual coefficients may be inaccurate; predictions stay reliable. The bound is conservative: columns of very different scales (e.g. 1e6 next to 1) can trigger it even when the coefficients are accurate | rescale or remove nearly collinear columns, or use `Ridge` with a larger `alpha` |
| `"constant-feature"` | `LinearRegression` (and `Ridge` with `alpha: 0`) with an intercept | a column is constant | drop the column |
| `"separation"` | `LogisticRegression` (`penalty: "none"`) | the classes are (quasi-)separated, so the unpenalized coefficients are not well determined | use `penalty: "l2"` |

## Performance

Everything runs synchronously on the calling thread. Least-squares fits (`LinearRegression`, `Ridge`)
use an SVD: time grows linearly with the number of samples `n` and roughly with the cube of the number
of features `p`. Measured on an Apple Silicon Mac, Node 22.23, median of 5 runs (2 runs for
1,000 x 1,000), random dense data:

| Task | n x p | Time |
|---|---|---|
| `LinearRegression` / `Ridge` fit | 10,000 x 20 | 10 ms |
| `LinearRegression` / `Ridge` fit | 100,000 x 50 | 0.53 s |
| `LinearRegression` / `Ridge` fit | 2,000 x 500 | 2.9 s |
| `LinearRegression` / `Ridge` fit | 1,000 x 1,000 | 21 s |
| `LogisticRegression` fit, 2 classes | 10,000 x 20 | 30 ms |
| `LogisticRegression` fit, 3 classes | 10,000 x 20 | 35 ms |
| `LogisticRegression` fit, 3 classes (slowest of 10 random datasets) | 50,000 x 20 | 0.16 s (median 0.14 s) |
| `LogisticRegression` fit, 5 classes | 100,000 x 50 | 1.3 s |
| `StandardScaler` fit / transform | 100,000 x 20 | 24 ms / 72 ms |
| `LogisticRegression` fit, 10 classes (digits, standardized) | 1,797 x 64 | 0.36 s |
| `predict` of one row (`LinearRegression`) | 1 x 20 | 0.5 µs |

In a browser, a fit that takes more than about 100 ms freezes the page; run it in a Web Worker and
send back plain numbers (see the next section for what survives `postMessage`).

## Saving and loading models

Not available in 0.2.x: there is no `toJSON` / `fromJSON`, fitted classes are exported as types only,
and `structuredClone` / `postMessage` / `JSON.stringify` keep the fields but drop the methods.
A supported save / restore API is planned for the next minor version (0.3).

Workarounds until then:

- **Refit where you predict.** `fit` is deterministic: the same data and options give the same model
  (bit-for-bit on the same JavaScript engine), so you can ship the training data and refit on load.
- **Keep the numbers and predict yourself.** Linear models are a few lines of arithmetic. The fitted
  fields have the same meaning as scikit-learn's `coef_`, `intercept_`, `mean_`, `scale_`, `classes_`,
  so this also works with numbers exported from Python:

```ts
import { StandardScaler } from "@r-hashi01/learnts/preprocessing";
import { LogisticRegression } from "@r-hashi01/learnts/linear-model";

const X = [[1, 20], [2, 21], [3, 19], [6, 30], [7, 31], [8, 29]];
const y = ["no", "no", "no", "yes", "yes", "yes"];
const scaler = new StandardScaler().fit(X);
const clf = new LogisticRegression().fit(scaler.transform(X), y);

// Save: plain JSON
const saved = JSON.stringify({
  mean: scaler.mean, scale: scaler.scale, coef: clf.coef, intercept: clf.intercept, classes: clf.classes,
});

// Load and predict, with or without learnts
const m: { mean: number[]; scale: number[]; coef: number[][]; intercept: number[]; classes: string[] } =
  JSON.parse(saved);
function predictProba(row: number[]): number[] {
  const x = row.map((v, j) => (v - m.mean[j]!) / m.scale[j]!);
  const z = m.coef.map((w, k) => m.intercept[k]! + w.reduce((s, wj, j) => s + wj * x[j]!, 0));
  if (z.length === 1) { const p = 1 / (1 + Math.exp(-z[0]!)); return [1 - p, p]; } // 2 classes
  const zmax = Math.max(...z);                                                        // K classes: softmax
  const e = z.map((v) => Math.exp(v - zmax));
  const sum = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / sum);
}
const proba = predictProba([4, 25]);
console.log(m.classes[proba.indexOf(Math.max(...proba))], proba);
```

For `LinearRegression` / `Ridge` the prediction is `intercept + sum_j coef[j] * x[j]`; for
`MinMaxScaler` it is `x[j] * scale[j] + min[j]`. With `withMean: false` / `withStd: false`,
`StandardScaler`'s `mean` / `scale` are `null`; skip that step. Results agree with `predictProba` up
to rounding (about 1e-15), not bit-for-bit.

## Module formats, TypeScript and browsers

**Node, ES modules**: `import { Ridge } from "@r-hashi01/learnts/linear-model"` (Node 18+).

**Node, CommonJS**: the package is ESM-only, but `require` works on Node versions where `require(esm)` is
enabled by default (20.19+, 22.12+, and 23+). Tested on Node 22.23, 23.6, 24.22 and 26.13. On older
Node (for example 18 or 20.6) `require` fails with `ERR_REQUIRE_ESM`; use `await import(...)` instead.
Jest's default CommonJS mode does not use Node's `require(esm)` on Node 22 and fails with "Must use
import to load ES Module": run Jest in its ES module mode (`NODE_OPTIONS=--experimental-vm-modules`
with `.mjs` tests or `"type": "module"`). Jest's own message says Node 24.9+ supports `require` here;
that is not tested.

```js
// example.cjs
const { LinearRegression } = require("@r-hashi01/learnts/linear-model");
const fitted = new LinearRegression().fit([[1], [2], [3]], [2, 4, 6]);
console.log(fitted.predict([[4]]));
```

**TypeScript**: use `"moduleResolution": "bundler"`, `"node16"` or `"nodenext"` (the package has only
`exports`, which `"node10"` / `"node"` does not read). From a CommonJS TypeScript file, `require` of
this package type-checks with `"module": "nodenext"` (TypeScript 5.8+); with `"node16"` TypeScript
rejects it (TS1479), matching the runtime limit above.

**Browsers with a bundler** (Vite, esbuild, webpack, Rollup): import as in Node. The package has no
dependencies, no Node built-ins and `"sideEffects": false`, so only what you import is bundled
(esbuild `--bundle --minify`, then gzip -6, measured on 0.2.0: `LinearRegression` alone about 6.3 KB,
`LogisticRegression` alone about 13 KB, everything about 21 KB).

**Browsers without a bundler**: the files in `dist/` are plain ES modules that import each other by
relative paths, so a `<script type="module">` can load them from any static server or from a CDN
that serves npm files. Pin the version:

```html
<script type="module">
  import { LinearRegression } from "https://cdn.jsdelivr.net/npm/@r-hashi01/learnts@0.2.0/dist/linear-model/index.js";
  // or, self-hosted: copy node_modules/@r-hashi01/learnts/dist to /vendor/learnts/
  // import { LinearRegression } from "/vendor/learnts/linear-model/index.js";
  const fitted = new LinearRegression().fit([[1], [2], [3]], [2, 4, 6]);
  console.log(fitted.predict([[4]]));
</script>
```

## Contents

| Entry point | Exports |
|---|---|
| `@r-hashi01/learnts/preprocessing` | `StandardScaler`, `MinMaxScaler` |
| `@r-hashi01/learnts/model-selection` | `trainTestSplit`, `trainTestSplitIndices` |
| `@r-hashi01/learnts/linear-model` | `LinearRegression`, `Ridge`, `LogisticRegression` |
| `@r-hashi01/learnts/metrics` | `meanSquaredError`, `r2Score`, `accuracyScore`, `precisionScore`, `recallScore`, `f1Score`, `confusionMatrix` |
| `@r-hashi01/learnts` | everything above, plus the error classes `LearntsError`, `ValidationError`, `NumericalError` and the types `MatrixLike`, `VectorLike`, `DenseMatrix`, `Label`, `FitWarning` |

Fitted model types (`FittedLinearRegression`, `FittedLogisticRegression<L>`, `FittedStandardScaler`, ...)
are exported from their entry points as types only; get instances from `fit()`.

## How results are checked

Every release is checked against reference inputs and outputs generated with scikit-learn 1.6.1
(numpy 2.0.2, scipy 1.13.1). In short:

- Scalers and metrics: agree with scikit-learn to about 1e-12 relative.
- `LinearRegression` / `Ridge`: coefficients agree to `max(1e-9, 1e3 * condition number * machine epsilon)`
  relative, i.e. 1e-9 on well-conditioned data.
- `LogisticRegression`: compared with the true optimum of scikit-learn's objective (solved by Newton's
  method), not with scikit-learn's early-stopped default; probabilities within 5e-3 with default
  options and 1e-6 with `tol: 1e-10, maxIter: 10000`.
- Unstable inputs (collinear columns, more columns than rows, huge offsets, separable classes) must
  either return the defined answer within tolerance, or warn, or throw; never a silently wrong number.
- `trainTestSplit`: exactly scikit-learn's indices for integer `randomState`.

The reference data and the full criteria are in [`reference/`](https://github.com/r-hashi01/learnts/tree/main/reference)
(the criteria document, `CRITERIA.md`, is written in Japanese).

## Versioning

learnts follows [Semantic Versioning](https://semver.org/); before 1.0.0, minor versions may contain
breaking changes. Every change, including calls that used to be accepted and now throw, is listed in
[CHANGELOG.md](CHANGELOG.md).
Report problems at [GitHub issues](https://github.com/r-hashi01/learnts/issues).

## Development

```sh
npm install
npm run check   # typecheck, type tests, unit + conformance tests, build, distribution checks
```

## License

BSD-3-Clause. See [LICENSE](LICENSE).

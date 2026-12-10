# learnts

A small, typed, dependency-free TypeScript take on part of scikit-learn: preprocessing, linear models
and metrics. Runs in Node and in browsers, ships as ES modules, and lets you import only what you use.

Not affiliated with the scikit-learn project. Numerical results are checked against a pinned scikit-learn
(see [`reference/`](https://github.com/r-hashi01/learnts/tree/main/reference)).

```sh
npm install @r-hashi01/learnts
```

```ts
import { StandardScaler } from "@r-hashi01/learnts/preprocessing";
import { LogisticRegression } from "@r-hashi01/learnts/linear-model";
import { trainTestSplit } from "@r-hashi01/learnts/model-selection";
import { accuracyScore } from "@r-hashi01/learnts/metrics";

const X = [[5.1, 3.5], [4.9, 3.0], [6.7, 3.1], [6.3, 2.5] /* ... */];
const y = ["setosa", "setosa", "versicolor", "versicolor" /* ... */] as const;

const { XTrain, XTest, yTrain, yTest } = trainTestSplit(X, y, { testSize: 0.25, randomState: 0 });
const scaler = new StandardScaler().fit(XTrain);
const clf = new LogisticRegression({ C: 1 }).fit(scaler.transform(XTrain), yTrain);
const pred = clf.predict(scaler.transform(XTest)); // type: ("setosa" | "versicolor")[]
accuracyScore(yTest, pred);
```

## What is different from scikit-learn

- **Fitting returns a new, fitted object.** `new LinearRegression()` has no `predict`; `fit()` returns a
  `FittedLinearRegression` that does. Calling `predict` on an unfitted model is a compile-time error, and
  fitted models are immutable.
- **Plain arrays in, plain arrays out.** Matrices are `number[][]`, `Float64Array[]`, or a row-major
  `{ rows, cols, data: Float64Array }`. Vectors are `number[]` or any typed array. No numpy needed.
- **Labels keep their type.** A classifier fitted on `"cat" | "dog"` labels predicts `("cat" | "dog")[]`.
  `precisionScore(..., { average: null })` is typed `number[]`; other averages are typed `number`.
- **No silent garbage.** Malformed input throws `ValidationError`; problems with no trustworthy answer
  throw `NumericalError`; recoverable issues (non-convergence, rank deficiency) are listed in
  `fitted.warnings` instead of being printed.
- **camelCase names.** `fit_intercept` -> `fitIntercept`, `train_test_split` -> `trainTestSplit`,
  `coef_` -> `coef`.

## Behaviour that intentionally differs from scikit-learn 1.6.1

Results are checked against scikit-learn 1.6.1 (see [`reference/CRITERIA.md`](https://github.com/r-hashi01/learnts/blob/main/reference/CRITERIA.md)). Where scikit-learn is
silently wrong or permissive, learnts is stricter:

- Hyperparameters are validated in the constructor (`alpha >= 0`, `C > 0`, ...), not at `fit` time.
- `LogisticRegression` is solved with a damped Newton method to the true optimum of scikit-learn's
  objective, not stopped at lbfgs `tol`; probabilities therefore differ from scikit-learn's default
  output by up to ~1e-3 (scikit-learn's own default answer is that far from the optimum). `nIter`
  counts Newton steps.
- `LogisticRegression({ penalty: "none" })` on perfectly separable data throws `NumericalError` (the
  maximum-likelihood estimate does not exist); quasi-separation returns a model with a `"separation"`
  warning. Use the default `penalty: "l2"` for such data.
- `Ridge({ alpha: 0 })` on a singular design returns the minimum-norm least-squares solution with a
  `"rank-deficient"` warning (scikit-learn's Cholesky path returns rounding-dependent coefficients).
- Rank-deficient or ill-conditioned least squares returns scikit-learn's minimum-norm solution with a
  `"rank-deficient"` / `"ill-conditioned"` warning in `fitted.warnings`.
- NaN / Infinity in `sampleWeight`, a zero total weight, duplicate entries in `labels`, and mixed
  string/number labels throw `ValidationError`.
- `null` never means "use the default". An option set to `null`, or an options / hyperparameter object
  that is `null` or not an object, throws `ValidationError`; omit the option instead. (Code ported from
  Python often passes `None`, which in scikit-learn can mean something else, e.g. `penalty=None`.)
- `zeroDivision` has no `"warn"`; the default `0` gives scikit-learn's `"warn"` value without a warning.
- `trainTestSplit` sizes: a number in (0, 1) is a fraction, an integer >= 1 is a count (JavaScript has
  no int/float distinction, so `testSize: 1` means one sample).
- `trainTestSplit` with an integer `randomState` returns exactly the indices scikit-learn 1.6.1 returns
  (numpy's legacy `RandomState` is ported), with or without `stratify`.

v0.1 limits: regression targets are 1-D, `fit` takes no `sampleWeight`, LogisticRegression supports
`penalty: "l2" | "none"` only.

## Contents

| Entry point | Exports |
|---|---|
| `@r-hashi01/learnts/preprocessing` | `StandardScaler`, `MinMaxScaler` |
| `@r-hashi01/learnts/model-selection` | `trainTestSplit`, `trainTestSplitIndices` |
| `@r-hashi01/learnts/linear-model` | `LinearRegression`, `Ridge`, `LogisticRegression` |
| `@r-hashi01/learnts/metrics` | `meanSquaredError`, `r2Score`, `accuracyScore`, `precisionScore`, `recallScore`, `f1Score`, `confusionMatrix` |
| `@r-hashi01/learnts` | everything above |

## Development

```sh
npm install
npm run check   # typecheck, type tests, unit + conformance tests, build, distribution checks
```

## License

BSD-3-Clause. See [LICENSE](LICENSE).

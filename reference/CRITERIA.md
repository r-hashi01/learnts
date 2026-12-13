# learnts の数値の合格の基準

この文書は、learnts の数値の振る舞い（scikit-learn との一致、条件の悪い入力での振る舞い、警告）の合格の基準です。数値を検査する人（the reviewer of the numbers）が書き、`test/conformance/` と `test/stability/` のテストで確かめます。最初の要望にあった誤差の目安（「相対 1e-6 程度」）は出発点で、ここが最終の基準です。プロジェクトの持ち主（the project owner）の判断が要る点は 10 節にまとめ、メンテナ（the maintainer）が取り次ぎます。

コードでの定義は `test/conformance/_support/criteria.ts`（定数）、`linear-checks.ts`、`logistic-checks.ts`、`stability-checks.ts` にあります。この文書とコードが食い違ったら、数値を検査する人がどちらかを直します。

記号: ε = 2^-52（float64 の machine epsilon）、n = 行の数、d = 列の数。

## 1. 共通

- 正解は、バージョンを固定した scikit-learn 1.6.1（numpy 2.0.2、scipy 1.13.1、CPython 3.9.9、`reference/requirements.txt`）で作った入出力の組です（`reference/fixtures/*.json`、生成は `reference/generate.py`）。次の 2 つは sklearn の出力の代わりに、より正確な値を正解にします
  - 有理数（Python の `fractions`）で厳密に解いた値。線形回帰・Ridge の不安定な入力と、スケーラーの不安定な入力で使います。適合の入力では sklearn と厳密解の差は 1e-14 以下でした（`harness.test.ts` で確かめています）
  - LogisticRegression の目的関数の最適点（4 節）
- 浮動小数は JSON にそのまま書いてあり（Python の `repr`、往復で同じ値）、NaN と ±Infinity は `{"$nonfinite": ...}` で書いてあります
- 比べ方は要素ごとの `|actual − expected| ≤ tol` です。tol は「その量を計算する式の条件数」に比例させます。相対誤差だけで比べると 0 に近い出力で破綻し、絶対誤差だけで比べると桁の大きいデータで意味を失うためです。期待値が NaN や ±Infinity のときは、同じ値でなければ不合格です
- 入力の形: `number[][]`、`Float64Array[]`、`DenseMatrix`（と、ベクトルの `number[]`、`Float64Array`、数値ラベルの `Int32Array`）のどれを渡しても、結果はビット単位で同じでなければなりません。入力を書き換えてはいけません。出力は素の `Array` です
- fixture の改ざんの検出: `reference/fixtures/MANIFEST.json` の sha256 と一致すること（`harness.test.ts`）

## 2. 前処理（StandardScaler、MinMaxScaler）

c = max(1e-12, 10·n·ε)（n ≤ 450 では 1e-12）。M_j = 列 j の最大絶対値。

| 量 | 許す誤差 |
|---|---|
| StandardScaler `mean` | c·M_j |
| `variance` | c·(var_j + \|mean_j\|·std_j) + (c·M_j)² |
| `scale` | c·(scale_j + \|mean_j\|) |
| `transform` の各要素 z_ij | c·((\|x_ij\| + \|mean_j\|)/scale_j + \|z_ij\|·(1 + \|mean_j\|/scale_j)) |
| `inverseTransform` | c·(2\|z_ij\|·scale_j + \|mean_j\|·(1 + \|z_ij\|)) |
| MinMaxScaler `dataMin`、`dataMax` | 0（そのままの値） |
| `dataRange`、`scale` | c·\|期待値\| |
| `min` | c·(\|min_j\| + \|dataMin_j·scale_j\|) |
| `transform` | c·(\|x_ij\|·scale_j + \|min_j\| + \|z_ij\|) |
| `inverseTransform` | c·((\|z_ij\| + \|min_j\|)/scale_j + \|x_ij\|) |
| `nSamplesSeen`、`nFeaturesIn` | 一致 |

`withMean`/`withStd` が false のとき sklearn が `None` を返す属性は `null` であること。定数の列は sklearn と同じく scale = 1。

## 3. LinearRegression、Ridge

係数はノルムで比べます。

- tol_F = max(1e-9, 1e3·κ·ε)
- κ: LinearRegression（と Ridge で alpha = 0）は、中心化した計画行列（fitIntercept のとき）の特異値のうち sklearn の打ち切り max(n, d)·ε·σ₁ を超えるものについての σ₁/σ_r。Ridge（alpha > 0）は sqrt((σ₁² + α)/(σ_min² + α))（零空間があれば σ_min = 0）。fixture の `diag.kappa` にあります
- 係数: ‖coef − ref‖₂ ≤ tol_F·‖ref‖₂
- 切片: \|b − b_ref\| ≤ tol_F·(\|b_ref\| + Σ_j\|x̄_j·β_j\|) + ‖x̄‖₂·tol_F·‖β‖₂
- `predict`: 行 i ごとに tol_F·(\|b\| + Σ_j\|x_ij·β_j\| + ‖x_i − x̄‖₂·‖β‖₂)
- `score`（R²）: 100·tol_F·max(1, \|R²\|)
- LinearRegression の `rank` は一致、`singularValues` は max(1e-10, tol_F)·σ₁
- 適合の入力（κ ≤ 22）では警告を返さないこと（`warnings` が空）

最初の目安「相対 1e-6 程度」との違い: 適合の入力（κ ≤ 22）では tol_F = 1e-9 で、目安より厳しくしました。sklearn と厳密解の差は 1e-14 以下なので、後退安定な解き方（QR、SVD、Cholesky のどれでも、κ が小さいので）は余裕をもって通ります。悪条件の入力では κ に比例して緩めます。1e3·κ·ε は列ごとに後退安定な解き方（Householder QR、SVD）が届く精度に 1000 倍の余裕を見たもので、正規方程式（誤差 ~κ²·ε）は κ ≳ 1e5 で届きません。届かない解き方は、警告を出せば 5 節の「warned」で受け入れます。

## 4. LogisticRegression（誤差の決め方は 10 節の 1）

### 何と比べるか

係数ではなく出力（`predictProba`、`predict`、`decisionFunction`）を、sklearn 1.6.1 の目的関数の**最適点**と比べます。

- 目的関数（sklearn 1.6.1、solver lbfgs、`_logistic.py` と `_linear_loss.py` で確認）: f(W, b) = (1/n)·Σ_i loss_i + ‖W‖_F²/(2·C·n)。切片は罰則なし、penalty "none" は C = ∞。2 クラスは 1 本のシグモイド（classes[1] の対数オッズ）、3 クラス以上は多項（softmax、K 本すべてを持つ対称な形）
- 最適点は Newton 法で ‖∇f‖∞ < 1e-12（実測 1e-16 前後）まで解いた点で、sklearn を tol=1e-12 で走らせた結果と、残っている勾配で説明できる範囲で一致することを生成時に確かめています。多項の場合、sklearn の解は Σ_k b_k = 0（penalty none では Σ_k w_k = 0 も）の形になっています
- sklearn の既定（tol = 1e-4）で得られる解は、最適点から確率で最大 6.7e-4 ずれていました（iris）。sklearn の答えをそのまま正解にすると、より正確なソルバーが不利になるため、最適点を正解にします

### 基準

既定のパラメータ（default モード）と、`tol: 1e-10, maxIter: 10000`（tight モード）の 2 回 fit します。

| | default モード | tight モード |
|---|---|---|
| L1 収束 | `converged === true`、`convergence` 警告なし、0 ≤ nIter ≤ maxIter | 同じ |
| L2 確率 | 学習と検証の全行で max\|predictProba − 最適点\| ≤ **5e-3** | ≤ **1e-6** |
| L3 ラベル | 最適点の上位 2 クラスの確率差が 1e-2 を超える行では最適点と同じ | 差が 2e-6 を超える行で同じ |
| L4 停止条件 | 返した係数で ‖∇f‖∞ ≤ tol（1e-4）。sklearn の lbfgs の停止条件（gtol）と同じ意味。ただし確率が最適点から 1e-9 以内なら免除 | ‖∇f‖∞ ≤ 1e-10（同じ免除） |
| decisionFunction | — | 多項は行ごとに中心化して、\|Δ\| ≤ 1e-5·max(1, \|z\|) |

L5（内部の整合）: 行の和が 1（1e-12·K 以内）、各要素が [0, 1]、`predictLogProba` が `decisionFunction` から安定に計算した log-softmax と相対 1e-9 で一致、`predictProba` が softmax(decisionFunction) と 1e-11 で一致、`predict` が確率の argmax、`score` が predict の正解率。`classes` は sklearn と同じ順。`coef` の形は 2 クラスで (1, d)、K クラスで (K, d)。

### 数字の根拠

- 5e-3 は sklearn 自身の既定の解の実測のずれ（最大 6.7e-4）の 7 倍以上です。sklearn の実測では、ずれは停止時の勾配の 3〜12 倍でした。ちょうど tol = 1e-4 で止まるソルバーでも ~1.2e-3 で、5e-3 には 4 倍の余裕があります。`harness.test.ts` で、sklearn の既定の解が L2〜L4 を満たし、ずれの 5 倍が 5e-3 以下であることを確かめています
- 1e-6（tight）は、勾配 1e-10 からの一次の見積もり（実測の比で ~1e-9）に 1000 倍の余裕を見たものです。目的関数を取り違えたソルバー（罰則の尺度が n 倍違う、切片に罰則をかける、多項で 1 クラスを 0 に固定する、など）はここで落ちます
- L4 は、`tol` が sklearn と同じ意味（平均で割った目的関数の勾配の最大絶対値）を持つことを求めます。実装のソルバーが別の停止条件を使うなら、返す前にこの条件を満たすまで反復を続けるか、tol の意味の違いをメンテナとプロジェクトの持ち主で決めてください（10 節）

## 5. 不安定な入力（「黙って誤った値を返さない」の中身）

不安定な入力ごとに、受け入れる結果を次の 4 種類から決めてあります（`stability.json` の `accept`）。

| 結果 | 中身 |
|---|---|
| defined | 定義どおりの答え（厳密解、最小ノルム解、最適点、または sklearn の定めた規則による値）を返す。許す誤差は 2〜4 節の式（κ は悪条件の度合いに応じて大きくなる）。警告は付いても付かなくてもよい |
| warned | 決めたコードの `FitWarning` を返し、そのうえで弱い条件を満たす。最小二乗では、係数と切片が有限で、（罰則つき）残差ノルムが定義どおりの答えの 1.1 倍以内。LogisticRegression では確率が有限で行の和が 1、`converged` が正直 |
| numerical-error | `NumericalError` を投げる |
| validation-error | `ValidationError` を投げる |

すべての場合に共通の禁止: 受け入れていない種類の例外（素の `Error`、`RangeError` など）を投げること。定義どおりの答えが有限なのに NaN や ±Infinity を返すこと。defined の誤差に収まらない値を、警告なしに返すこと。

| case | 入力 | 受け入れる結果 | sklearn 1.6.1 の振る舞い |
|---|---|---|---|
| linreg-wide-no-intercept | 5×10、切片なし | defined（厳密な最小ノルム解、rank 5） | 合格 |
| linreg-wide-intercept | 6×10 | defined（最小ノルム解、rank 5） | 合格 |
| linreg-duplicate-column | 同じ列が 2 本 | defined（重みを等分する最小ノルム解、rank 2） | 合格 |
| linreg-constant-column | 定数の列 | defined（その列の係数 0、rank 2） | 合格 |
| linreg-near-collinear-1e-6 | 列の差が 1e-6（κ ≈ 1.7e6） | defined（tol 3.8e-7）/ warned（ill-conditioned、rank-deficient） | 合格（誤差 8.6e-11） |
| linreg-near-collinear-1e-10 | 列の差が 1e-10（κ ≈ 1.9e10） | defined（tol 4.2e-3）/ warned | 合格（1.9e-6） |
| linreg-large-offset | 列に 1e8 などのオフセット | defined のみ（中心化すれば良条件） | 合格 |
| linreg-huge-scale / tiny-scale | 値が 1e±160（二乗があふれる、消える） | defined / numerical-error | 合格 |
| linreg-single-sample | 1 行 | defined（coef 0、切片 = y、rank 0） | 合格 |
| ridge-wide、ridge-duplicate-column、ridge-large-offset | | defined のみ | 合格 |
| ridge-alpha0-singular | alpha 0 で同じ列 2 本 | defined（最小ノルム解）/ warned / numerical-error | **不合格**（係数が 5e13 倍ずれる） |
| ridge-tiny-alpha-near-collinear | alpha 1e-12、列の差 1e-9 | defined（tol 2.2e-6）/ warned | **不合格**（Cholesky で 2.4e-2 ずれる） |
| ridge-huge-scale | 値が 1e160 | defined / numerical-error | ValueError を投げる |
| logreg-separable-penalty-none | 完全に分離できて罰則なし（最適点がない） | warned（コードは問わない、学習の正解率 1）/ numerical-error | **不合格**（警告なしで収束と報告） |
| logreg-separable-l2、duplicate-column-l2、wide-multinomial-l2、constant-feature、tiny-C（1e-8）、huge-C（1e8） | 罰則つきなので最適点は一つ | defined のみ（4 節の default モード） | 合格 |
| logreg-iris-unscaled-default-maxiter | 標準化しない iris、maxIter 100 | defined / warned（convergence） | warned に当たる |
| logreg-extreme-logits-binary / multinomial | 予測点のロジットが 1e3〜1e4 | defined（加えて predictLogProba が正確。真値が −744 未満なら −Infinity も可。NaN は不可） | — |
| standard-large-offset | 1e9 と −1e12 のオフセット | defined のみ。許す誤差は c·κ_j（κ_j = 1 + \|mean_j\|/scale_j）。一回走査の E[x²] − E[x]² は落ち、二回走査や Welford は通る | 合格 |
| standard-near-constant | ulp 程度の違い | defined（sklearn と同じく scale 1） | 合格 |
| standard-single-sample | 1 行 | defined（var 0、scale 1、transform 0） | 合格 |
| standard-huge-values | ±1e170（分散は Infinity にあふれる） | defined（mean、scale、transform は正しい有限値、variance は Infinity）/ numerical-error | **不合格**（scale = Infinity、列が 0） |
| standard-tiny-values | 1e-170（分散が 0 に消える） | defined / sklearn と同じ値 / numerical-error | sklearn 自身 |
| standard-nan-as-missing、minmax-nan-as-missing | NaN を含む | defined（sklearn と同じく NaN を欠損として無視し、transform で NaN を残す）/ validation-error | — |
| minmax-huge-range | ±1e308（範囲が Infinity にあふれる） | defined（transform は正しい [0, 1] の値）/ numerical-error | **不合格**（列が 0） |
| minmax-ulp-range | 範囲が 10ε 未満 | defined（sklearn と同じく scale = 幅） | 合格 |
| minmax-large-offset | 1e9 のオフセット | defined（許す誤差に sklearn の x·scale + min の丸め 64ε·条件数を含める） | 合格 |
| r2-single-sample | 1 標本 | defined（NaN）/ validation-error | NaN |

太字の 5 件では、sklearn 自身が黙って誤った値を返します（または例外を投げます）。learnts には sklearn より良い振る舞いを求めます。`harness.test.ts` で、sklearn の値がこれらの基準で落ちることを確かめています。

## 6. 不正な入力（ValidationError）

`errors.json` の 59 件では `ValidationError`（`LearntsError` の子）を投げることを求めます。NaN と Infinity（スケーラーは Infinity だけ）、空、列が 0、行の長さがそろわない、X と y の長さが違う、predict で列の数が違う、alpha < 0 や NaN、C ≤ 0、tol < 0、ラベルが 1 種類、ラベルの型が混ざる、featureRange の上下が逆、指標の長さ違いや空、binary で多クラス、posLabel がない、confusionMatrix の labels が y にない、train_test_split の大きさの不正、stratify の不正。sklearn はすべてで例外を投げます。例外はラベルの型が混ざる場合で、sklearn は 0.0 を返しますが、DESIGN.md の「ラベルを混ぜない」に従います。

## 7. 型と配布の要件

| 要件 | 確かめ方 |
|---|---|
| fit 前に predict などを呼ぶと型エラー | `test/conformance/api-types.test.ts` の `@ts-expect-error`（`npx tsc -p tsconfig.json --noEmit` で検査）。全推定器の predict、score、predictProba、predictLogProba、decisionFunction、transform、inverseTransform、coef、intercept、mean、classes |
| fit 済みは別の型で読み取り専用 | 同じファイル（代入、push、fitted 型の fit、Fitted* を値として使う、がすべて型エラー）。実行時は Fitted* を値として export しないこと、fit 前のインスタンスが predict などを持たないこと |
| `number[][]`、readonly の行、`Float64Array[]`、`DenseMatrix`、`Float64Array` と `Int32Array` の y をそのまま渡せる | 型は api-types、実行時は各適合テストの「all input forms give identical results」 |
| ラベルの型が fit から predict へ流れる | api-types（`"spam" \| "ham"`、Float64Array → number） |
| Node で ESM として動く | `package.test.ts`: src から一時ディレクトリにビルドし（リポジトリの dist は使わない）、package.json の `name`（0.1.1 からは `@r-hashi01/learnts`。テストに名前を書き込まず、package.json から読む）で `node_modules/<name>` として置いて、`<name>` が置いたビルドの `dist/index.js` に解決することを確かめ、`<name>` と 4 つのサブパスを `import` し、エンドツーエンドで計算する。`require` は、ES モジュールを require できる Node（`process.features.require_module`、20.19 / 22.12 以降）では読み込めて計算でき、それより古い Node では ERR_REQUIRE_ESM で失敗する（0.2.0 から。0.1.2 までは「require は失敗する」）。型検査とブラウザの束ねも同じ名前で行う |
| ブラウザで動く | 同: esbuild で `platform: "browser"` で束ね（Node の組み込みは解決できない）、Node のグローバルも DOM もない素の realm（`vm.runInNewContext`）で読み込んで計算する。ビルド後の JS と d.ts に Node の組み込み、`require`、`process`、`Buffer`、DOM の参照がないこと |
| 使う部分だけ取り込める | 同: ルートから `accuracyScore` だけを import して束ねた結果に、推定器のコードが入らないこと。package.json が `type: module`、`sideEffects: false`、依存なし、exports の先が存在する |
| 利用者の型検査 | 同: 利用者のプロジェクトを `NodeNext` と `Bundler` の 2 通り、strict、exactOptionalPropertyTypes、`lib: ES2022 + DOM`、`types: []`（@types/node なし）、`skipLibCheck: false` で型検査する |

メンテナの `test-d/api.test-d.ts`（`npm run test:types`）も合わせて通ることを求めます。

## 8. train_test_split（sklearn と同じ添字まで求めるかの決定に依存）

常に求めること: 大きさが sklearn と一致（test は ceil、train は floor、整数は個数）、train と test が重ならず範囲内、同じ randomState で同じ分割、違う seed で違う分割、shuffle: false は sklearn と同じ添字、stratify は各クラスの数が比例の floor と ceil の間、`trainTestSplit` が `trainTestSplitIndices` の行を選ぶこと。

sklearn と同じ添字（numpy の RandomState）まで求めるかどうかは `reference/decisions.json` の `trainTestSplitReproducesSklearnIndices` で切り替えます。null（未決）の間は「the split-index decision is recorded」のテストが落ちます。値を決めるのはメンテナとプロジェクトの持ち主で、テストはそれを記録するだけです。

## 9. 合格の定義

次のすべてを満たすことです。

1. `npx tsc -p tsconfig.json --noEmit` が通る（api-types の型の要件を含む）
2. `npm run test:types` が通る
3. `npx vitest run test/conformance test/stability` がすべて通る（スキップは 8 節の決定によるものだけ）
4. 検査のファイル（fixture、生成スクリプト、テスト、この文書）が、数値を検査する人が置いたときから変わっていない（`reference/inspection.sha256`。`README.md` の手順 1）

## 10. プロジェクトの持ち主の判断が要る点（メンテナへ）

1. LogisticRegression の誤差: default モードで確率 5e-3、tight（tol 1e-10）で 1e-6、比べる相手は sklearn の目的関数の最適点。`tol` は sklearn の lbfgs と同じ意味（‖∇f‖∞ ≤ tol）を持つ、とすること
2. 線形回帰の誤差を、最初の目安の 1e-6 から「max(1e-9, 1e3·κ·ε)」に変えたこと（良条件ではより厳しい）
3. 5 節の太字の 5 件で、sklearn より良い振る舞いを求めること
4. スケーラーの NaN は、sklearn と同じく欠損として扱っても、ValidationError でもよいこと
5. train_test_split の添字を sklearn と同じにするかの決定を `reference/decisions.json` に入れること

## 11. 0.2.0 で足した基準（条件の悪い入力、大きなオフセット、警告の見積もり、収束の報告、極端な大きさ）

0.1.2 の外部のレビューで、条件の悪い入力で係数が警告なしに誤ることが見つかり、0.2.0 の候補のレビューで、列の平均が広がりよりずっと大きい入力でも同じことが起きると分かったので足した基準です。

テストは `test/stability/conditioning.test.ts` と `test/stability/offset.test.ts`、fixture は `reference/conditioning/` です（`generate.py` が `conditioning.json` を、`generate_offset.py` が `offset.json` を作る。最小二乗と Ridge の厳密解は Python の fractions で与えた double の値から解き、最後に 1 回だけ丸める。ロジスティックの最適点は Decimal 90 桁の Newton、分離していないことは LP で確かめる。どちらも 2 回作ってバイト一致）。基準の数は各 fixture の `criteria` にあります。b* は与えた double の値の厳密解、x̄ と ȳ は列と目的変数の厳密な平均です。

### 11.1 最小二乗と Ridge: 警告がなければ係数はこれだけ正確

- `ill-conditioned` も `rank-deficient` も出さないなら、すべての係数 j で `|b_j − b*_j| ≤ 1e-6 · max(|b*_j|, 1e-3 · max_k |b*_k|)`、切片は `|b_0 − b_0*| ≤ 1e-6 · (|ȳ| + Σ_j |x̄_j b*_j|)`。1e-6 は README にある警告のしきい値（係数の相対誤差の 1 次の見積もりが 1e-7 を超えたら警告）の 10 倍。係数ごとに測るのは、列の尺度で重みを付けた誤差では小さい列の係数の誤差が隠れるから
- 警告を出したときは、予測値が厳密な当てはめと `1e-6 · max|y|` 以内
- 入力（`conditioning.json`）: 列の尺度が 1e6 違うほぼ共線な 12 点（切片あり・なし）、同じ点の Ridge（α = r · s_min²、r は 1e-6〜10）、列の尺度の比 1e4〜1e8 × 共線性 1e-3〜1e-7 × ノイズの族（162 件と Ridge 108 件）。単位が違うだけで共線でない 12 件は、警告を出さずに正確であること（何でも警告する直し方を通さない）
- 入力（`offset.json`、大きなオフセット）: 列の平均 / 広がりが大きい入力。中心化で平均を引くと各値が ε · 平均 ほど丸まり、これは解く問題のデータの相対誤差にすると ε · 平均 / 広がり になる。この丸めを見積もりに入れないと、係数が警告なしに 1% 程度誤る
  - 厳密に表せる 7 点: x = 2^k + a · step（違いは下位のビットだけ）、y = 3 x1 − 2 x2 がちょうど成り立つので、厳密な係数は [3, −2]、切片は 0。k = 20、30、40、step = ulp(2^k) · t、t = 1、16、1024 の 9 件と、その Ridge（α = r · s_min²、r = 1e-6、1e-2）18 件
  - 乱数の族: 列 m_j + s_j u_j、|m_j| / s_j = 1e6、1e8、1e10、1e11、1e12、独立かほぼ共線（u_j = 基底 + δ · ノイズ、δ = 1e-2、1e-4）、n = 8、30、120、p = 1〜3、切片とノイズあり。LinearRegression 105 件、Ridge（r = 1e-3、1）70 件

### 11.2 警告のメッセージの見積もりが実際の誤差を下回らない

`ill-conditioned` のメッセージは係数の相対誤差の見積もり（「relative error up to ~X」）を数で述べること。`rank-deficient` のないとき、実際のノルムの相対誤差 `‖b − b*‖₂ / ‖b*‖₂` が `2 · X` 以下であること。`conditioning.json` と `offset.json` の最小二乗と Ridge のすべての入力で確かめる。

### 11.3 しきい値のすぐ上の入力は警告する

オフセットのない、ほぼ共線で小さい係数を持つ入力で、データの相対 ε の丸めに対する係数の 1 次の感度 `ε · (φ‖A‖ + φ‖c‖/‖x‖ + ‖A‖‖r‖ / ((s_min² + α)‖x‖))`（A、c は厳密に中心化したデータ、x は厳密解、r = c − A x、φ = max s/(s² + α)。最小二乗では ε (2κ/cos θ + κ² tan θ) と定数倍の違い）を実装と独立に計算し、それが 1.5e-6〜4e-6 にある LinearRegression 12 件と Ridge 12 件（`offset.json` の band）。README のしきい値 1e-7 の 15〜40 倍なので、`ill-conditioned`（か `rank-deficient`）を出すこと。実際の誤差はこの感度より 2〜3 桁小さいことが多く、11.1 の精度の検査だけではしきい値を 100 倍にしても落ちないので、この形で押さえる。

### 11.4 そのほか

- **数値的な階数は sklearn の rank_ と同じ。** 特異値の比が min(n,p)·ε と max(n,p)·ε の間にある 3 件（打ち切りを min(n,p)·ε·σ₁ にすると落ちる）。rank < p なら `rank-deficient`
- **罰則なしの LogisticRegression も、警告がなければ係数は正確。** 既定のオプションで `ill-conditioned`・`rank-deficient`・`separation`・`convergence` のどれも出さないなら、係数は厳密な最適点と係数ごとに 1e-5（同じ下限つき）、切片は `1e-5 · (|b*| + Σ_j max_i|x_ij| |w*_j|)` 以内。警告を出したときは確率が有限で和が 1（最適点からの目的関数の差は表示だけ）。入力は 2 列が 1e-1〜1e-8 の共線、標準化した κ が 2e1〜2e8 の 21 件（`conditioning.json`。悪条件の警告のしきい値を標準化した κ 1e12 に上げると落ちる）と、列の平均 / 広がりが 1e6〜1e12 の 24 件（`offset.json`）
- **収束の報告が正直。** converged=true で `convergence` 警告がないなら、返した解での sklearn の目的関数の勾配の最大値が tol 以下。反復の上限で止まった fit（同じ入力で maxIter + 1 にすると先へ進む）は収束を主張しない。ちょうど上限の反復で基準を満たして止まったなら主張してよい（主張しなくても落ちない）。2〜4 クラス、tol は 1e-1・1e-4・1e-8、maxIter は 0〜8
- **r2Score と score() の極端な大きさ。** 値を 1e-300〜1e300 倍しても、厳密な R² と 1e-12（score は厳密な当てはめの R² と 1e-9）以内か、NumericalError。yTrue が定数のとき（forceFinite の既定）は、予測が 1 つでも違えば 0、全部同じなら 1（1e-200 では差の 2 乗がアンダーフローし、素朴な計算は 1 を返す）

### 11.5 これまでの版で何が落ちるか

- 0.1.2 と同じ src（fe9c734）: `conditioning.test.ts` の 350 件のうち 73 件（12 点 2 とその Ridge 5、列の尺度の族 40、r2Score 9、score 5、収束の報告 12）
- 0.2.0 の最初の候補（2a3e4c6）: `conditioning.test.ts` はすべて通り、`offset.test.ts` の 547 件のうち 64 件が落ちる（厳密な 7 点 6 とその Ridge 12、乱数の族 27 とその Ridge 19。うち 8 件は 11.2 の見積もりの過小で、メッセージが述べる 1.1e-7〜1.4e-6 に対し実際の相対誤差は 6e-5〜0.5）。7 点の k = 30、t = 1 では係数が [2.967…, −2.010…] で警告なし
- 2a3e4c6 に中心化を 2 回にする直し（1 回目のあと、中心化した列の平均をもう一度引く）を入れた写しでは、両方のファイルの 897 件がすべて通る。その写しで警告のしきい値を 1e-7 から 1e-5 にすると、11.3 の 24 件が落ちる

### 11.6 テストの外で判定のときに測るもの

CommonJS の require は 7 節の `package.test.ts` で見ます（exports の "default" 条件は "import" と並べても置き換えてもよい）。学習前の推定器の実行時の検査（`api-types.test.ts`）は、学習後の API がないこと、または型に出さない predict などが ValidationError（メッセージに fit）を投げることを認めます（値を返したら落ちる）。

次の使い勝手の基準はテストではなく、判定のときに、公開する tarball を空のプロジェクトに入れて別のスクリプトで測ります（基準機は Apple Silicon、Node 22、1 回の慣らしのあと 5 回の中央値）。

- 速さ: 10000×20 の LinearRegression、Ridge、2 クラスと 3 クラスの LogisticRegression の fit が 200 ms 以内。100000×50 の LinearRegression、Ridge と 5 クラスの LogisticRegression が 3 s 以内で、scikit-learn 1.6.1 の既定の 10 倍以内。50000×20 の 3 クラスで乱数の種を 10 個変えた fit の最大が中央値の 3 倍以内。1 行の predict が 50 µs、100 万件の accuracy・f1・confusionMatrix・r2 が 100 ms、StandardScaler の 100000×20 の fit と transform が 200 ms 以内
- 誤用の案内: 公開の 14 の入口すべてで、未知のオプションのキー（snake_case、打ち間違いなど）が ValidationError になり、メッセージにキー名と、あれば camelCase の正しい名前が出る。値が undefined の既知のキーは通る。2 特徴のモデルに 1 次元の X（`predict([1, 2])`）を渡すと ValidationError で、1 行の形（`[[1, 2]]` など）を案内する
- 収束の報告: 上の 11.4 と同じ規則を、速さの測定のすべてのロジスティックの fit と、20000×20 の 3 クラスの maxIter 1〜15 で見る
- 型: `exactOptionalPropertyTypes` の利用者が、すべての入口のすべてのオプションに `T | undefined` の値を渡せる
- CommonJS: Node 22 で require が動くか、`.cts` の型検査がエラーで知らせる

保存と復元は 0.3 の予定で、0.2.0 の判定の外です。

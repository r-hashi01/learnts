# reference/（数値の検査のファイル）

learnts を scikit-learn と厳密解に突き合わせるための、正解の入出力と、それを作る環境と、合格の基準です。数値を検査する人（the reviewer of the numbers）が置き、ライブラリの変更では書き換えません（変えるときは数値を検査する人が `inspection.sha256` ごと置き直します）。基準は [CRITERIA.md](CRITERIA.md) にあります。

| パス | 中身 |
|---|---|
| `requirements.txt` | 固定した Python パッケージ（scikit-learn 1.6.1、numpy 2.0.2、scipy 1.13.1、joblib 1.4.2、threadpoolctl 3.5.0） |
| `.venv/` | その環境（CPython 3.9.9、darwin arm64、OpenBLAS 0.3.27）。git には入れない |
| `generate.py`、`gen/` | fixture の生成スクリプト。バージョンが固定と違うと止まる |
| `fixtures/*.json` | 正解の入出力。`MANIFEST.json` に版と sha256 |
| `conditioning/` | 0.2.0 で足した、条件の悪い入力の厳密解。`generate.py` → `conditioning.json`、`MANIFEST.json`（`test/stability/conditioning.test.ts` が使う）と、`generate_offset.py` → `offset.json`、`offset.MANIFEST.json`（大きなオフセット、しきい値のすぐ上の入力。`test/stability/offset.test.ts` が使う）。基準は CRITERIA.md 11 節。作り直しは `reference/.venv/bin/python -I reference/conditioning/generate.py <出力先>` と `reference/.venv/bin/python -I reference/conditioning/generate_offset.py <出力先>` で、MANIFEST の sha256 が同じになる |
| `decisions.json` | テストが依存する決定（train_test_split の添字を sklearn と同じにするか） |
| `inspection.sha256` | 数値を検査する人が置いたファイルの sha256（書き換えの検出用） |
| `CRITERIA.md` | 合格の基準 |

## 環境を作り直す

```sh
# リポジトリの最上位で
python3 --version                      # 3.9.9（pyenv）。scikit-learn 1.6 系は 3.9 で動く最後の系列
python3 -m venv reference/.venv
reference/.venv/bin/python -m pip install --no-cache-dir -r reference/requirements.txt
reference/.venv/bin/python reference/generate.py
```

生成は決定的です（乱数は固定の seed、2 回生成して MANIFEST が同じになることを確かめています）。生成し直して `fixtures/MANIFEST.json` の sha256 が変わらなければ、手元の fixture は正しいものです。

## 判定の手順

1. 検査のファイルが置いたときのままか確かめる（ライブラリの変更では reference/、test/conformance/、test/stability/ を書き換えない約束）

   ```sh
   # リポジトリの最上位で
   shasum -a 256 -c reference/inspection.sha256
   ```

   同じ一覧の写しを数値を検査する人がリポジトリの外に持っています。判定のときは両方と照合します

2. `reference/decisions.json` の `trainTestSplitReproducesSklearnIndices` が true か false になっているか見る（null ならメンテナに聞く。決めるのはプロジェクトの持ち主）
3. 型と型の要件

   ```sh
   npx tsc -p tsconfig.json --noEmit      # api-types.test.ts の @ts-expect-error を含む
   npm run test:types                     # メンテナの test-d
   ```

4. 突き合わせと不安定な入力（npm のキャッシュが要るときは `--cache "$TMPDIR/npm-cache"`）

   ```sh
   npx vitest run test/conformance test/stability
   ```

   `[stability] <case>: <outcome>` の行で、不安定な入力ごとに learnts がどの結果（defined / warned / numerical-error / validation-error）を取ったかが分かります。`harness.test.ts` は実装に関係なく通るはずのテストです。ここが落ちたら、検査の道具の側の問題です

   `[conditioning]` と `[offset]` の行は、条件の悪い入力ごとの結果の集計です（defined = 警告なしで正確、warned-but-accurate = 警告したが実際は正確、warned-and-inaccurate = 警告して実際にも不正確）

5. 必要なら fixture を作り直して、手元の fixture と同じか確かめる（上の「環境を作り直す」）
6. 合否は CRITERIA.md の 9 節で決める

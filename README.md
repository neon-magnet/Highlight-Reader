# Highlight Reader

英文読解を練習するための、スマホ向け Web アプリです。ビルドは不要で、`index.html` と辞書データ（`dict/`）を静的に配信するだけで動きます。

- **読む**：単語を長押し（PC はダブルクリック）すると、発音記号・和訳・英英定義を表示します。文番号をタップすると、その文の読み上げや、DeepL・Google 翻訳での確認ができます
- **単語帳**：保存した単語の一覧と、まだ覚えていない単語のテスト
- **文章を入れる**：英文の貼り付け、テキストファイルの読み込み、画像からの文字読み取り（Tesseract.js、端末内で処理）

翻訳や辞書の外部APIは使わないので、利用料はかかりません。

## オフライン（PWA）

- ホーム画面に追加すると、アプリのように全画面で開けます
- `sw.js`（サービスワーカー）がアプリ本体を端末に保存するので、オフラインでも開けます。デプロイ時に、ワークフローがコミットの SHA を `__BUILD__` に埋め込みます
- 一度引いた単語の辞書ファイルは自動で保存されます。「文章を入れる」→「辞書をまとめてダウンロード」を押すと、全辞書（約14MB）を保存してオフラインで全単語を引けます
- 辞書を作り直すと `dict/index.json` の `version` が変わり、アプリは古い辞書を自動で入れ替えます

## 辞書データ

`dict/*.json` は次のデータから `tools/build-dict.mjs` で生成しています（ライセンスは `licenses.txt`）。

| 用途 | データ | ライセンス |
|---|---|---|
| 和訳 | [EJDict-hand](https://github.com/kujirahand/EJDict) | CC0 |
| 英英定義・不規則変化 | WordNet 3.0（npm `wndb-with-exceptions`） | WordNet License (Princeton) |
| 発音記号 | [CMUdict](https://github.com/cmusphinx/cmudict) | BSD 2-Clause |

作り直す場合：

```sh
git clone --depth 1 https://github.com/kujirahand/EJDict.git /tmp/EJDict
git clone --depth 1 https://github.com/cmusphinx/cmudict.git /tmp/cmudict
(cd /tmp && npm pack wndb-with-exceptions && mkdir -p wn && tar xzf wndb-with-exceptions-*.tgz -C wn \
  && mkdir -p wn/db && tar xzf wn/package/WNdb-3.0.tar.gz -C wn/db)
node tools/build-dict.mjs --ejdict /tmp/EJDict/src --wordnet /tmp/wn/db/dict \
  --exc /tmp/wn/package/data --cmudict /tmp/cmudict/cmudict.dict --out dict
```

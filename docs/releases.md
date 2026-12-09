# バージョン管理とリリース

配布バージョンは [`plugins/yoroshu/.codex-plugin/plugin.json`](../plugins/yoroshu/.codex-plugin/plugin.json) の `version` で管理します。SemVer に従い、`plugins/yoroshu/` または `.agents/plugins/marketplace.json` を変更する PR で更新します。調査資料や配布チェックの変更だけなら、バージョン更新は不要です。

初回公開版は `0.1.0` です。以後の配布変更には公開済みの版より新しい番号を付けます。`changes` は配布差分があれば版が変わることを検査します。SemVer の大小順は比較しません。`tag` はタグが指すコミットの manifest とタグ名の一致を検査します。

PR の変更をコミットしたあと、対象ブランチの最新状態を取得して、分岐点から PR の先端までのバージョン変更を検査します。既存の CI がないため、現在は以下を手動で実行します。

```bash
git fetch origin main
base_commit=$(git merge-base origin/main HEAD)
node scripts/check-version.mjs changes "$base_commit" HEAD
node --test
```

## 公開候補の導入確認

1. 公開候補だけを含む Git チェックアウトで、コミット SHA と manifest の版を控えます。既存テストと、隔離したプロファイルでのローカル導入・キャッシュ照合・両 Skill の検出と解除を確認します。

   ```bash
   git rev-parse HEAD
   node --test
   YOROSHU_TEST_REAL_CLI=1 node --test tests/codex-sessions.test.mjs tests/plugin-install.test.mjs
   ```

2. 候補に `v0.1.0` のローカルタグを付けたら、`node scripts/check-version.mjs tag v0.1.0` で manifest の版との一致を確認します。起動・利用を手動で確認する場合は、専用の Codex プロファイルで README の [導入](../README.md#導入) と [利用](../README.md#利用) の手順を実行します。実モデルの確認には別途 Codex の認証が必要です。
3. 結果と候補 SHA、版、OS・CLI 版を記録します。共有する記録は [機密情報の取り扱い](../README.md#機密情報の取り扱い) に従って点検します。GitHub からの取得経路は、タグが取得できるようになってから [認証なしの手順](#公開直後の認証なし導入解除確認) で確認します。

## Git タグと GitHub Release の作成

1. 配布するコミットを選び、対象コミットの manifest と検証結果を確認します。タグは manifest の `version` に `v` を付けた名前にします。
2. GitHub に同名タグがあれば、そのタグの対象と配布内容を確認します。配布済みタグの付け替えは行わず、変更には新しいバージョンを付けます。
3. 選んだコミットの SHA を `release_commit` に設定し、ローカルで注釈付きタグを作ります。タグが指すコミットの manifest を検査し、成功した場合にタグを push します。

   ```bash
   release_tag=v0.1.0
   git tag -a "$release_tag" "$release_commit" -m "Yoroshu $release_tag" &&
     node scripts/check-version.mjs tag "$release_tag" &&
     git push origin "refs/tags/$release_tag"
   ```

4. GitHub の **Releases** で、その既存タグを選び、利用者向けの変更内容と更新手順を書きます。タグから配布元のコミットをたどれます。検証版は **Set as a pre-release** を選びます。内容を確認して、公開する場合に **Publish release** を実行します。

## 公開直後の認証なし導入・解除確認

GitHub に未ログインで認証情報と Git の設定を持たない専用の環境で、以下を実行します。`expected_commit` には公開対象として確定したコミット SHA を設定します。Codex のモデルを使う確認には別途 Codex の認証が必要です。

```bash
(
  set -e
  : "${expected_commit:?公開コミットの SHA を設定してください}"
  trial_dir=$(mktemp -d)
  export CODEX_HOME="$trial_dir/codex"
  export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_COUNT=0
  export GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=/bin/false
  unset GH_TOKEN GITHUB_TOKEN GIT_CONFIG_PARAMETERS
  mkdir "$CODEX_HOME"
  git clone --branch v0.1.0 --single-branch https://github.com/sigsigsigma/Yoroshu.git "$trial_dir/source"
  test "$(git -C "$trial_dir/source" rev-parse HEAD)" = "$expected_commit"
  (cd "$trial_dir/source" && node scripts/check-version.mjs tag v0.1.0)
  codex plugin marketplace add sigsigsigma/Yoroshu --ref v0.1.0
  codex plugin add yoroshu@yoroshu-local --json > "$trial_dir/install.json"
  installed_path=$(node -e 'const p = require(process.argv[1]); if (p.pluginId !== "yoroshu@yoroshu-local" || p.version !== "0.1.0" || !p.installedPath) process.exit(1); console.log(p.installedPath)' "$trial_dir/install.json")
  diff -r "$trial_dir/source/plugins/yoroshu" "$installed_path"
  printf '確認に使う CODEX_HOME=%s\n' "$CODEX_HOME"
)
```

表示された `CODEX_HOME` を指定した新規セッションで両 Skill を確認します。同じ環境で [解除](../README.md#解除) を実行し、さらに新しいセッションで両 Skill が消えたことを確認します。結果と対象 SHA を記録します。公開前の候補確認は [公開候補の導入確認](#公開候補の導入確認) に従います。

## 初回公開のリリースノート

公開時の案内は [CHANGELOG](../CHANGELOG.md#010) を参照してください。知見に関する未検証事項は [README](../README.md#知見に関する既知の制約) に記載しています。

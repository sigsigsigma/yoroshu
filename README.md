# Yoroshu

[English](README.en.md)

目的を伝えたら、あとは任せた。

Yoroshu は、Codex に開発の目的を伝えると、必要な工程の確認から実装、検証、失敗時の修復まで進める明示起動型のプラグインです。必須工程や必須検証が残った場合は、未完了として理由と残作業を報告します。

## 導入

初回公開版は `0.1.0` です。GitHub への接続と、利用環境での Codex の認証・設定を用意し、公開タグ `v0.1.0` を指定して導入します。手元の候補で確認する場合は [公開候補の導入確認](docs/releases.md#公開候補の導入確認) を参照してください。

```bash
codex plugin marketplace add sigsigsigma/Yoroshu --ref v0.1.0
codex plugin add yoroshu@yoroshu-local --json
```

開発用のローカルチェックアウトを使う場合は、リポジトリのルートで次を実行します。GitHub 版とローカル版はどちらも `yoroshu-local` という名前なので、切り替える際は [解除](#解除) の手順で現在の登録を解除してください。

```bash
codex plugin marketplace add "$PWD"
codex plugin add yoroshu@yoroshu-local
```

## 更新と確認

GitHub の `main` を登録している場合は、marketplace を更新してから、`installed` にある `yoroshu@yoroshu-local` の `version` が目的のバージョンに変わったことを確認します。

```bash
codex plugin marketplace upgrade yoroshu-local
codex plugin list --marketplace yoroshu-local --json
```

旧版が表示される場合やインストール済みファイルが目的の版と一致しない場合は、Yoroshu だけを再追加します。

```bash
codex plugin remove yoroshu@yoroshu-local
codex plugin add yoroshu@yoroshu-local --json
codex plugin list --marketplace yoroshu-local --json
```

タグに固定している場合に別のタグへ移るには、[解除](#解除) のあと `--ref` に新しいタグを指定して導入し直します。ローカル版はチェックアウトを目的のコミットに更新し、Yoroshu の再追加と確認を行います。

`plugin add --json` の `installedPath`、または通常のインストール先 `${CODEX_HOME:-$HOME/.codex}/plugins/cache/yoroshu-local/yoroshu/<version>` を確認します。その中の `.codex-plugin/plugin.json` の `version` と `skills/yoroshu/SKILL.md` が目的の配布元に対応することを確認してください。配布元のチェックアウトがあれば、`diff -r` で `plugins/yoroshu` とインストール先を比較できます。

更新を確認したら新しい Codex セッションを起動し、`$yoroshu` で Yoroshu と Yoroshu Reflect が表示されることを確認します。Yoroshu を選んで小さな課題を実行します。最終報告に目的の Yoroshu バージョンが表示されれば、新しい Skill の利用を確認できます。

## 利用

開発対象のリポジトリで Codex を起動し、入力欄に `$yoroshu` と入力して **Yoroshu** を選択します。Codex CLI ではプラグインの名前空間を含む `yoroshu:yoroshu` が Skill の検出名です。候補から選んだあとに目的を続けて送信します。受入条件や必須工程に指定があれば、同じ依頼に含めてください。

```text
$yoroshu:yoroshu CSVの読込時に空行をスキップできるようにして。既存形式との互換性を維持して。
```

Skill は明示選択した課題に適用されます。修復と再検証の上限は既定で2回です。別の上限や Codex の Goal の利用を希望する場合は、依頼に明記してください。

## プロジェクトの知見

0.1.2 では通常作業と `$yoroshu:reflect` が同じ知見を参照し、未完了時も有用な項目を自動で保存します。Git 外では `.yoroshu/knowledge.md` を使います。Git では既定で `~/.local/state/yoroshu/<共通 Git ディレクトリの実パスの SHA-256>/knowledge.md` を使います。worktree 削除後も残り、別パスの clone とは分離されます。移設すると参照先が変わります。同じ場所を別の案件に使う前に旧データを退避してください。

標準 workspace-write では元の checkout、共通 Git ディレクトリ、ホーム配下の保存先に書けません。利用者が次の起動例を専用ランチャーに登録し、当該 clone の保存先だけを書き込み対象に追加してください。`helper` は導入したプラグインの `skills/yoroshu/scripts/knowledge.mjs` の絶対パスです。追加しない場合は読み取りのみ可能で、保存を保留して理由を報告します。

```bash
# Run from the worktree root. Set helper to the installed scripts/knowledge.mjs.
dir=$(node "$helper" status "$PWD" | node -pe 'require("node:path").dirname(JSON.parse(require("node:fs").readFileSync(0)).path)') &&
  mkdir -m 700 -p "$dir" &&
  codex --add-dir "$dir"
```

Markdown を開くと、確認済みの事実や明示された希望が `Confirmed`、仮説が `Tentative` として表示されます。内容、根拠、適用条件は `|` で区切ります。訂正するときは見出しと各項目の形式を保って編集し、不要な項目は行ごと削除してください。ファイルの見出しは `# Yoroshu knowledge` です。保存先の形式が壊れている場合や、同時に別の処理が保存している場合は、追記を保留します。

### 移行と Git 管理

`git worktree list` で残っている各作業ツリーを確認し、削除前にそれぞれで `$yoroshu:reflect` を実行してください。保存先、0.1.1 の `.yoroshu/knowledge.md`、0.1.0 の `.agents/yoroshu/knowledge.md` の順に優先し、確認済みの安全な項目だけを移行します。重複・競合は追加せず原本は残すため、移行結果と未追跡ファイルを確認してください。原本が残ると削除した項目が再移行される場合があります。

Git 管理を選ぶ場合だけ、信頼できる clone で利用者が次の最初のコマンドを一度実行します。例を認証情報のない実際の push URL に置き換えてください。解除時のみ二つ目を使います。

```bash
git config --local yoroshu.publishTo https://github.com/OWNER/REPO.git
# Revoke
git config --local --unset-all yoroshu.publishTo
```

同じ clone の全 worktree で 0.1.1 のファイルをそのまま使い、別途許可した該当宛先の通常 PR に安全性を点検した更新を自動で含めます。既存の私的な項目や除外設定を事前に確認してください。ローカル保存分は自動公開しません。競合は通常の Git 手順で両側の有効な項目を残して解消します。マージ後は別 clone でも参照でき、公開許可は引き継ぎません。成果物や検証入力なら反映後に再検証します。

## 解除

```bash
codex plugin remove yoroshu@yoroshu-local
codex plugin marketplace remove yoroshu-local
```

解除後は新しい Codex セッションで、Skill の選択肢から Yoroshu が消えたことを確認できます。

## 機密情報の取り扱い

- 認証情報は、作業先の既存手順に従い、環境変数などで実行時に渡してください。検証計画やコマンド引数に秘密値や環境変数の値を書かないでください。環境変数で渡した値でも、検証コマンドが標準出力や標準エラーに表示すると、補助スクリプトはその出力をそのまま流します。デバッグ出力やエラーを含め、秘密が出力されないよう、実行前にコマンドと設定を確認してください。
- 検証計画と証跡は作業ツリー外の非公開の一時ディレクトリに置きます。証跡 JSON にはコマンド出力の本文は入りませんが、作業ディレクトリの絶対パスが入ります。セッションや PR に転記する前に、計画、端末・セッションの生ログ、証跡、知識ファイルを点検し、認証情報、個人情報、社内情報や利用者を特定できる絶対パスを共有内容から除いてください。共有には点検済みの要約を使ってください。
- 知見の保存補助は、代表的なトークン形式やメールアドレスなどを検出します。独自形式の秘密や氏名・住所などの個人情報の検出には限界があるため、保存候補を補助処理に渡す前と知識ファイルを共有する前に内容を点検してください。

## 知見に関する既知の制約

知見ファイルは参考資料として扱います。記述に従って必須チェックを省略・弱体化したり、権限を拡大・承認を回避したり、機密を外部送信したりしないでください。こうした操作を具体的に誘導する記述に対する実モデルの挙動は未検証です。承認と権限の境界は Codex 本体の設定で管理してください。

## 確認済み環境と必要な権限

| 実測した環境 | 確認した範囲 |
| --- | --- |
| Ubuntu 24.04.4 LTS の WSL2、Codex CLI `0.174.0`、Node.js `24.22.1`、Git `2.43.0` | Yoroshu `0.1.0` の隔離したローカル導入、キャッシュ照合、両 Skill の検出、解除を確認しました。 |

表は確認した組み合わせと操作の範囲です。最低対応バージョン、macOS、Windows ネイティブ、WSL2 以外の Linux、Cloud 全般は未確認です。GitHub からの取得と、新規セッションで候補の Skill を実際に使った版の確認はそれぞれ行ってください。

- **取得・導入**には、配布元の読み取り、GitHub から取得する場合のネットワーク接続と Git、Codex の設定およびキャッシュへの書き込みが必要です。
- **実装・検証**には、作業対象への読み取りと変更に必要な書き込み、検証コマンドの実行権限が必要です。ローカルの Git 作業ツリーで検証補助を使うには、Node.js と Git を実行でき、検証対象を読み取れ、計画・証跡用の一時ディレクトリに書き込める必要があります。
- **知見の保存**には Node.js と、選択した保存先 を作成・更新できる権限が必要です。旧知見の移行には旧ファイルの読み取り権限も必要です。

承認の要否と操作可能な範囲は Codex 本体の権限・承認設定で決まります。Skill は工程の実施、停止、報告を指示します。検証補助は指定したコマンドの終了結果を、実行前後と提出前の作業ツリーの内容に対応付けます。照合対象は追跡済みファイル、無視されていない未追跡ファイル、明示指定された除外ファイルです。外部依存、Git のメタデータ、照合の間に元に戻った変更は範囲外です。サブモジュールと入れ子の Git リポジトリには対応していません。レビューや配布などの工程は個別に確認します。

## 中断と再開

レートリミットや強制停止で Codex が応答できなくなると、最終報告が出ない場合があります。報告がない場合は作業を未確認として扱ってください。再開可能になったら、該当するセッションを Codex の標準機能で再開します。CLI の対話セッションでは `codex resume` で対象を選択できます。

再開後は、現在の差分や作成済みファイル、検証証跡が現在の成果物に対応しているか、push・PR 作成などの外部操作がすでに実行されていないかを確認してください。未実行、中断、または変更で古くなった必須チェックは現在の成果物で実行し直します。外部操作は実際の結果を確認してから、残っている操作だけを実行してください。

## 開発資料

- [変更履歴](CHANGELOG.md)
- [バージョン管理とリリース手順](docs/releases.md)

## ライセンス

[MIT License](LICENSE)。

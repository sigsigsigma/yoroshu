# Yoroshu

[日本語](README.md)

Yoroshu is an explicitly invoked Codex plugin for software development. Give it an objective and it carries the work through implementation, required checks, and repairs. The final report identifies any required step or check that remains incomplete and explains why.

## Install and update

The initial release is `0.1.0`. Set up Codex authentication and GitHub access, then install from the published tag. To try a local release candidate, see the [release testing procedure](docs/releases.md#公開候補の導入確認).

```bash
codex plugin marketplace add sigsigsigma/Yoroshu --ref v0.1.0
codex plugin add yoroshu@yoroshu-local --json
```

To install from a local checkout, run the following from the repository root. Both sources use the `yoroshu-local` marketplace name. Remove the existing registration before switching sources.

```bash
codex plugin marketplace add "$PWD"
codex plugin add yoroshu@yoroshu-local
```

For a marketplace registered from GitHub's `main` branch, run `codex plugin marketplace upgrade yoroshu-local`. For a tag-pinned install, remove the old registration and reinstall with the desired tag. For a local install, update the source checkout and reinstall the plugin. Use `codex plugin list --marketplace yoroshu-local --json` to check the installed version. For a content check, compare the directory at `installedPath` from `codex plugin add --json` against the source `plugins/yoroshu` directory.

## Use

Start a fresh Codex session in the project, type `$yoroshu`, and select **Yoroshu**. Then describe the objective and any acceptance criteria or mandatory steps.

```text
$yoroshu:yoroshu Skip blank lines when reading CSV files. Preserve compatibility with the existing format.
```

The default limit is two rounds of repair and retesting after verification failures. Specify a different limit or request a native Codex Goal in your prompt if needed. The final report includes the version of the installed Skill used for the task.

## Project knowledge

In 0.1.2 normal tasks and `$yoroshu:reflect` automatically consult and save useful findings even after incomplete work. Outside Git the file is `.yoroshu/knowledge.md`. A conventional clone stores local entries in the primary checkout’s `.yoroshu/local/knowledge.md`. Upgrading from 0.1.1 needs no setup in that checkout. On first save the helper creates a private directory with its own `.gitignore`. It defers writes to tracked or unprotected files and preserves existing ignore rules. Check older files before staging broadly.

Linked worktrees read the same store. If the primary checkout is read-only, saves are deferred without leaving a temporary copy. Work in the primary checkout or opt into Git below. Only if you authorize CLI writes to this specific directory, verify its actual path after first save and save a function like this once in your personal shell profile. Use `codex_myproject` in that clone’s worktrees. This does not configure the desktop app.

```bash
codex_myproject() {
  codex --add-dir "$HOME/projects/myproject/.yoroshu/local" "$@"
}
```

Knowledge survives linked worktree removal. Back it up before removing the primary checkout or cleaning ignored files with commands like `git clean -x`. Repositories without a conventional primary checkout (such as bare repositories) use `~/.local/state/yoroshu/<SHA-256 of canonical Git common directory path>/knowledge.md` and defer writes without access.

The Markdown file starts with `# Yoroshu knowledge`. Entries use `Confirmed` for verified facts or explicit preferences and `Tentative` for inferences. The note, its basis, and its scope are separated by `|`. Keep the format when editing entries and remove a whole line to delete an entry. A malformed destination or concurrent update defers the write.

### Migration and Git management

Before removing remaining worktrees, use `git worktree list` and run `$yoroshu:reflect` in each. Priority is destination, 0.1.1 `.yoroshu/knowledge.md`, then 0.1.0 `.agents/yoroshu/knowledge.md`. Only screened entries migrate. Duplicates and conflicts are skipped. Check results and untracked originals, which remain intact and can repopulate deleted entries.

To opt into Git, the user runs the first command once in a trusted clone with the actual credential-free push URL. Use the second only to revoke.

```bash
git config --local yoroshu.publishTo https://github.com/OWNER/REPO.git
# Revoke
git config --local --unset-all yoroshu.publishTo
```

All linked worktrees then use the 0.1.1 file directly. Check existing private content and exclusions first. Screened updates automatically join independently authorized ordinary PRs to that destination. Local store history stays private. Resolve conflicts with normal Git tools retaining valid entries from both sides. Other clones can read merged knowledge without inheriting publication consent. Reverify after updates to deliverables or check inputs.

## Permissions and sensitive information

- Installation requires read access to the source and write access to the Codex configuration and cache. Installing from GitHub also requires Git and network access.
- Local Git verification uses Node.js and Git and needs a private temporary directory outside the worktree for the plan and evidence. Supply credentials at runtime using the project's established method. Examine command output, evidence, and knowledge before sharing so secrets, personal information, and identifying absolute paths stay private.
- Saving knowledge requires Node.js and write access to the selected store. Migration also requires read access to the old file. The helper detects common credential formats and email addresses. Review candidates and migration entries for private information that automated detection can miss.
- Treat all entries as reference material. The current request, repository guidance, source code, and verification evidence take precedence. Use Codex's own permissions and approval controls.

## Uninstall

```bash
codex plugin remove yoroshu@yoroshu-local
codex plugin marketplace remove yoroshu-local
```

Start a new session to confirm that both Skills are gone. If a task is interrupted, resume the session when possible and check completed work, evidence and any GitHub operations before retrying.

See the [changelog](CHANGELOG.md), [release procedure](docs/releases.md), and [MIT license](LICENSE).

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

Starting with Yoroshu 0.1.1, both Skills store knowledge in `.yoroshu/knowledge.md` at the project root. Yoroshu looks up relevant entries at the start of a task and reflects on reusable findings at the end, including after failed or incomplete work. The file is created when there is something to save. Use `$yoroshu:reflect` for a standalone reflection with the same storage and migration rules. If the destination is read-only, Yoroshu defers the save and reports the path and reason separately from the task result.

The Markdown file starts with `# Yoroshu knowledge`. Entries use `Confirmed` for verified facts or explicit preferences and `Tentative` for inferences. The note, its basis, and its scope are separated by `|`. Keep the format when editing entries and remove a whole line to delete an entry. A malformed destination or concurrent update defers the write.

### Migrating from 0.1.0

Yoroshu can read useful entries from the old `.agents/yoroshu/knowledge.md` at the start of a task. During reflection it reviews legacy entries and adds eligible ones to the new file. The original file is preserved. A note with equivalent text is skipped as a duplicate. When notes on the same topic differ, the entry in the new file takes precedence. An unreadable or malformed legacy file still allows fresh entries to be saved to the new file.

Entries deleted from the new file may be imported again while the old file is at its original path. To stop using it as a source, archive it elsewhere.

### Git and reuse across sessions

Knowledge stays local unless you explicitly authorize a commit or external transfer. To avoid staging the untracked directory by accident, add `/.yoroshu/` to the repository's Git exclude file, which you can locate with `git rev-parse --git-path info/exclude`. Keep an existing exclusion for `/.agents/yoroshu/knowledge.md` if you retain the legacy file locally.

A new session needs access to the same knowledge file. A separate clone or cloud environment needs a copy through a transfer you authorize. Check for sensitive or personal information before sharing. If knowledge is an authorized deliverable or check input, verify the final state after any update.

## Permissions and sensitive information

- Installation requires read access to the source and write access to the Codex configuration and cache. Installing from GitHub also requires Git and network access.
- Local Git verification uses Node.js and Git and needs a private temporary directory outside the worktree for the plan and evidence. Supply credentials at runtime using the project's established method. Examine command output, evidence, and knowledge before sharing so secrets, personal information, and identifying absolute paths stay private.
- Saving knowledge requires Node.js and write access to `.yoroshu/`. Migration also requires read access to the old file. The helper detects common credential formats and email addresses. Review candidates and migration entries for private information that automated detection can miss.
- Treat all entries as reference material. The current request, repository guidance, source code, and verification evidence take precedence. Use Codex's own permissions and approval controls.

## Uninstall

```bash
codex plugin remove yoroshu@yoroshu-local
codex plugin marketplace remove yoroshu-local
```

Start a new session to confirm that both Skills are gone. If a task is interrupted, resume the session when possible and check completed work, evidence and any GitHub operations before retrying.

See the [changelog](CHANGELOG.md), [release procedure](docs/releases.md), and [MIT license](LICENSE).

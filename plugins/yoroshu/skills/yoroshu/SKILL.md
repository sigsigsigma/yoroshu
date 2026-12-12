---
name: yoroshu
description: Explicitly invoked development workflow for carrying a user's objective through planning, implementation, verification, and bounded repair.
---

# Yoroshu

Use this workflow only when the user explicitly invokes Yoroshu for the task. Follow the user's instructions, applicable repository guidance (including AGENTS.md), and Codex's permission and approval controls. Preserve existing user changes. Stay within the authorized scope for external publication and destructive operations.

At the start, use the path of the installed `SKILL.md` loaded for this invocation. From its containing directory, read `../../.codex-plugin/plugin.json` and record its `version` string for the final report. If the installed Skill path or manifest version cannot be determined, record `unknown`. Never infer the version from a cache directory name, another installation, or the repository being worked on. This lookup is read-only and requires no user action.

1. Inspect the project and the existing changes. Identify the objective, acceptance criteria, required steps and their order, and required verification commands, using the user's request and the project's documented checks. Read [the project knowledge procedure](knowledge.md) and look up relevant entries before implementation. Plan in proportion to the task. Resolve routine implementation choices from the available evidence and keep working. Ask only when a material requirement conflicts, a consequential decision needs the user, or an action requires authorization.
2. Implement the requested change and carry out each required step. A passing test alone does not establish that a required step, such as packaging or review, was performed. Complete any missing required step that you can still perform.
3. Run the required checks and inspect their actual results. For local Git work, use `scripts/verify.mjs` relative to this installed Skill to record results and compare them with the final worktree. Create a private temporary directory outside the worktree (for example, with `mktemp -d`) and put a JSON plan there. Include every required check. The plan has this shape:

   ```json
   {
     "repo": "/absolute/path/to/git-worktree",
     "include": ["ignored/path/to/deliverable"],
     "checks": [{"id": "tests", "cwd": ".", "argv": ["node", "--test"]}]
   }
   ```

   Use unique check IDs, Git-root-relative working directories and exact argument arrays. Omit `include` when no ignored file belongs to the deliverable or the verification inputs. Keep literal secrets and environment values out of the plan and command arguments. Use the project's existing way of supplying credentials at runtime. Check that commands keep sensitive values out of stdout and stderr, including values supplied through the environment, debug traces, and error output.

   - For each check, run `node /path/to/verify.mjs run PLAN CHECK_ID` serially. The helper runs the command in the current permission context, passes stdout and stderr through unchanged, and records its actual termination and the worktree fingerprints before and after execution. Result JSON contains the absolute working directory and omits the command output. Before sharing any plan, raw log, evidence, or knowledge file in the session or a PR, inspect it for secrets, personal or confidential information, and identifying absolute paths. Share only the necessary, sanitized details.
   - After packaging, review fixes and other changes, run `node /path/to/verify.mjs check PLAN` against the final worktree before submission or reporting. The per-check states are `passed`, `failed` and `unverified`. Exit 0 means every required check passed, 1 means at least one failed with no unverified checks, and 2 means verification is incomplete. Rerun stale checks through the helper and check again. Keep the plan aligned with the task's required checks when commands change.
   - The fingerprint covers working contents for tracked and non-ignored untracked paths, plus explicitly included ignored files. It includes existence, executable bits and symlink destinations as stored in the link. The helper needs Node.js and Git. It does not observe external dependencies, Git metadata, ignored files outside `include`, or changes that were reverted before the next fingerprint. Submodules and nested Git repositories are unsupported.

   For work outside the helper's scope, associate each check with the deliverable it covered and rerun affected checks on the final state. If required verification cannot run or the required final comparison cannot establish a result, report it as unverified. Handle tasks with no required checks explicitly without treating an empty plan as a pass. Users do not need to construct the plan or run the helper.
4. When a check fails, inspect the failure and diagnose the cause. Make a targeted repair and rerun the failed check and any other affected required checks. Use at most two repair-and-retest rounds per task after verification failures, or the limit explicitly set by the user. Preserve the acceptance criteria and the strength of the tests. When a required check cannot run, resolve recoverable prerequisites within scope. Treat alternatives as supplementary evidence unless the requirements allow a substitute. If the limit is reached with checks still failing, or required work is blocked by a missing prerequisite, denied approval, environment constraint, or usage limit, finish any independent authorized work and report what remains.

Before preparing a PR commit (including a local-only PR commit) or final reporting, reflect and handle knowledge at the selected destination using the shared procedure, including when work is incomplete or legacy knowledge needs migration. Then perform the final verification comparison and rerun any stale checks. Follow the shared procedure for standing Git authorization and submission. Report the knowledge outcome separately from task completion.

Use a native Codex Goal only if the user explicitly specifies its use and the capability is available. Determine completion from the deliverables and their verification regardless of the Goal state.

Before reporting completion, review the final deliverables against every required step and check. Report the Yoroshu version recorded at the start, the deliverables, required steps performed, verification commands and observed results, and any remaining work and its cause. Mark the task incomplete if a required step is missing or a required check is unrun, failed, unknown, or no longer covers the final state. Name any permission, prerequisite, or external change needed to resume.

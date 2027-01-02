# Development Rules

## Conversational Style

- Keep answers short and concise
- No emojis in commits, issues, PR comments, or code
- No fluff or cheerful filler text (e.g., "Thanks @user" not "Thanks so much @user!")
- Technical prose only, be direct
- Use concise, clear, simple language. Define unavoidable jargon before using it.
- Explain non-trivial designs and problems as: problem, concrete example or short trace, then solution. State why the solution is necessary and distinguish it from optional complexity.
- Prefer concrete behavior and small illustrations over abstract summaries, dense terminology, or unexplained lists of changes.
- When the user asks a question, answer it first before making edits or running implementation commands.
- When responding to user feedback or an analysis, explicitly say whether you agree or disagree before saying what you changed.

## Engineering Doctrine

- Goal: keep Bloodborne faster, more concise, and more token-efficient than vanilla Pi.
- Reject workarounds; take the hard, right fix and fix root causes.
- Treat caching, timeouts, limits, and caps as crutches until the underlying code path is fast. Distinguish performance crutches from genuine security or protocol bounds (for example, Hunt Mode VM isolation or external API payload limits).
- Push hot paths and scaling bottlenecks to the limits of physics: compute the hardware bound first (memory/disk bandwidth, CPU cycles, core count, 8.33 ms 120 Hz frame budget, token budget), iterate until near it, and keep only measured gains.
- Keep cold bugfixes simple.

## Code Quality

- Read files in full before wide-ranging changes, before editing files you have not fully inspected, and when asked to investigate or audit. Do not rely on search snippets for broad changes.
- Before recommending a fix design, check how sibling implementations (other adapters, providers, commands) handle the same concern, and follow that pattern. If you deviate, say why.
- No runtime checks of values whose types the compiler already guarantees. Validate only at decided trust boundaries (wire input, files, schema-checked arguments).
- Never compare values by serializing them: it allocates on every comparison, also when nothing changed. Compare field by field.
- Inline single-line helpers that have only one call site.
- Always ask before removing functionality or code that appears intentional.
- Do not preserve backward compatibility unless the user asks for it.

The rules for the program itself are in [blood/AGENTS.md](blood/AGENTS.md).

## Reviews

- When reviewers (subagents or other sessions) report while others are still reviewing, do not summarize or relay their findings piecemeal. Wait until every report is in, then give one report that covers all of them.

## Commands

- After code changes (not docs), in `blood/`: `blood check` and `blood test`. Fix all errors before committing.
- For the terminal interface, startup or a release: `scripts/verify-native.sh`, which is what CI runs.
- If you create or modify a test file, run it and iterate on test or implementation until it passes.
- No real provider APIs, keys, or paid tokens in tests.
- When regressions tests for fixing a github issue, add a comment with the github issue number next to the test.
- For ad-hoc scripts, `write` them to a temp file (e.g. `/tmp`), run, edit if needed, remove when done. Don't embed multi-line scripts in `bash` commands.
- Never commit unless the user asks.

## Git

Multiple pi sessions may be running in this cwd at the same time, each modifying different files. Git operations that touch unstaged, staged, or untracked files outside your own changes will stomp on other sessions' work. Follow these rules:

Committing:

- Only commit files YOU changed in THIS session.
- Stage explicit paths (`git add <path1> <path2>`); never `git add -A` / `git add .`.
- Before committing, run `git status` and verify you are only staging your files.
- Message format: `{feat,fix,docs}[(blood)]: <commit message> (optionally multiple lines)`. Message is informative and concise.

Never run (destroys other agents' work or bypasses checks):

- `git reset --hard`, `git checkout .`, `git clean -fd`, `git stash`, `git add -A`, `git add .`, `git commit --no-verify`.

If rebase conflicts occur:

- Resolve conflicts only in files you modified.
- If a conflict is in a file you did not modify, abort and ask the user.
- Never force push.

## Issues and PRs

See `CONTRIBUTING.md` for the ground rules and the checks to run.

When reviewing PRs:

- Do not run `gh pr checkout`, `git switch`, or otherwise move the worktree to the PR branch unless the user explicitly asks.
- Use `gh pr view`, `gh pr diff`, `gh api`, and local `git show`/`git diff` against fetched refs to inspect PR metadata, commits, and patches without changing branches.
- If you need PR file contents, fetch/read them into temporary files or use `git show <ref>:<path>` without switching branches.

When posting issue/PR comments:

- Write the comment to a temp file and post with `gh issue/pr comment --body-file` (never multi-line markdown via `--body`).
- Keep comments concise, technical, in the user's tone.
- End every AI-posted comment with the AI-generated disclaimer line specified by the originating prompt (e.g. `This comment is AI-generated by `/wr``).

When closing issues via commit:

- Include `fixes #<number>` or `closes #<number>` in the message so merging auto-closes the issue. For multiple issues, repeat the keyword per issue (`closes #1, closes #2`); a shared keyword (`closes #1, #2`) only closes the first.

## Releasing

The version is in `blood/app/package.blood` and in `VERSION` in `blood/wire/model.blood`; change both. Run `scripts/verify-native.sh`, push, and publish the archives that the CI run of that commit uploads. Do not publish an archive built on a rolling distribution: it needs that system's glibc.

## User Override

If the user's instructions conflict with any rule in this document, ask for explicit confirmation before overriding. Only then execute their instructions.

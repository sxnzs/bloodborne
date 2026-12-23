# Contributing to Bloodborne

Bloodborne is an MIT-licensed fork of [Pi](https://pi.dev) v1.9.1 ([`earendil-works/pi`](https://github.com/earendil-works/pi)), written in the [Blood](https://blood-lang.org/) programming language ([`anomalyco/blood`](https://github.com/anomalyco/blood)). You are welcome to contribute.

## Ground Rules

- Understand every line you submit, whether written by hand or with an agent.
- Keep issues and PRs short, concrete, and reproducible.
- Follow the code rules in [`AGENTS.md`](AGENTS.md).
- No emojis in commits, issues, PR comments, or code.
- Keep the Bloodborne scope honest: do not add upstream Pi, GitHub Copilot, or Claude subscription OAuth spoofing.
- Keep `blood/` 100% native Blood (no Node sidecar or JS engine).

## Verification

Run the checks that cover the area you changed:

```bash
# TypeScript and repository checks
npm run check
npm run verify:bloodborne

# Native Blood port: the check that CI runs
scripts/verify-native.sh

# Its slower steps on their own, once `blood pkg fetch` has run in blood/
cd blood && blood test
cd blood && blood build app --release -o out/bloodborne
```

If you change `packages/` or `compiler/`, `npm run check` and `npm run verify:bloodborne` must pass without live API keys. If you change `blood/`, `cd blood && blood test` must pass.

## License and Credits

Licensed under the MIT License (see [`LICENSE`](LICENSE)). Bloodborne builds on [Pi](https://pi.dev) ([`github.com/earendil-works/pi`](https://github.com/earendil-works/pi), `Copyright (c) 2026 Earendil Inc.`) and [Blood](https://blood-lang.org/) ([`github.com/anomalyco/blood`](https://github.com/anomalyco/blood), Anomaly / OpenCode). The `bloodc` compiler in `compiler/` is an independent experimental subset compiler, not Anomaly's upstream compiler.

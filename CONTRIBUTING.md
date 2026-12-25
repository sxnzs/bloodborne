# Contributing to Bloodborne

Bloodborne is an MIT-licensed fork of [Pi](https://pi.dev) v1.9.1 ([`earendil-works/pi`](https://github.com/earendil-works/pi)), written in [Blood](https://blood-lang.org/) ([`anomalyco/blood`](https://github.com/anomalyco/blood)). Contributions are welcome.

## Ground Rules

- Understand every line you submit, whether you wrote it by hand or with an agent.
- Keep issues and pull requests short, concrete, and reproducible.
- Follow the rules in [`AGENTS.md`](AGENTS.md) and [`blood/AGENTS.md`](blood/AGENTS.md).
- Do not use emojis in commits, issues, pull request comments, or code.
- Keep provider attribution honest. Do not add upstream Pi, GitHub Copilot, or Claude subscription OAuth spoofing.
- Keep `blood/` 100% native Blood, with no Node sidecar or JavaScript engine.

## Verification

Run the full check before opening a pull request:

```bash
# The check that CI runs. It needs Blood v0.0.19, Clang and lld
scripts/verify-native.sh

# Run tests or the release build on their own (after `blood pkg fetch` in blood/)
cd blood && blood test
cd blood && blood build app --release -o out/bloodborne
```

If you change files in `blood/`, `cd blood && blood test` must pass without live API keys.

## License and Credits

Licensed under the MIT License (see [`LICENSE`](LICENSE)). Bloodborne builds on [Pi](https://pi.dev) ([`github.com/earendil-works/pi`](https://github.com/earendil-works/pi), `Copyright (c) 2026 Earendil Inc.`) and [Blood](https://blood-lang.org/) ([`github.com/anomalyco/blood`](https://github.com/anomalyco/blood), Anomaly / OpenCode).

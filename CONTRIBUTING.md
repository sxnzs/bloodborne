# Contributing to Bloodborne

Bloodborne is an MIT-licensed fork of [Pi](https://pi.dev) v1.9.1 ([`earendil-works/pi`](https://github.com/earendil-works/pi)), written in [Blood](https://blood-lang.org/) ([`anomalyco/blood`](https://github.com/anomalyco/blood)). Contributions are welcome.

## Ground Rules

- Understand every line you submit, whether you wrote it by hand or with an agent.
- Keep issues and pull requests short, concrete, and reproducible.
- Follow the rules in [`AGENTS.md`](AGENTS.md) and [`blood/AGENTS.md`](blood/AGENTS.md).
- Do not use emojis in commits, issues, pull request comments, or code.
- Keep provider attribution honest. Do not add upstream Pi, Google AI Ultra, GitHub Copilot, or Claude subscription OAuth spoofing, and do not bundle third-party OAuth client credentials.
- Keep `blood/` 100% native Blood, with no Node sidecar or JavaScript engine.
- Do not edit `CHANGELOG.md` or version files (`blood/app/package.blood`, `VERSION` in `blood/wire/model.blood`) in feature or bugfix pull requests.

## Verification

You need Blood v0.0.30, lld, and Clang (Clang 16+ on x64, Clang 18+ on Linux arm64, Apple Clang 17+ on macOS arm64). With `BLOOD_TOOLCHAIN_AUTO=1`, Blood automatically selects the pinned toolchain version.

Run the full check before opening a pull request:

```bash
# The check that CI runs
scripts/verify-native.sh

# Run tests or the release build on their own (after `blood pkg fetch` in blood/)
cd blood && blood test
cd blood && blood build app --release -o out/bloodborne
```

If you change files in `blood/`, `cd blood && blood test` must pass without live API keys.

## License and Credits

Licensed under the MIT License (see [`LICENSE`](LICENSE)). Bloodborne builds on [Pi](https://pi.dev) ([`github.com/earendil-works/pi`](https://github.com/earendil-works/pi), `Copyright (c) 2026 Earendil Inc.`) and [Blood](https://blood-lang.org/) ([`github.com/anomalyco/blood`](https://github.com/anomalyco/blood), Anomaly / OpenCode).

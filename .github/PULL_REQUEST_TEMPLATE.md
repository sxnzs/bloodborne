## Problem & Root Cause

<!-- Describe the problem, concrete example or trace, and why this fix addresses the root cause. -->

## Checks Run

- Blood version:
- OS / arch:
- `blood check`:
- `blood test`:
- `scripts/verify-native.sh`:

## Performance (if touching a hot path)

<!-- Hardware bound (bandwidth, cycles, cores, 8.33 ms 120 Hz frame budget, or token budget) and before/after measurements. -->

## Checklist

- [ ] Regression test added that fails without the fix (or explain why N/A).
- [ ] No emojis in commits, code, comments, or PR text.
- [ ] No unrequested edits to `CHANGELOG.md`, version files, or generated files (`agent/export_html/export_assets.blood`, `ai/models/catalog_data.blood`).
- [ ] Hot-path changes include hardware bound and before/after numbers (or N/A).

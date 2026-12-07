# Test Suite Debloat & Policy

Summary of the test suite cleanup performed to reduce brittle CSS source-text assertions, remove micro-file fragmentation, and speed up local and agent feedback loops while keeping full functional coverage.

## Benchmark (Before vs. After)

| Metric | Before | After | Delta |
| --- | --- | --- | --- |
| Test files (`npm test`) | 125 | 103 | -22 files (-17.6%) |
| Passing tests (`npm test`) | 1,405 (0 failed) | 1,320 (0 failed) | -85 brittle CSS regex tests |
| Test LOC (`tests/*.test.ts`) | 16,337 | 15,382 | -955 lines |
| Full suite wall time (`npm test`) | 8.64s | 6.94s | -1.70s (-19.7%) |
| Pure test execution time | 5.74s | 3.90s | -1.84s (-32.1%) |
| Slowest file (`tests/stopSpeaking.test.ts`) | 1,570ms | 219ms | -86% (7x faster) |
| Fast core gate (`npm run test:fast`) | none | 9 files / 210 tests in 1.33s | ~6.5x faster feedback |

## Changes Made

### 1. Removed Brittle CSS Regex Tests (Kept Store Review Guard)
- Removed 9 pure CSS-regex files that parsed `styles/main.css` directly (`keyboardLayout`, `sheetChrome`, `obsidianFonts`, `composerChrome`, `historyRing`, `flatUi`, `selectableText`, `sliderThumbOnly`, `mobileTapTarget`).
- Removed CSS-regex blocks from 5 mixed files (`usagePage`, `usageTimeline`, `menuLoose`, `settingsTree`, `settingsThumb`) while preserving all behavioral tests.
- Extracted the Obsidian store review CSS rules (`no :has(`, `no !important`) into `tests/cssLint.test.ts`.
- Preserved the behavioral font-setting control rejection check (`uiFontFamily`, `uiFontSize`) in `tests/settingsValues.test.ts`.

### 2. Consolidated 14 Fragmented Micro-Files by Domain (Zero Assertions Lost)
- `secretFields`, `legacyCleanup` -> `tests/settingsStore.test.ts`
- `discoveredEmbeddings`, `dataUrl` -> `tests/embeddings.test.ts`
- `contextWindows`, `modelNames` -> `tests/modelCatalog.test.ts`
- `voice` -> `tests/voiceSample.test.ts`
- `generateImageTool` -> `tests/agentTools.test.ts`
- `geminiBilling`, `freeTag`, `freeTokens` -> `tests/pricing.test.ts`
- `chatIndex` -> `tests/chatPersistence.test.ts`
- `vaultContext` -> `tests/vaultPaths.test.ts`
- `openrouterTranscriptions` -> `tests/transcribe.test.ts`

### 3. Speed & Gate Improvements
- Enabled `pool: "threads"` in `vitest.config.ts` to reduce per-file worker startup overhead while keeping full file isolation.
- Passed `{ interval: 5 }` to `vi.waitFor` in `tests/stopSpeaking.test.ts` to eliminate default 50ms polling waits.
- Added `npm run test:fast` in `package.json` for rapid core iteration; `npm test` remains the complete suite for CI and `.github/workflows/release.yml`.
- Added anti-bloat testing guidelines to `AGENTS.md`.

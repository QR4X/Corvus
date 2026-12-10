# Local UI Preview (`scripts/preview/`)

## Overview

Corvus ships a fast, zero-dependency local UI preview built on the same `esbuild` + `preact/compat` runtime as the production Obsidian plugin. It renders the real Corvus UI (`App`, `SettingsTab`, `ConfirmationModal`) inside an Obsidian-compatible Mobile and Desktop shell using `app.css` and `enhance.js` extracted from a local `obsidian.asar` (with a built-in CSS fallback when Obsidian is not installed).

Key properties:
- **Instant input response:** Lucide icons render in O(1) via `createElement` (`scripts/preview/icons.ts`) instead of full-document DOM scans or `MutationObserver` loops.
- **Production runtime parity:** Uses the exact `preact/compat` aliases from `esbuild.config.mjs` and spreads `DEFAULT_SETTINGS` from `src/settings.ts`.
- **Live reload:** Watches TypeScript/TSX via `esbuild.context().watch()`, hot-swaps `styles/main.css` without page reload, and reloads the page on JS/HTML rebuilds over SSE (`/__preview/events`).
- **Agent-ready:** Exposes machine-readable startup JSON (`--port 0 --json`), HTTP discovery endpoints, instant mock turns (`?agent=1` / `turn=0`), a compact `window.__preview` state/DOM API, and chromeless screenshot mode (`?chrome=0`).

## Quick Start

```bash
npm run preview
```

Open `http://127.0.0.1:8777/?s=dashboard` in a browser. Use the floating top-right toolbar to switch scenarios, Light/Dark theme, Mobile/Desktop layout, simulated mobile keyboard (`KB 300`), or reset state.

### Single Build / CI Smoke Check

```bash
node scripts/preview/preview.mjs --once --json
```

Builds `scripts/preview/.out/bundle.js`, prints `{ ok, lastBuildMs, asarLoaded, obsidianVersion }`, and exits with code `0` on success.

## Agent Workflow (Token-Efficient Click-Through + Screenshots)

To keep token usage low and checks deterministic, agents should separate functional navigation from visual verification:

1. **Start on an ephemeral port with JSON readiness:**
   ```bash
   node scripts/preview/preview.mjs --port 0 --json
   ```
   Read the first stdout line to get `url`, `port`, `asarLoaded`, and `scenarios` (each scenario includes a ready-to-use `agentUrl` with `?agent=1&chrome=0`).
2. **Verify readiness:** `GET /__preview/health` returns `{ ok, buildCount, lastBuildMs, buildError, asarLoaded, obsidianVersion }`.
3. **Navigate and assert via text/JSON (`window.__preview`):**
   - Call `window.__preview.snapshot()` to get a compact JSON summary of the current screen (`scenario`, `theme`, `device`, `kb`, `chatId`, `messageCount`, `isLoading`, `notices`, `errors`, and up to 80 visible interactive elements with selectors and states).
   - Call `await window.__preview.set({ scenario, theme, device, kb, turnMs, chrome })` to switch states live without a full page reload.
   - Call `await window.__preview.waitIdle()` after clicking send/actions; with `?agent=1`, mock turns complete with `turnMs = 0`.
   - Call `await window.__preview.reset()` to clear diagnostics (`notices`, `errors`) and reset the active scenario.
4. **Take targeted screenshots only at the target state:**
   - Use `?chrome=0` (or `?agent=1`) so the floating dev toolbar is omitted.
   - Recommended viewports: Mobile `390x844` (`device=mobile`, optional `kb=300`) and Desktop `1280x800` (`device=desktop`), in both `theme=dark` and `theme=light`.

## CLI Flags

| Flag | Default | Description |
| --- | --- | --- |
| `--port <n>` | `8777` | Port to bind (`0` selects a free OS port). |
| `--json` | off | Prints one JSON readiness line on stdout and silences human logs. |
| `--once` | off | Builds once, disposes `esbuild`, and exits (`0` ok, `1` error). |
| `--asar <path>` | auto | Explicit path to `obsidian.asar` for `app.css` and `enhance.js`. |

## URL Parameters

| Param | Values | Description |
| --- | --- | --- |
| `s` | `dashboard`, `empty`, `thread`, `settings`, `confirm` | Initial scenario (defaults to `dashboard`). |
| `theme` | `dark`, `light` | Obsidian color scheme. |
| `device` | `mobile`, `desktop` | Mobile drawer + navbar vs. full Desktop workspace leaf. |
| `kb` | number (px) | Simulated mobile virtual keyboard height (e.g. `300`). |
| `chrome` | `0`, `1` | `0` hides the floating dev toolbar for clean screenshots. |
| `agent` | `1` | Agent mode: hides dev toolbar and sets default `turn=0`. |
| `turn` | number (ms) | Mock assistant response latency (`0` for instant replies). |
| `nokey` | `1` | Clears mock API keys to test missing-credential states. |
| `favorites` | `0` | Starts with empty favorite models. |
| `index` | `0` | Starts with no RAG index loaded. |
| `nav` | `hidden`, `none` | Hides or removes the simulated mobile navbar. |
| `fs` | `1` | Enables fullscreen class on drawer and body. |
| `file` | `md`, `ts`, `txt` | File sample for `s=confirm` (`big=1` repeats content 6x). |

## HTTP Endpoints

- `GET /__preview/health`: Build status, timing, `asarLoaded`, and `obsidianVersion`.
- `GET /__preview/scenarios`: List of scenarios with `url` and `agentUrl`.
- `GET /__preview/events`: SSE stream emitting `css` (stylesheet hot-swap) and `reload` (bundle/HTML rebuild).

## Architecture & File Map

| File | Responsibility |
| --- | --- |
| `scripts/preview/preview.mjs` | `esbuild.context()` watch bundler, `obsidian.asar` extraction + `.out/meta.json` cache, HTTP + SSE server. |
| `scripts/preview/index.html` | Mobile/Desktop Obsidian DOM shell, `window.__previewLayoutSync`, SSE client. |
| `scripts/preview/entry.tsx` | Preview bootstrap, scenario mounting, mock `plugin`/`session`, collapsible dev toolbar. |
| `scripts/preview/scenariosMeta.mjs` | Shared scenario metadata imported by both Node (`preview.mjs`) and browser (`scenarios.ts`). |
| `scripts/preview/scenarios.ts` | Realistic fixtures and `createPreviewSettings()` built on `DEFAULT_SETTINGS`. |
| `scripts/preview/agentApi.ts` | `window.__preview` API (`snapshot`, `set`, `reset`, `waitIdle`) and runtime error capture. |
| `scripts/preview/icons.ts` | Cached O(1) Lucide kebab-to-PascalCase lookup and SVG element renderer. |
| `scripts/preview/obsidian-stub.ts` | Browser Obsidian API stub (`setIcon`, reactive `Platform`, `Notice`, `Setting`, `Modal`, `Menu`, `MarkdownRenderer`). |
| `scripts/preview/fallback-app.css` | Minimal Obsidian dark/light CSS variables used when `obsidian.asar` is unavailable. |
| `tests/preview.test.ts` | Unit tests for icon resolution, reactive `Platform`, `Notice` capture, `DEFAULT_SETTINGS` parity, and `snapshot()` compaction. |

## Adding a New Scenario

1. Add `{ id, label }` to `SCENARIOS` in `scripts/preview/scenariosMeta.mjs`.
2. Add the ID to `ScenarioId` and any fixtures in `scripts/preview/scenarios.ts`.
3. Handle the scenario inside `mountScenario()` in `scripts/preview/entry.tsx`.
4. Update the scenario list assertion in `tests/preview.test.ts` and run `npx vitest run tests/preview.test.ts`.

# Scripts

Generators and developer utilities. Files matching `*.generated.ts` are
auto-generated; do not edit them by hand, run the corresponding script instead.

| Script | Purpose | When to run |
| --- | --- | --- |
| `genLogos.mjs` | Generates `src/ui/brandLogos.ts` | When adding or replacing SVGs in `assets/svg/` |
| `deploy.mjs` | Copies the build output into a test vault | Manually during development |
| `batch.mjs` | Counts modifications since the last beta and stable release | After each `fix`/`feat`/`perf` (`npm run batch`) |
| `preview/preview.mjs` | Fast local Mobile + Desktop UI preview with SSE live reload and agent API | During UI development and agent UI verification (`npm run preview`) |

## Preview (`npm run preview`)

Full guide and agent workflow: [docs/PREVIEW.md](../docs/PREVIEW.md).

- **CLI flags:**
  - `--port <n>`: Port to listen on (default `8777`; use `--port 0` for a free ephemeral port).
  - `--json`: Print one JSON line `{ url, port, asarLoaded, obsidianVersion, scenarios }` on startup.
  - `--once`: Run a single bundle build and exit (for CI/smoke checks).
  - `--asar <path>`: Explicit path to `obsidian.asar` (falls back to `fallback-app.css` when Obsidian is not installed).
- **URL parameters:**
  - `?s=dashboard|empty|thread|settings|confirm`
  - `?theme=dark|light`
  - `?device=mobile|desktop`
  - `?kb=300` (simulated mobile keyboard height in px)
  - `?chrome=0` (hides the floating dev toolbar for clean screenshots)
  - `?agent=1` (hides toolbar and defaults mock turns to `turn=0`)
  - `?turn=<ms>` (mock turn latency in ms)
- **HTTP endpoints:**
  - `GET /__preview/health`
  - `GET /__preview/scenarios`
  - `GET /__preview/events` (SSE live reload)
- **Browser Agent API (`window.__preview`):**
  - `snapshot()`: Compact JSON state + visible interactive elements + notices + console errors.
  - `set({ scenario, theme, device, kb, turnMs, chrome })`: Switches preview state live without full reload.
  - `reset()`: Clears diagnostics and resets the current scenario.
  - `waitIdle(timeoutMs?)`: Resolves once loading finishes and two frames render.

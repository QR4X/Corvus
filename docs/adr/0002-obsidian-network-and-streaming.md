# ADR-0002: Obsidian Network and Streaming Strategy

- **Status:** Accepted
- **Date:** 2026-12-10

## Context and Problem Statement

Obsidian plugins should use Obsidian's `requestUrl` to avoid CORS issues and follow store review rules. However, `requestUrl` buffers full HTTP responses and does not support incremental token streaming (SSE/NDJSON). Additionally, NVIDIA NIM desktop streaming faces browser fetch limitations.

## Decision Outcome

Chosen option: **Use `requestUrl` for all non-streaming API requests and fallbacks; isolate token streaming to `fetchStream` (`window.fetch`) in `src/providers/_shared.ts`, and gate desktop-only Node `https` streaming in `src/providers/nim.ts` behind `Platform.isMobile`.**

### Consequences

- **Good:** Complies with Obsidian developer disclosure guidelines while delivering low-latency token streaming on desktop and mobile.
- **Good:** All network transport stays confined to `src/providers/` and `src/rag/`, never inside `src/ui/`.
- **Trade-off:** Contributors must not introduce ad-hoc `fetch` calls outside `src/providers/_shared.ts`, and tests must stub `requestUrl` via `tests/obsidian-stub.ts`.

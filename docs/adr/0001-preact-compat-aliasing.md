# ADR-0001: Preact Compat Aliasing via esbuild

- **Status:** Accepted
- **Date:** 2026-12-10

## Context and Problem Statement

Corvus ships as a single CommonJS bundle (`output/main.js`) loaded by Obsidian on both desktop and mobile devices where bundle size directly affects startup time. Third-party ecosystem packages (such as Zustand) and JSX TypeScript types expect React (`react`, `react-dom`, `react-dom/client`).

## Decision Outcome

Chosen option: **Alias `react`, `react-dom`, and `react/jsx-runtime` to `preact/compat` and `preact/jsx-runtime` in `esbuild.config.mjs`, with a minimal `createRoot` shim in `src/shims/reactDomClient.ts`.**

### Consequences

- **Good:** Keeps production bundle size small while retaining React hook semantics and Zustand compatibility.
- **Good:** `eslint-plugin-react-hooks` works without custom Preact lint plugins.
- **Trade-off:** `package.json` lists both `preact` and `react`/`react-dom` (for types and peer resolution), which requires `npm install --legacy-peer-deps` and can surprise contributors until they check `esbuild.config.mjs`.

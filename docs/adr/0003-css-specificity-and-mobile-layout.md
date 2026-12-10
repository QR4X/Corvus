# ADR-0003: CSS Specificity and Mobile Layout Guardrails

- **Status:** Accepted
- **Date:** 2026-12-10

## Context and Problem Statement

Obsidian's built-in `app.css` styles bare HTML elements with selectors of specificity `(0,1,1)` or higher, overriding single plugin classes `(0,1,0)`. On mobile, Obsidian's drawer header, bottom navbar, and soft keyboard resize the viewport dynamically.

## Decision Outcome

Chosen option: **Scope all plugin UI selectors under `.corvus-root`, isolate Obsidian host overrides (using `:not(#corvus-specificity)` and `.corvus-has-navbar` synced by `watchMobileNavbar()` in `src/main.ts`) at the top of `styles/main.css`, and guard layout math with `tests/keyboardLayout.test.ts` and `npm run preview`.**

### Consequences

- **Good:** Prevents visual regressions against real Obsidian `app.css` across desktop, iOS, and Android.
- **Good:** `npm run preview` lets contributors verify styles against extracted Obsidian CSS without launching the app.
- **Trade-off:** Top-of-file host rules in `styles/main.css` are device-calibrated and must not be modified without verifying against `tests/keyboardLayout.test.ts` and real mobile devices.

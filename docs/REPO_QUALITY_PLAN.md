# Corvus Repository Quality and Onboarding Plan

Implementation-ready improvement plan for contributor onboarding, architectural governance, and maintainability in Corvus. Every measure complies with the repository's **zero code comments** policy (`src/`) and requires **zero new npm dependencies**.

## Implementation Status (Completed)

All tasks and anti-regression ratchets were implemented and verified with `npm run lint`, `npm run check:quality`, `npm test` (103 test files, 1,333 tests passing), and `npm run build` (`tsc` 0 errors).

| Metric | Before | After |
| --- | --- | --- |
| Architecture & ADR docs | Missing (`AGENTS.md:89` had dead links) | `docs/ARCHITECTURE.md` + 3 MADR 4.0 ADRs in `docs/adr/` |
| Domain-to-UI layering rule | Unenforced convention | Enforced via `no-restricted-imports` in `eslint.config.mjs` |
| `react-hooks/exhaustive-deps` | `"off"` (11 warnings in 5 UI files) | `"error"` (0 errors, 0 `eslint-disable` comments) |
| Module size ceiling (`max-lines`) | Unbounded (max 1,831 LOC) | Enforced at `<= 900` non-blank lines across all `src/` files |
| PR/Push CI & quality ratchets | Missing | `.github/workflows/ci.yml` + `scripts/check-quality.mjs` + `.github/pull_request_template.md` |
| `src/ui/ChatView.tsx` | 1,831 LOC | 944 LOC (853 non-blank); 5 sub-modules under `src/ui/chat/` |
| `src/ui/SettingsTab.ts` | 1,521 LOC | 854 LOC (757 non-blank); `src/ui/settings/providerSection.ts` (706 LOC) |
| Line comments (`//`) in `src/` | 5 | 5 (ratcheted `<= 5` in CI) |
| Explicit `any` in `src/` | 6 | 6 (ratcheted `<= 6` in CI) |

## Anti-Regression Guardrails (How Quality Stays High)

1. **ESLint Structural Gate (`eslint.config.mjs`):**
   - `no-restricted-imports` blocks `src/{core,agent,rag,usage,providers}/` from importing `src/ui/`.
   - `react-hooks/exhaustive-deps: "error"` prevents stale closures and missing hook dependencies.
   - `max-lines: ["error", { max: 900, skipBlankLines: true, skipComments: true }]` prevents any source file from regrowing into a monolith.
2. **Automated Quality Ratchets (`scripts/check-quality.mjs` via `npm run check:quality`):**
   - Fails CI if any `docs/` link in `AGENTS.md` or `docs/ARCHITECTURE.md` breaks (prevents doc drift).
   - Fails CI if `//` line comments in `src/` exceed 5 or explicit `any` occurrences exceed 6.
3. **CI & PR Discipline (`.github/workflows/ci.yml`, `.github/pull_request_template.md`):**
   - Every push and PR to `main` automatically runs `npm run lint`, `npm run check:quality`, `npm test`, and `npm run build`.
   - PR template prompts contributors to add an MADR 4.0 ADR or update `docs/ARCHITECTURE.md` for architectural changes.

## 1. Baseline Assessment

Metrics collected directly from the repository:

| Metric | Current Value | Assessment |
| --- | --- | --- |
| Source files (`src/**/*.ts`, `src/**/*.tsx`) | 170 files / 34,521 LOC | Well-organized domain layout |
| Entry point (`src/main.ts`) | 185 LOC | Clean composition root |
| Test suite (`tests/*.test.ts`) | 103 offline test files | Strong behavior coverage via `tests/obsidian-stub.ts` |
| Layering violations (`core/`, `agent/`, `rag/`, `usage/`, `providers/` -> `ui/`) | 0 | Clean, but not enforced by ESLint |
| Explicit `any` count in `src/` | 6 | High TypeScript strictness |
| Line comments (`//`) in `src/` | 5 | Strict zero-comment style |
| `react-hooks/exhaustive-deps` rule | Disabled (`"off"` in `eslint.config.mjs:29`) | 11 concrete warnings across 5 UI files |
| PR/Push CI workflow | Missing (only `.github/workflows/release.yml` exists) | No automated pre-merge gate |
| Largest UI modules | `src/ui/ChatView.tsx` (1,831 LOC), `src/ui/SettingsTab.ts` (1,521 LOC) | Primary maintainability hotspots |
| Documentation drift | `AGENTS.md:89` points to non-existent `docs/` files | Broken onboarding links |

## 2. Standards and Norms Alignment

Every task maps to a current, recognized software engineering standard:

1. **ISO/IEC 25010:2023** (*Product quality model*, published November 2023, replacing 2011):
   - *Analysability*: New contributors without Obsidian documentation can trace runtime boundaries, build aliasing, and module responsibilities from repository docs.
   - *Modularity* and *Modifiability*: Oversized UI monoliths are decomposed along existing seams without breaking public exports or CSS contracts.
2. **ISO/IEC 5055:2021** (*Automated Source Code Quality Measurement*, CISQ/ISO):
   - Shift-left static enforcement of architectural boundaries (layering) and structural reliability (React/Preact hook dependency correctness) before merge.
3. **ISO/IEC/IEEE 42010:2022** (*Architecture description*):
   - Captures *Architecture Decisions & Rationale* for key stakeholders (new contributors) in dedicated documentation artifacts outside the source code.
4. **MADR 4.0** (*Markdown Architectural Decision Records*, late 2024):
   - Lightweight Docs-as-Code templates under `docs/adr/` that document the "why" behind non-obvious design choices without adding a single comment to `src/`.
5. **C4 Model + Diataxis**:
   - Separates architectural zoom levels (Context, Container, Component) from decision rationale (Explanation/ADRs) to minimize cognitive load during onboarding.

## 3. Hard Boundaries (Out of Scope)

- **Zero code comments in `src/`**: No inline comments, no block comments, and no `eslint-disable` directives.
- **Zero new npm dependencies**: Use existing ESLint 10, `eslint-plugin-react-hooks`, Vitest, esbuild, and GitHub Actions only.
- **No `max-lines` lint rule**: Avoids permanent lint noise on legacy files without real enforcement value.
- **Core modules untouched**: `src/core/session.ts`, `src/core/agentTurn.ts`, and `src/core/chatPersistence.ts` remain out of scope for this plan.

## 4. Existing Seams and File Map

| Action | Path | Responsibility |
| --- | --- | --- |
| Modify | `AGENTS.md:87-91` | Replace dead `docs/` pointers with `docs/ARCHITECTURE.md` and `docs/adr/`. |
| Create | `docs/ARCHITECTURE.md` | C4 overview (Context, Container, Components) and Obsidian runtime boundary table. |
| Create | `docs/adr/0001-preact-compat-aliasing.md` | MADR 4.0: `react` / `preact` aliasing in `esbuild.config.mjs` and `src/shims/reactDomClient.ts`. |
| Create | `docs/adr/0002-obsidian-network-and-streaming.md` | MADR 4.0: `requestUrl` vs. `window.fetch` (`src/providers/_shared.ts`) vs. desktop Node `https` (`src/providers/nim.ts`). |
| Create | `docs/adr/0003-css-specificity-and-mobile-layout.md` | MADR 4.0: `.corvus-root` specificity, `watchMobileNavbar` in `src/main.ts`, and mobile keyboard layout. |
| Modify | `eslint.config.mjs:25-32` | Enforce domain-to-UI layering via `no-restricted-imports` and enable `react-hooks/exhaustive-deps: "error"`. |
| Modify | 5 UI files (listed in Task 2) | Resolve all `react-hooks/exhaustive-deps` warnings cleanly without auto-fix or `eslint-disable`. |
| Create | `.github/workflows/ci.yml` | Run `lint`, `test`, and `build` on every `push` and `pull_request` targeting `main`. |
| Modify | `src/ui/ChatView.tsx:1537-1831` | Delegate 5 standalone subcomponents to `src/ui/chat/`. |
| Create | `src/ui/chat/ModelPicker.tsx` | Extracted `ModelRow` and `ModelList` from `src/ui/ChatView.tsx:1537-1669`. |
| Create | `src/ui/chat/MessageRow.tsx` | Extracted `Pill`, `ReadAloudButton`, and `MessageRow` from `src/ui/ChatView.tsx:1670-1831`. |
| Modify | `src/ui/SettingsTab.ts:445-789` | Delegate provider health, credentials, connection, fetch, and model catalog rendering. |
| Create | `src/ui/settings/providerSection.ts` | Extends existing `src/ui/settings/` seam with provider section UI logic. |

## 5. Ordered Tasks

### Task 1: Architecture Map, MADR 4.0 ADRs, and Repo Hygiene

- **Standards:** ISO/IEC/IEEE 42010:2022, ISO/IEC 25010:2023 (Analysability), MADR 4.0, C4 + Diataxis.
- **Blocked by:** `None`
- **Files:**
  - `Modify:` `AGENTS.md:87-91`
  - `Create:` `docs/ARCHITECTURE.md`
  - `Create:` `docs/adr/0001-preact-compat-aliasing.md`
  - `Create:` `docs/adr/0002-obsidian-network-and-streaming.md`
  - `Create:` `docs/adr/0003-css-specificity-and-mobile-layout.md`
  - `Cleanup:` Remove untracked `undefined/` directory in repository root.
- **Interfaces:**
  - `Consumes:` Verified facts from `src/main.ts`, `esbuild.config.mjs`, `CONTRIBUTING.md`, `tests/obsidian-stub.ts`, `src/providers/_shared.ts`, and `src/providers/nim.ts`.
  - `Produces:`
    - `docs/ARCHITECTURE.md` containing:
      1. C4 Level 1 (System Context: Obsidian Host, Vault Filesystem, OS Keychain, LLM/Voice/Web Providers).
      2. C4 Level 2/3 (Container & Component map: `main.ts` -> `core/`, `agent/`, `rag/`, `providers/`, `usage/`, `store/`, `ui/`).
      3. Obsidian Runtime Boundary Reference table (`Plugin`, `WorkspaceLeaf`, `vault` vs. `vault.adapter`, `requestUrl`, `secretStorage`, `Platform.isMobile`, `activeDocument`, `tests/obsidian-stub.ts`).
    - Three concise MADR 4.0 files (`Context and Problem Statement`, `Decision Outcome`, `Consequences`).
    - Updated `Pointers` section in `AGENTS.md:87-91`.
- **Verification:**
  - Verify all paths referenced in `AGENTS.md:87-91` exist (`test -f docs/ARCHITECTURE.md && ls docs/adr/000*.md`).
  - Verify `git status -s` no longer shows `undefined/`.

### Task 2: Automated Layering and Hook Governance in ESLint

- **Standards:** ISO/IEC 5055:2021 (Maintainability & Reliability), ISO/IEC 25010:2023 (Modifiability).
- **Blocked by:** `None`
- **Files:**
  - `Modify:` `eslint.config.mjs:25-32`
  - `Modify:` Exact hook locations reported by `npx eslint --rule 'react-hooks/exhaustive-deps: warn' src`:
    - `src/ui/ChatInstructionsSheet.tsx:57` (`useEffect`: missing `chat`, `plugin`)
    - `src/ui/ChatView.tsx:209` (`useLayoutEffect`: missing `setDraft`)
    - `src/ui/ChatView.tsx:416` (`useEffect`: missing `reevaluate`)
    - `src/ui/ChatView.tsx:438` (`useEffect`: missing `reevaluate`)
    - `src/ui/ChatView.tsx:474` (`useEffect`: missing `scrollToBottom`)
    - `src/ui/ProjectSheet.tsx:120` (`useEffect`: missing `extras.instructions`, `extras.notes`, `onExtras`, `set`)
    - `src/ui/ProjectSheet.tsx:132` (`useEffect`: missing `extras`, `onExtras`)
    - `src/ui/ProjectSheet.tsx:141` (`useEffect`: missing `extras`, `onExtras`)
    - `src/ui/Sheet.tsx:365` (`useEffect`: missing `propFit`)
    - `src/ui/SkillSheet.tsx:75` (`useEffect`: missing `set`)
    - `src/ui/SkillSheet.tsx:83` (`useEffect`: missing `set`)
- **Interfaces:**
  - `Consumes:` ESLint flat config in `eslint.config.mjs` with built-in `no-restricted-imports` and `eslint-plugin-react-hooks`.
  - `Produces:`
    - New flat-config block in `eslint.config.mjs`:
      ```js
      {
        files: ["src/{core,agent,rag,usage,providers}/**/*.{ts,tsx}"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["**/ui", "**/ui/**"],
                  message: "Domain layers must not import from src/ui/.",
                },
              ],
            },
          ],
        },
      }
      ```
    - Change `eslint.config.mjs:29` from `"react-hooks/exhaustive-deps": "off"` to `"react-hooks/exhaustive-deps": "error"`.
    - Manually resolve every hook site via stable `useCallback`, refs, or complete dependency arrays (never auto-fix, never add `eslint-disable` comments).
- **Verification:**
  - Negative check: temporarily add `import "../ui/Icon";` in `src/core/` and `import "../../ui/Icon";` in a nested folder, confirm `npm run lint` fails on both, then revert.
  - Run `npm run lint`, `npm test`, and `npm run build`; all must pass with 0 errors.
  - Run `grep -rn '^\s*//' src/ | wc -l` and confirm no new comments were added.

### Task 3: Add PR and Push CI Workflow

- **Standards:** ISO/IEC 5055:2021 (automated pre-merge quality gate).
- **Blocked by:** `Task 2`
- **Files:**
  - `Create:` `.github/workflows/ci.yml`
- **Interfaces:**
  - `Consumes:` Node 20 environment and commands from `.github/workflows/release.yml:22-36` and `package.json:8-12`.
  - `Produces:` GitHub Actions workflow triggered on `push` (`branches: [main]`) and `pull_request` (`branches: [main]`), with `permissions: { contents: read }`, executing:
    1. `npm install --legacy-peer-deps`
    2. `npm run lint`
    3. `npm test`
    4. `npm run build` (already runs `tsc -noEmit -skipLibCheck` before esbuild)
- **Verification:**
  - Execute the exact CI sequence locally: `npm run lint && npm test && npm run build`.
  - Confirm YAML syntax is valid and permissions are read-only.

### Task 4: Modularize Top Two UI Maintainability Hotspots

- **Standards:** ISO/IEC 25010:2023 (Modularity, Analysability), ISO/IEC 5055:2021 (structural cohesion).
- **Blocked by:** `Task 2`, `Task 3`
- **Files:**
  - `Modify:` `src/ui/ChatView.tsx:1537-1831`
  - `Create:` `src/ui/chat/ModelPicker.tsx` (`ModelRow`, `ModelList`)
  - `Create:` `src/ui/chat/MessageRow.tsx` (`Pill`, `ReadAloudButton`, `MessageRow`)
  - `Modify:` `src/ui/SettingsTab.ts:445-789`
  - `Create:` `src/ui/settings/providerSection.ts` (provider health, credentials, connection, fetch, and catalog drawing)
  - `Test:` Existing suites `tests/settingsTabFields.test.ts`, `tests/settingsTree.test.ts`, `tests/settingsValues.test.ts`, `tests/chat*.test.ts`.
- **Interfaces:**
  - `Consumes:` Explicit typed props for `ModelPicker` and `MessageRow`; a narrow `ProviderSectionHost` interface passed from `CorvusSettingsTab` into `providerSection.ts`.
  - `Produces:` Unchanged public exports (`ChatView`, `CorvusSettingsTab`, `FAVORITE_LIMIT`), unchanged CSS classes (`.corvus-root` prefix), unchanged `tr()` strings, zero circular imports back to `ChatView.tsx` or `SettingsTab.ts`, and zero code comments.
- **Verification:**
  - `npm run build`, `npm test`, `npm run lint`, and `npm run size` all pass.
  - Check imports in `src/ui/chat/` and `src/ui/settings/providerSection.ts` to confirm zero circular dependencies back to `ChatView.tsx` or `SettingsTab.ts`.

## 6. Review Focus (Top 4 Failure Modes)

1. **Infinite re-render loops from hook dependency fixes (Task 2):** Adding unstable Zustand or Preact callbacks to `useEffect` dependency arrays can trigger render loops. Mitigate by auditing each of the 11 sites manually, stabilizing parent callbacks (`onExtras`, `reevaluate`, `scrollToBottom`), and running the full test suite.
2. **Zero-comment policy violations (Tasks 2 and 4):** Introducing `eslint-disable` comments or inline notes during refactoring breaks repository rules. Mitigate with a `grep -rn '^\s*//' src/` count check before committing.
3. **Incomplete `no-restricted-imports` glob (Task 2):** A narrow pattern may block `../ui/...` while missing `../../ui/...`. Mitigate with an explicit negative lint test at both nesting depths.
4. **Circular imports or broken settings DOM bindings (Task 4):** Extracted UI modules importing types or helpers back from `ChatView.tsx` or `SettingsTab.ts` can create cycles or break `getElementForDefinition`. Mitigate by passing a narrow host interface and verifying `tests/settingsTabFields.test.ts` and `tests/settingsTree.test.ts` pass unchanged.

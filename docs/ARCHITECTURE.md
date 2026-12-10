# Corvus Architecture

Concise architecture description for contributors (aligned with ISO/IEC/IEEE 42010:2022, C4, and Diataxis). All rationale for non-obvious design decisions lives in [docs/adr/](adr/) so source files in `src/` remain comment-free.

## 1. System Context (C4 Level 1)

```mermaid
flowchart LR
    User["Obsidian User (Desktop / Mobile)"] --> Corvus["Corvus Plugin (CJS Bundle)"]
    Corvus --> Obsidian["Obsidian Runtime API"]
    Obsidian --> Vault["Vault Markdown & Plugin Data"]
    Obsidian --> Keychain["OS Keychain (secretStorage)"]
    Corvus --> Providers["LLM, Voice & Web Providers"]
```

- **Host:** Obsidian desktop (Electron) or mobile (WebView), minimum version `1.11.4`.
- **Persistence:** Chats (`corvus/chats/`), RAG index (`.corvus/index/`), skills (`corvus-ai/skills/`), exports, and plugin settings (`data.json` + OS keychain via `secretStorage`).
- **Network:** Direct requests to user-configured providers (OpenAI, Anthropic, Google Gemini, OpenRouter, NVIDIA NIM, Ollama) plus optional Tavily/ElevenLabs/public URL fetches. No intermediary backend.

## 2. Container & Component Map (C4 Level 2 / 3)

`src/main.ts` is the composition root. It instantiates stateful services on `onload()`, wires Obsidian views/commands/events, and disposes resources on `onunload()`.

```mermaid
flowchart TD
    Main["src/main.ts (CorvusPlugin)"]
    UI["src/ui/ (Preact Views & SettingsTab)"]
    Store["src/store/ (Zustand State)"]
    Core["src/core/ (ChatEngine, Sessions, ChatLibrary, RagIndex, ModelScanner)"]
    Agent["src/agent/ (Vault Tools, Permissions, Loop Detection, Undo)"]
    RAG["src/rag/ (Embeddings, VectorIndex, Hybrid Search, Indexer)"]
    Providers["src/providers/ (OpenAI, Anthropic, Gemini, OpenRouter, NIM, Ollama)"]
    Usage["src/usage/ (Token & Cost Metering)"]
    Settings["src/settings.ts & src/settingsStore.ts"]

    Main --> UI
    Main --> Core
    Main --> Settings
    Main --> Usage
    UI --> Store
    UI --> Core
    UI --> Agent
    UI --> Usage
    Store --> Core
    Core --> Agent
    Core --> RAG
    Core --> Providers
    Core --> Usage
```

### Layering Rule (Enforced by ESLint)

- Domain layers (`src/core/`, `src/agent/`, `src/rag/`, `src/usage/`, `src/providers/`) **never** import from `src/ui/`.
- Single sources of truth:
  - Provider metadata: `src/core/providersMeta.ts` (`PROVIDERS`).
  - Settings schema and defaults: `src/settings.ts`; persistence and legacy migration: `src/settingsStore.ts` and `src/core/legacySettings.ts`.
  - Localized UI strings: `tr()` in `src/i18n/tr.ts`.

## 3. Obsidian Runtime Boundary Reference

New contributors without Obsidian documentation can treat the Obsidian API as the following narrow surface (mirrored offline in `tests/obsidian-stub.ts`):

| Obsidian API / Concept | Role in Corvus | Primary Usage |
| --- | --- | --- |
| `Plugin` | Lifecycle hooks (`onload`, `onunload`, `registerEvent`, `registerInterval`, `addCommand`, `addSettingTab`) | `src/main.ts` |
| `ItemView` / `WorkspaceLeaf` | Sidebar panel hosting the Preact root (`VIEW_TYPE_CORVUS`) | `src/ui/CorvusView.tsx`, `src/main.ts` |
| `PluginSettingTab` / `Setting` | Native Obsidian settings page with declarative tree rows | `src/ui/SettingsTab.ts`, `src/ui/settings/` |
| `app.vault` vs. `app.vault.adapter` | `vault` manages indexed Markdown notes (`TFile`/`TFolder`); `adapter` reads/writes raw plugin/hidden files (`.corvus/`, `data.json`) | `src/agent/tools.ts`, `src/core/chatPersistence.ts`, `src/rag/` |
| `requestUrl` | Obsidian CORS-free HTTP client used for non-streaming calls and fallback | `src/providers/`, `src/rag/embeddings.ts` |
| `secretStorage` | OS keychain storage for API keys (never written to `data.json`) | `src/settingsStore.ts` |
| `Platform.isMobile` | Guards mobile-only DOM observers and desktop-only Node `https` streaming | `src/main.ts`, `src/providers/nim.ts` |
| `tests/obsidian-stub.ts` | Offline test stub enabling fast Vitest runs without the Obsidian runtime | `vitest.config.ts`, `tests/*.test.ts` |

## 4. Architecture Decision Records (MADR 4.0)

- [ADR-0001: Preact Compat Aliasing](adr/0001-preact-compat-aliasing.md)
- [ADR-0002: Obsidian Network and Streaming Strategy](adr/0002-obsidian-network-and-streaming.md)
- [ADR-0003: CSS Specificity and Mobile Layout](adr/0003-css-specificity-and-mobile-layout.md)

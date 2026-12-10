<h1 align="center">Corvus</h1>

<p align="center">
  <a href="https://github.com/QR4X/Corvus/releases/latest"><img src="https://img.shields.io/github/downloads/QR4X/Corvus/total?label=downloads&logo=obsidian&color=7C3AED" alt="Downloads"></a>
  <a href="https://github.com/QR4X/Corvus/releases/latest"><img src="https://img.shields.io/github/v/release/QR4X/Corvus?label=release&color=6c5ce7" alt="Latest release"></a>
  <a href="#install"><img src="https://img.shields.io/badge/desktop%20%2B%20mobile-supported-success" alt="Desktop and mobile"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-green" alt="GPL-3.0"></a>
</p>

<p align="center">
  <b>Mobile-first AI chat, semantic Vault Q&amp;A, and a note-editing agent for Obsidian.</b><br>
  Six providers, your own API keys, every conversation stored as Markdown.
</p>

<p align="center">
  <a href="assets/demo/launch-video.mp4">
    <img src="assets/demo/launch-video-poster.jpg" width="880" alt="Corvus launch video: AI inside Obsidian on mobile and desktop">
  </a>
  <br>
  <sub><a href="assets/demo/launch-video.mp4">Watch the launch video (MP4)</a></sub>
</p>

<p align="center">
  <a href="#features">Features</a> · <a href="#providers">Providers</a> · <a href="#install">Install</a> · <a href="#agent-safety">Agent safety</a> · <a href="#privacy">Privacy</a> · <a href="https://github.com/QR4X/Corvus/issues">Issues</a>
</p>

## Features

- **Three modes, switchable mid-chat.** Move freely between **Chat** (direct LLM), **Vault Q&A** (RAG over your notes), and **Agent** (tool-calling edits) directly in the composer without restarting the thread. Switch models mid-conversation too.
- **Hybrid Vault Q&A.** Combines semantic embeddings, keyword matching, and your vault's link graph, citing source notes as clickable `[[wikilinks]]`. Falls back to keyword search offline or without an embedding model.
- **Mobile-first flat UI.** Built for the Obsidian mobile drawer with 44px touch targets, native Obsidian typography (`--font-interface`, `--font-monospace`), screen wake lock during long runs, inline thinking traces, and a steer queue.
- **Voice dictation and media.** Dictate messages via OpenAI or OpenRouter speech-to-text, attach multiple images in one turn, or read replies aloud with OpenAI or ElevenLabs TTS.
- **Vault instructions (`AGENT.md`).** Automatically loads `AGENT.md` (or `CLAUDE.md`) from your vault to guide style, rules, and conventions on every reply.
- **Markdown-native with usage analytics.** Chats, skills, and exports live as plain files in your vault. The dashboard tracks spend and tokens by provider, model, and day with a monthly activity heatmap.

## Providers

Bring your own API key (stored in your OS keychain via Obsidian's `secretStorage`) or run locally with Ollama. Only one provider is required.

| Provider | Type | Embeddings | Key / Setup |
| --- | --- | --- | --- |
| **OpenAI** | Cloud | Yes | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) |
| **Anthropic** | Cloud | No | [console.anthropic.com](https://console.anthropic.com/) |
| **Google Gemini** | Cloud | Yes | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |
| **OpenRouter** | Cloud | Yes | [openrouter.ai/keys](https://openrouter.ai/keys) |
| **NVIDIA NIM** | Cloud | Yes | [build.nvidia.com](https://build.nvidia.com/) |
| **Ollama** | Local (no key) | Yes | [ollama.com](https://ollama.com/) (`http://localhost:11434`) |

## Install

Requires Obsidian **1.11.4** or newer on desktop or mobile.

**Option 1: BRAT (recommended for beta updates)**
1. Install [BRAT](https://github.com/TfTHacker/obsidian42-brat) from Community Plugins.
2. Run **BRAT: Add a beta plugin for testing** and enter `QR4X/Corvus`.
3. Enable **Corvus** in **Settings -> Community plugins**.

**Option 2: Manual release install**
1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/QR4X/Corvus/releases/latest).
2. Copy them into `<vault>/.obsidian/plugins/corvus/`, reload Obsidian, and enable **Corvus**.

**Quick start:** Open **Settings -> Corvus -> Providers**, add one API key (or your Ollama URL), open Corvus from the ribbon icon or command palette (**Corvus: Open**), pick a mode, and send.

## Agent safety

The agent operates through eight sandboxed vault tools (`vault_search`, `vault_list`, `vault_read`, `vault_create`, `vault_edit`, `vault_move`, `vault_delete`, `vault_create_folder`) plus optional `web_search` (Tavily), `web_fetch` (public URLs only; local/private addresses are blocked), and `generate_image`.

- **Ask (default):** Every vault change waits for your confirmation with a diff preview.
- **Vault:** Creates, edits, and moves run automatically; deletes still ask.
- **YOLO:** Runs all actions automatically (deletes follow your Obsidian trash setting and still ask if permanent delete is enabled).
- **Undo:** Revert an entire agent turn or individual actions directly from the chat while Obsidian stays open.

## Privacy

- **No telemetry, no account, no intermediary server.** Requests go only to the providers you configure and public pages you explicitly fetch.
- **Keys stay on your device.** Stored in Obsidian's `secretStorage` keychain, never in `data.json`.
- **Offline capable.** Chat, keyword/local-embedding Vault Q&A, and tool-capable Agent models all run locally with Ollama.

<details>
<summary>Obsidian developer disclosures (network, vault files, streaming)</summary>

- **Network requests:** Sent only to your configured providers (OpenAI, Anthropic, Google Gemini, OpenRouter, NVIDIA NIM, Ollama), optional voice services (OpenAI or OpenRouter for transcription; OpenAI or ElevenLabs for TTS), optional web tools (`api.tavily.com` with your Tavily key, or public URLs approved via `web_fetch`), and provider model/quota catalogs (`openrouter.ai/api/v1/key`, `api.ngc.nvidia.com`).
- **Vault files read and written:** Chats are saved in `corvus/chats/`, the Vault Q&A index in `.corvus/index/`, skills in `corvus-ai/skills/`, exports in `corvus-ai/exports/`, reports in `corvus-ai/reports/`, and generated images in `corvus-ai/generation/images/`. Vault Q&A and Agent modes send relevant note excerpts (or requested tool outputs) to your selected provider.
- **Streaming (`fetch` and desktop `https`):** Corvus uses Obsidian's `requestUrl` wherever possible. Token streaming uses `window.fetch` in `src/providers/_shared.ts` (falling back to `requestUrl` if blocked). NVIDIA NIM uses Node `https` on desktop only in [`src/providers/nim.ts`](src/providers/nim.ts), gated behind `Platform.isMobile` with a `requestUrl` fallback.
</details>

## License

Licensed under **GPL-3.0-or-later** (see [LICENSE](LICENSE)). Originally forked from [axxa-agent](https://github.com/axxalab/axxa-agent) (GPL-3.0) and substantially modified and extended; see [NOTICE.md](NOTICE.md) for upstream attribution and third-party licenses (including [lobe-icons](https://github.com/lobehub/lobe-icons), MIT).

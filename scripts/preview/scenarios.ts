import { DEFAULT_SETTINGS, type CorvusSettings } from "../../src/settings";
import { SCENARIOS } from "./scenariosMeta.mjs";

export { SCENARIOS };
export type ScenarioId = "dashboard" | "empty" | "thread" | "settings" | "confirm" | "ask";

export function isScenarioId(v: string | null | undefined): v is ScenarioId {
  return SCENARIOS.some((s) => s.id === v);
}

const daysAgo = (n: number, h = 10) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(h, 0, 0, 0);
  return d.toISOString();
};

export function createPreviewSettings(opts: {
  scenario: ScenarioId;
  nokey?: boolean;
  favorites?: boolean;
}): CorvusSettings {
  const nokey = Boolean(opts.nokey);
  return {
    ...DEFAULT_SETTINGS,
    unreadChats: ["9"],
    openaiApiKey: nokey ? "" : "sk-test",
    anthropicApiKey: nokey ? "" : "sk-ant",
    openrouterApiKey: nokey ? "" : "sk-or-test",
    geminiApiKey: nokey ? "" : "gm-test",
    activeModels: {
      openai: [
        "gpt-5", "gpt-4o", "gpt-4o-mini", "gpt-5-mini", "gpt-5-nano",
        "gpt-4.1", "gpt-4.1-mini", "o3", "o3-mini", "o4-mini", "dall-e-3",
        "tts-1", "tts-1-hd",
      ],
      anthropic: ["claude-opus-5", "claude-sonnet-5", "claude-haiku-4-5"],
      openrouter: [
        "anthropic/claude-3.5-sonnet",
        "meta-llama/llama-3.3-70b-instruct:free",
        "deepseek/deepseek-chat:free",
      ],
    },
    discoveredModels: {
      openai: [
        "gpt-5", "gpt-4o", "gpt-4o-mini", "gpt-5-mini", "gpt-5-nano",
        "gpt-4.1", "gpt-4.1-mini", "o3", "o3-mini", "o4-mini", "dall-e-3",
        "tts-1", "tts-1-hd", "gpt-5.1", "gpt-5.1-mini", "gpt-image-1",
        "text-embedding-3-small",
      ],
      anthropic: ["claude-opus-5", "claude-sonnet-5", "claude-haiku-4-5"],
      openrouter: [
        "anthropic/claude-3.5-sonnet",
        "meta-llama/llama-3.3-70b-instruct:free",
        "deepseek/deepseek-chat:free",
      ],
    },
    favoriteModels:
      opts.favorites === false
        ? {}
        : {
            openai: ["gpt-5", "gpt-4o"],
            anthropic: ["claude-opus-5"],
          },
    providerStatus: {
      openai: { ok: true, at: Date.now(), detail: "24 models available." },
      gemini: { ok: false, at: Date.now(), detail: "401 invalid key" },
    },
    defaultEffort: "med",
    defaultProvider: "openai",
    defaultMode: "chat",
    startupChatMode: opts.scenario === "dashboard" ? "dashboard" : "last",
    voiceEnabled: true,
    voiceModel: "gpt-4o-mini-transcribe",
    voiceLanguage: "pt",
    ttsEnabled: true,
    ttsModel: "gpt-4o-mini-tts",
    ttsVoice: "alloy",
    ttsProvider: "openai",
    elevenApiKey: "",
    elevenModel: "eleven_multilingual_v2",
    elevenVoice: "",
    elevenVoices: [],
    skillsPath: "corvus-ai/skills",
    openaiDataSharing: false,
    openaiTier: 1,
    projects: [
      {
        id: "proj-thesis",
        name: "Thesis",
        icon: "graduation-cap",
        color: "#4361ee",
        sources: ["PROJECTS/FRAMEWORKS.md", "Learning/Spaced repetition.md"],
        chatIds: ["1", "3"],
        createdAt: new Date().toISOString(),
      },
      ...["Clients", "Dissertation", "Home", "Reading"].map((projectName, i) => ({
        id: `proj-extra-${i}`,
        name: projectName,
        icon: ["briefcase", "book", "sprout", "book-open"][i],
        color: ["#e5484d", "#e5b54d", "#a370f7", "#4361ee"][i],
        sources: [],
        chatIds: [],
        createdAt: new Date(Date.now() - (i + 1) * 86400000).toISOString(),
      })),
      {
        id: "proj-nutri",
        name: "NUTRITION 1.0",
        icon: "leaf",
        color: "#46a758",
        sources: ["NUTRITION 1.0/Weekly plan.md"],
        chatIds: [],
        createdAt: new Date().toISOString(),
      },
    ],
  };
}

export function createFixtureData() {
  const chats = [
    { id: "1", title: "Weekly review plan", date: "2026-09-11T09:12:00", mode: "agent", provider: "anthropic", model: "claude-sonnet-4-6", messageCount: 14, filePath: "", tokensIn: 0, tokensOut: 0, preview: "Wrote the review into Journal/2026-W37.md and linked the three open projects.", toolCount: 14 },
    { id: "2", title: "What did I write about spaced repetition?", date: "2026-09-10T21:03:00", mode: "vault-qa", provider: "openai", model: "gpt-5", messageCount: 6, filePath: "", tokensIn: 0, tokensOut: 0, toolCount: 0 },
    { id: "3", title: "Outline for the Corvus landing page", date: "2026-09-09T14:44:00", mode: "chat", provider: "openai", model: "gpt-4o", messageCount: 22, filePath: "", tokensIn: 0, tokensOut: 0, toolCount: 0 },
    { id: "4", title: "Clean up the inbox folder", date: "2026-09-08T08:20:00", mode: "agent", provider: "gemini", model: "gemini-2.5-flash", messageCount: 9, filePath: "", tokensIn: 0, tokensOut: 0, preview: "Moved 41 notes out of Inbox/ into the folders they belong to.", toolCount: 9 },
    { id: "5", title: "Rewrite the plugin README", date: daysAgo(0, 8), mode: "chat", provider: "openai", model: "gpt-5", messageCount: 11, filePath: "", tokensIn: 0, tokensOut: 0, toolCount: 0 },
    { id: "6", title: "Which notes mention the Anki backlog?", date: daysAgo(1, 19), mode: "vault-qa", provider: "openai", model: "gpt-5", messageCount: 4, filePath: "", tokensIn: 0, tokensOut: 0, toolCount: 0 },
    { id: "7", title: "Move last month's meeting notes", date: daysAgo(2, 11), mode: "agent", provider: "anthropic", model: "claude-sonnet-4-6", messageCount: 18, filePath: "", tokensIn: 0, tokensOut: 0, preview: "[edit_note] Meetings/2026-08: moved 18 files, rewrote 9 wikilinks.", toolCount: 18 },
    { id: "8", title: "Names for the voice feature", date: daysAgo(3, 15), mode: "chat", provider: "openai", model: "gpt-4o", messageCount: 7, filePath: "", tokensIn: 0, tokensOut: 0, toolCount: 0 },
    { id: "9", title: "What did I decide about pricing?", date: daysAgo(4, 9), mode: "vault-qa", provider: "anthropic", model: "claude-sonnet-4-6", messageCount: 5, filePath: "", tokensIn: 0, tokensOut: 0, toolCount: 0 },
    { id: "10", title: "Tag every note from the Sao Paulo trip", date: daysAgo(5, 20), mode: "agent", provider: "openai", model: "gpt-5", messageCount: 26, filePath: "", tokensIn: 0, tokensOut: 0, preview: "Tagged 26 notes with #trip/sao-paulo.", toolCount: 26 },
  ]
    .map((c) => ({
      ...c,
      tokensIn: c.messageCount * 1400 + c.toolCount * 900,
      tokensOut: c.messageCount * 520,
    }))
    .sort((a, b) => b.date.localeCompare(a.date));

  const fakeNotes = [
    { path: "PROJECTS/FRAMEWORKS.md", basename: "FRAMEWORKS", extension: "md", stat: { mtime: 5 } },
    { path: "PROJECTS/CREATIVE SYSTEMS.md", basename: "CREATIVE SYSTEMS", extension: "md", stat: { mtime: 8 } },
    { path: "DAILY/2026-09-14.md", basename: "2026-09-14", extension: "md", stat: { mtime: 99 } },
    { path: "TASKS/Inbox.md", basename: "Inbox", extension: "md", stat: { mtime: 40 } },
    { path: "Learning/Spaced repetition.md", basename: "Spaced repetition", extension: "md", stat: { mtime: 30 } },
    { path: "Notes/2024/product-framing/draft.md", basename: "draft", extension: "md", stat: { mtime: 10 } },
    { path: "NUTRITION 1.0/Weekly plan.md", basename: "Weekly plan", extension: "md", stat: { mtime: 20 } },
  ];

  const skillFiles = new Map<string, string>([
    [
      "corvus-ai/skills/Daily note.md",
      [
        "---",
        'name: "Daily note"',
        'description: "Start today\'s note"',
        'icon: "calendar"',
        'mode: "chat"',
        "---",
        "",
        "Open today's daily note and list what is still open.",
        "",
      ].join("\n"),
    ],
    [
      "corvus-ai/skills/Summarize.md",
      [
        "---",
        'name: "Summarize"',
        'description: "Summarize a note"',
        'icon: "align-left"',
        "---",
        "",
        "Summarize the note I am looking at in five bullets.",
        "",
      ].join("\n"),
    ],
  ]);

  const fakeArtifacts = [
    { path: "corvus-ai/generation/images/1731-cat-with-glasses.png", basename: "1731-cat-with-glasses", extension: "png", stat: { mtime: 900 } },
    { path: "corvus-ai/generation/images/1731-cat-with-glasses.md", basename: "1731-cat-with-glasses", extension: "md", stat: { mtime: 901 } },
    { path: "corvus-ai/generation/audio/1730-spoken-summary.mp3", basename: "1730-spoken-summary", extension: "mp3", stat: { mtime: 800 } },
    { path: "corvus-ai/generation/video/1729-clip.mp4", basename: "1729-clip", extension: "mp4", stat: { mtime: 700 } },
  ];

  const threadMessages = [
    { id: "m1", type: "user", content: "Which of my notes talk about spaced repetition, and what did I conclude?", timestamp: Date.now() - 60000 },
    { id: "m2", type: "ai-comment", content: "", timestamp: Date.now() - 55000, activity: { phase: "done", pendingText: "Searching the vault...", doneText: "Read 4 notes" } },
    { id: "m3", type: "ai-response", content: "Three notes cover it. In **Learning/Spaced repetition.md** you settled on a 2-day -> 1-week -> 1-month ladder, and noted that the jump to a month was where recall broke down.\n\nThe open question you left in **Inbox/Anki backlog.md** was whether to split decks by topic or by difficulty.", timestamp: Date.now() - 50000 },
    { id: "m4", type: "user", content: "Draft a note that answers that open question.", timestamp: Date.now() - 20000 },
    {
      id: "m5",
      type: "ai-response",
      reasoning: "The user wants a note that answers the open question. Check both cited notes before writing.",
      content: "Splitting by difficulty is the better fit for how you review. Topic decks recreate the cramming pattern you flagged in June.",
      timestamp: Date.now() - 10000,
      agentSteps: [
        { id: "t1", name: "vault_list", arguments: {}, result: "7 items", ok: true },
        { id: "t2", name: "vault_read", arguments: { path: "PROJECTS/FRAMEWORKS.md" }, result: "# Frameworks...", ok: true },
        { id: "t3", name: "vault_search", arguments: { query: "spaced repetition" }, result: "4 notes matched:\nLearning/Spaced repetition.md", ok: true },
        { id: "t4", name: "vault_edit", arguments: { path: "PROJECTS/FRAMEWORKS.md" }, result: "edited", ok: true },
        { id: "t5", name: "vault_create", arguments: { path: "Inbox/Decks by difficulty.md", content: "..." }, result: "Permission denied: destructive action needs confirmation", ok: false },
      ],
    },
  ];

  const mdDemo =
    "# CREATIVE SYSTEMS\n\n## Purpose\nA broad, **practical** view of how creative systems work day to day, with enough text to prove that long lines wrap instead of running off the screen.\n\n## Core Principles\n- Treat the work as a *system*, not a mood\n- Capture first, judge later\n- Review on a schedule, not on a feeling\n\nSee [[PROJECTS/FRAMEWORKS]] for the longer version.\n\n```ts\nexport function review(deck: Card[], today = Date.now()) {\n  return deck.filter((c) => c.due <= today).sort((a, b) => a.due - b.due);\n}\n```\n";

  const tsDemo =
    "import { readFile } from 'node:fs/promises';\n\nexport async function due(path: string): Promise<Card[]> {\n  const raw = await readFile(path, 'utf8');\n  const deck = JSON.parse(raw) as Card[];\n  return deck.filter((c) => c.due <= Date.now());\n}\n";

  return { chats, fakeNotes, skillFiles, fakeArtifacts, threadMessages, mdDemo, tsDemo };
}

import {
  App,
  getLanguage,
  Notice,
  Platform,
  PluginSettingTab,
  requireApiVersion,
  Setting,
  setIcon,
} from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import type CorvusPlugin from "../main";
import {
  PROVIDERS,
  isProviderId,
  providerConfigured,
} from "../core/providersMeta";
import { pickAssistant, isFree } from "../assistant/model";
import { getAllEmbeddingModels } from "../rag/types";
import { deleteIndex } from "../rag/vectorIndex";
import { geminiHasFreeTier, isTrulyFree } from "../usage/freeTag";
import { prettyModelName } from "../providers/modelDescriptions";
import { speak, stopSpeaking, STT_MODELS, TTS_PROVIDERS, ttsReady } from "./readAloud";
import { samplePhrase, pickSampleLanguage } from "./settings/voiceSample";
import { elevenVoices } from "../providers/elevenlabs";
import { hapticsOn, setHapticsEnabled, tap } from "./haptics";
import { markDangerous } from "./modals";
import {
  buildSettingsTree,
  capitalize,
  tabsFor,
  type PickItem,
  type Place,
  type RowRender,
  type SettingsUi,
  type TabId,
} from "./settings/tree";
import { drawLegacyTree, type LegacyTree } from "./settings/legacy";
import {
  isControlKey,
  readControl,
  writeControl,
  type TextKey,
} from "./settings/values";
import { openActions } from "./menu";
import { modelLogo } from "../providers/modelLogo";
import { putThumb } from "./settings/thumb";
import { pendingIndexUpdate } from "./settings/searchIndex";
import {
  EffortLevelModal,
  isLevelEdited,
  levelSummary,
} from "./settings/effortEditor";
import { EFFORT_ICONS, type EffortLevel } from "../core/effort";
import { tr } from "../i18n/tr";
import { FAVORITE_LIMIT, ProviderSection } from "./settings/providerSection";

export { FAVORITE_LIMIT };

interface Slot {
  row: Setting;
  paint: (row: Setting) => void;

  tab: TabId;
}

interface DefinitionLookup {
  getElementForDefinition?: (def: unknown) => HTMLElement | null | undefined;
}

export class CorvusSettingsTab extends PluginSettingTab {

  private tab: TabId = "providers";
  private provider = "openai";
  private fetchingVoices = false;

  private sampleButton: HTMLButtonElement | null = null;

  private indexTimer = 0;

  private hapticsOff: (() => void) | null = null;

  private slots = new Map<string, Slot>();

  private places = new WeakMap<object, Place>();

  private legacy: LegacyTree | null = null;

  private tabBarEl: HTMLElement | null = null;
  private blurbEl: HTMLElement | null = null;
  private railEl: HTMLElement | null = null;

  private readonly providers: ProviderSection;

  constructor(
    app: App,
    private readonly plugin: CorvusPlugin
  ) {
    super(app, plugin);

    this.providers = new ProviderSection({
      plugin,
      save: () => this.save(),
      repaint: (id) => this.repaint(id),
      refreshVisibility: () => this.refreshVisibility(),
      placeThumb: (row) => this.placeThumb(row),
      currentProvider: () => this.provider,
      railEl: () => this.railEl,
    });
    this.icon = "bot";
    this.prepareRoot();
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    try {
      return this.buildTree();
    } catch (err) {

      console.error("[corvus] settings: tree failed — falling back to display()", err);
      return [];
    }
  }

  display(): void {
    this.drawLegacy();
  }

  private drawLegacy(): void {
    this.legacy?.dispose();
    this.slots.clear();
    this.containerEl.empty();
    this.prepareRoot();
    this.legacy = drawLegacyTree(this.containerEl, this.buildTree(), {
      get: (key) => this.readValue(key),
      set: (key, value) => this.writeValue(key, value),
    });
  }

  hide(): void {
    this.stopSample();
    super.hide();
  }

  getControlValue(key: string): unknown {
    return this.readValue(key);
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    await this.writeValue(key, value);
  }

  getElementForDefinition(def: unknown): HTMLElement | null | undefined {
    const place = def && typeof def === "object" ? this.places.get(def) : undefined;
    if (place) {
      this.setTab(place.tab);
      if (place.provider) this.setProvider(place.provider);
    }
    const base = (PluginSettingTab.prototype as unknown as DefinitionLookup)
      .getElementForDefinition;

    return base?.call(this, def);
  }

  private buildTree(): SettingDefinitionItem[] {
    const tree = buildSettingsTree(this.ui());
    this.places = tree.places;
    return tree.items;
  }

  private readValue(key: string): unknown {
    return isControlKey(key) ? readControl(this.s, key) : undefined;
  }

  private async writeValue(key: string, value: unknown): Promise<void> {

    if (key === "hapticsEnabled") setHapticsEnabled(value === true);
    if (!(await writeControl(this.plugin, key, value))) return;
    switch (key) {
      case "chatsPath":
        void this.plugin.chats.load(true);
        break;
      case "skillsPath":
        await this.plugin.reloadSkills();
        break;
      case "hapticsEnabled":

        if (value === true) tap();
        break;
      case "openaiDataSharing":
      case "openaiTier":

        this.repaint("catalog:openai");
        this.repaint("freeOffer");
        break;
      case "ragQuantProfile":
      case "ragStreamShards":

        this.repaint("index");
        break;
      case "ragIndexPath":

        this.repaint("index");
        window.clearTimeout(this.indexTimer);
        this.indexTimer = window.setTimeout(() => {
          void this.plugin.rag.load().then(() => this.repaint("index"));
        }, 800);
        break;
    }
  }

  private refreshVisibility(): void {
    this.legacy?.refresh();
    if (requireApiVersion("1.13.0")) this.refreshDomState();
  }

  private ui(): SettingsUi {
    return {
      isMobile: Platform.isMobile,
      settings: () => this.plugin.settings,
      hasCredential: (id) => providerConfigured(this.s, id),
      freeOfferCount: () => this.providers.freeOfferCount(),
      nav: (row) => this.renderNav(row),
      rail: (row) => this.renderRail(row),
      credential: (id) =>
        this.slot(`cred:${id}`, "providers", (row) => this.providers.paintCredential(row, id)),
      connection: (id) =>
        this.slot(`conn:${id}`, "providers", (row) => this.providers.paintConnection(row, id)),

      newChatModel: (id) =>
        this.slot(`model:${id}`, "providers", (row) => this.providers.paintNewChatModel(row, id)),
      fetchModels: (id) =>
        this.slot(`fetch:${id}`, "providers", (row) => this.providers.paintFetch(row, id)),
      catalog: (id) =>
        this.slot(`catalog:${id}`, "providers", (row) => this.providers.paintCatalog(row, id)),
      freeOffer: this.slot("freeOffer", "providers", (row) =>
        this.paintHint(row, this.providers.freeOfferText())
      ),
      pick: (key, items, tab) =>
        this.slot(`pick:${key}`, tab, (row) => this.paintPick(row, key, items)),
      effortLevel: (level) =>
        this.slot(`effort:${level}`, "chat", (row) => this.paintEffortLevel(row, level)),
      assistantModel: this.slot("assistant", "chat", (row) =>
        this.paintAssistantModel(row)
      ),
      ttsProvider: this.slot("ttsWho", "chat", (row) => this.paintTtsProvider(row)),
      elevenKey: (row) => this.paintElevenKey(row),
      tavilyKey: (row) => this.paintTavilyKey(row),
      spendLimit: (row) => this.paintSpendLimit(row),
      elevenFetch: this.slot("elevenFetch", "chat", (row) => this.paintElevenFetch(row)),
      elevenVoice: this.slot("elevenVoice", "chat", (row) => this.paintElevenVoice(row)),
      testVoice: (row) => this.paintTestVoice(row),
      embeddingModel: this.slot("embedding", "rag", (row) =>
        this.paintEmbeddingModel(row)
      ),
      index: this.slot("index", "rag", (row) => this.paintIndex(row)),
      hint: (text) => (row) => this.paintHint(row, text),
    };
  }

  private slot(id: string, tab: TabId, paint: (row: Setting) => void): RowRender {
    return (row) => {
      const entry: Slot = { row, paint, tab };
      this.slots.set(id, entry);
      paint(row);
      return () => {
        if (this.slots.get(id) === entry) this.slots.delete(id);
      };
    };
  }

  private repaint(id: string): void {
    const entry = this.slots.get(id);
    if (!entry) return;
    entry.row.clear();
    entry.paint(entry.row);
  }

  private prepareRoot(): void {
    const el = this.containerEl;
    el.addClass("corvus-settings-root");
    const tabs = tabsFor(Platform.isMobile);
    if (!tabs.some((t) => t.id === this.tab)) this.tab = tabs[0].id;
    if (!isProviderId(this.provider)) this.provider = PROVIDERS[0].id;
    el.dataset.corvusTab = this.tab;
    el.dataset.corvusProv = this.provider;
  }

  private blurbOf(id: TabId): string {
    const blurb = tabsFor(Platform.isMobile).find((t) => t.id === id)?.blurb;
    return blurb ? tr(blurb) : "";
  }

  private renderNav(row: Setting): () => void {
    this.prepareRoot();

    this.hapticsOff?.();
    const off = hapticsOn(this.containerEl);
    this.hapticsOff = off;

    const el = row.settingEl;
    el.empty();
    el.addClass("corvus-set-block", "corvus-set-navrow");
    const nav = el.createDiv({ cls: "corvus-seg corvus-settings-nav" });
    for (const t of tabsFor(Platform.isMobile)) {
      const active = t.id === this.tab;
      const btn = nav.createEl("button", {
        text: tr(t.label),
        cls: active ? "corvus-seg-item is-active" : "corvus-seg-item",
        attr: { type: "button", "aria-pressed": String(active), "data-tab": t.id },
      });
      btn.onclick = () => this.setTab(t.id);
    }
    const blurb = el.createEl("p", {
      cls: "corvus-settings-blurb",
      text: this.blurbOf(this.tab),
    });
    this.tabBarEl = nav;
    this.blurbEl = blurb;
    this.placeThumb(nav);

    return () => {
      off();
      if (this.hapticsOff === off) this.hapticsOff = null;
      if (this.tabBarEl === nav) this.tabBarEl = null;
      if (this.blurbEl === blurb) this.blurbEl = null;
    };
  }

  private setTab(id: TabId): void {
    if (!tabsFor(Platform.isMobile).some((t) => t.id === id)) return;
    const changed = id !== this.tab;
    this.tab = id;
    this.containerEl.dataset.corvusTab = id;
    if (this.tabBarEl) {
      for (const btn of Array.from(
        this.tabBarEl.querySelectorAll<HTMLElement>(".corvus-seg-item")
      )) {
        const active = btn.dataset.tab === id;
        btn.toggleClass("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      }
      this.placeThumb(this.tabBarEl);
    }
    this.blurbEl?.setText(this.blurbOf(id));

    if (id === "providers" && this.railEl) this.placeThumb(this.railEl);
    if (!changed) return;

    for (const [slotId, slot] of this.slots) {
      if (slot.tab === id) this.repaint(slotId);
    }
    this.refreshVisibility();
  }

  private placeThumb(row: HTMLElement): void {
    const put = () => putThumb(row);
    put();

    row.win.requestAnimationFrame(put);
  }

  private renderRail(row: Setting): () => void {
    const el = row.settingEl;
    el.empty();
    el.addClass("corvus-set-block", "corvus-set-railrow");
    const sub = el.createDiv({ cls: "corvus-seg corvus-settings-subnav" });
    for (const p of PROVIDERS) {
      const active = p.id === this.provider;
      const btn = sub.createEl("button", {
        cls: "corvus-seg-item" + (active ? " is-active" : ""),

        attr: {
          type: "button",
          "aria-pressed": String(active),
          "aria-label": p.name,
          title: p.name,
          "data-provider": p.id,
        },
      });
      const mark = btn.createSpan({ cls: "corvus-seg-logo" });
      setIcon(mark, p.icon);

      mark.createSpan({ cls: "corvus-seg-dot" });
      btn.onclick = () => this.setProvider(p.id);
    }
    this.railEl = sub;
    this.providers.syncReady();
    this.placeThumb(sub);
    return () => {
      if (this.railEl === sub) this.railEl = null;
    };
  }

  private setProvider(id: string): void {
    if (!isProviderId(id)) return;
    const old = this.provider;
    this.provider = id;
    this.containerEl.dataset.corvusProv = id;
    if (this.railEl) {
      for (const btn of Array.from(
        this.railEl.querySelectorAll<HTMLElement>(".corvus-seg-item")
      )) {
        const active = btn.dataset.provider === id;
        btn.toggleClass("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      }
      this.placeThumb(this.railEl);
    }
    if (old === id) return;

    this.providers.resetFilter();

    this.repaint(`catalog:${old}`);
    this.repaint(`catalog:${id}`);
  }

  private get s() {
    return this.plugin.settings;
  }
  private save = () => this.plugin.saveSettings();

  private paintHint(row: Setting, text: string): void {
    const el = row.settingEl;
    el.empty();
    el.addClass("corvus-set-block", "corvus-set-hint");
    el.createEl("p", { cls: "corvus-settings-hint", text });
  }

  private pickButton(
    row: Setting,
    opts: {
      items: PickItem[];
      value: string;
      onPick: (value: string) => void | Promise<void>;

      listen?: (value: string) => string;
    }
  ): void {
    const { items, value, listen } = opts;
    const current = items.find((i) => i.value === value);
    const btn = row.controlEl.createEl("button", {
      cls: "corvus-pick",
      attr: {
        type: "button",
        "aria-haspopup": "menu",
        "aria-label": `${row.nameEl.textContent ?? ""}: ${current?.label ?? value}`,
      },
    });
    const ico = btn.createSpan({ cls: "corvus-pick-ico" });
    if (current?.glyph) {
      ico.addClass("is-glyph");
      ico.setText(current.glyph);
    } else if (current?.icon) {
      setIcon(ico, current.icon);
    }

    btn.createSpan({ cls: "corvus-pick-label", text: current?.label ?? value });
    setIcon(btn.createSpan({ cls: "corvus-pick-chev" }), "chevrons-up-down");
    btn.onclick = (ev) =>
      openActions(
        ev,
        items.map((i) => ({
          label: i.label,
          group: i.group,
          icon: i.icon,
          glyph: i.glyph,
          checked: i.value === value,
          extra: listen && {
            icon: "play",
            label: tr("Play {name}", { name: i.label }),
            run: (b: HTMLButtonElement) => this.playSample(b, i.value, listen(i.value)),
          },
          run: () => {
            if (i.value !== value) void opts.onPick(i.value);
          },
        })),
        { pick: true, onClose: listen && (() => this.stopSample()) }
      );
  }

  private paintPick(row: Setting, key: TextKey, items: () => PickItem[]): void {
    const current = this.readValue(key);
    this.pickButton(row, {
      items: items(),

      value: typeof current === "string" ? current : "",
      onPick: async (v) => {
        await this.writeValue(key, v);
        if (key === "voiceProvider") {
          const cur = this.s.voiceModel;
          if (v === "openai") {
            const bare = cur.replace(/^openai\//, "");
            const next = STT_MODELS.includes(bare) ? bare : STT_MODELS[0];
            if (next !== cur) await this.writeValue("voiceModel", next);
          } else if (v === "openrouter" && cur && !cur.includes("/")) {
            await this.writeValue("voiceModel", `openai/${cur}`);
          }
          this.repaint("pick:voiceModel");
        }
        this.repaint(`pick:${key}`);

        this.refreshVisibility();
      },

      listen: key === "ttsVoice" ? capitalize : undefined,
    });
  }

  private paintEffortLevel(row: Setting, level: EffortLevel): void {
    const s = this.s;

    row.nameEl.querySelector(".corvus-effort-ico")?.remove();
    const ico = row.nameEl.createSpan({ cls: "corvus-effort-ico" });
    setIcon(ico, EFFORT_ICONS[level]);
    row.nameEl.prepend(ico);
    const edited = isLevelEdited(s.effortConfigs, level);
    row.setDesc(levelSummary(s.effortConfigs, level) + (edited ? ` · ${tr("edited")}` : ""));
    row.addButton((b) =>
      b.setButtonText(tr("Edit")).onClick(() => {
        new EffortLevelModal(this.app, this.plugin, level, () =>
          this.repaint(`effort:${level}`)
        ).open();
      })
    );
  }

  private paintAssistantModel(row: Setting): void {
    const s = this.s;
    const target = pickAssistant({
      assistantProvider: s.assistantProvider,
      assistantModel: s.assistantModel,
      favoriteModels: s.favoriteModels,
      activeModels: s.activeModels,
      freeModels: s.freeModels,
    });
    const freeIds = s.freeModels?.openrouter ?? [];

    row.setDesc(
      target
        ? tr("Writes skills and projects for you. Now: {model}", {
            model:
              prettyModelName(target.model) +
              (isFree(target.model, freeIds) ? ` · ${tr("free")}` : ""),
          })
        : tr("Nothing free found yet — run SCAN on OpenRouter, or pick a model here.")
    );

    const candidates = [
      ...new Set([...(s.activeModels?.openrouter ?? []), ...freeIds]),
    ].sort();
    this.pickButton(row, {
      items: [

        {
          value: "",

          label: tr("Automatic — first free model"),
          icon: "wand-sparkles",
        },
        ...candidates.map((id) => ({
          value: id,
          label: isFree(id, freeIds)
            ? `${prettyModelName(id)} · ${tr("free")}`
            : prettyModelName(id),
          icon: modelLogo(id),
        })),
      ],
      value: s.assistantModel ?? "",
      onPick: async (v) => {
        s.assistantModel = v;
        s.assistantProvider = v ? "openrouter" : "";
        await this.save();
        this.repaint("assistant");
      },
    });
  }

  private paintTtsProvider(row: Setting): void {
    const s = this.s;
    this.pickButton(row, {
      items: TTS_PROVIDERS.map((p) => ({
        value: p.id,
        label: ttsReady(this.plugin, p.id)
          ? p.label
          : tr("{provider} (needs {what})", { provider: p.label, what: tr(p.needs) }),

        icon: p.id === "openai" ? "logo-openai" : "audio-waveform",
      })),
      value: s.ttsProvider,
      onPick: async (v) => {
        s.ttsProvider = v;
        await this.save();
        this.repaint("ttsWho");
        this.refreshVisibility();
      },
    });
  }

  private paintElevenKey(row: Setting): void {
    const s = this.s;
    row.addText((t) => {
      t.inputEl.type = "password";
      t.setPlaceholder(tr("key…"))
        .setValue(s.elevenApiKey)
        .onChange(async (v) => {
          s.elevenApiKey = v.trim();
          await this.save();

          this.repaint("ttsWho");
          this.refreshVisibility();
        });
    });
  }

  private paintSpendLimit(row: Setting): void {
    const s = this.s;
    row.addText((t) => {
      t.inputEl.type = "number";
      t.inputEl.min = "0";
      t.inputEl.step = "0.5";
      t.inputEl.inputMode = "decimal";
      t.setPlaceholder(tr("No limit"))
        .setValue(s.dailySpendLimit > 0 ? String(s.dailySpendLimit) : "")
        .onChange(async (v) => {
          const n = Number(v.replace(",", "."));
          s.dailySpendLimit = Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
          await this.save();
        });
    });
  }

  private paintTavilyKey(row: Setting): void {
    const s = this.s;
    row.addText((t) => {
      t.inputEl.type = "password";
      t.setPlaceholder(tr("Starts with tvly"))
        .setValue(s.tavilyApiKey ?? "")
        .onChange(async (v) => {
          s.tavilyApiKey = v.trim();
          await this.save();
        });
    });
  }

  private paintElevenFetch(row: Setting): void {
    row.addButton((b) =>
      b
        .setButtonText(this.fetchingVoices ? tr("Fetching…") : tr("Fetch voices"))
        .setCta()

        .setDisabled(this.fetchingVoices)
        .onClick(() => void this.fetchVoices())
    );
  }

  private paintElevenVoice(row: Setting): void {
    const s = this.s;
    if (s.elevenVoices.length === 0) return;
    this.pickButton(row, {
      items: s.elevenVoices.map((v) => {

        const own = v.category === "cloned" || v.category === "professional";
        return {
          value: v.id,
          label: own ? `${v.name} · ${tr("yours")}` : v.name,
          icon: own ? "user-round" : "audio-lines",
        };
      }),
      value: s.elevenVoice || s.elevenVoices[0].id,
      onPick: async (v) => {
        s.elevenVoice = v;
        await this.save();
        this.repaint("elevenVoice");
      },
      listen: (id) => s.elevenVoices.find((v) => v.id === id)?.name ?? "ElevenLabs",
    });
  }

  private paintTestVoice(row: Setting): void {
    row.addButton((b) =>
      b.setButtonText(tr("Play sample")).onClick(async () => {
        b.setButtonText(tr("Playing…")).setDisabled(true);

        await speak(this.plugin, samplePhrase(this.currentVoiceName(), this.sampleLanguage()), {
          cache: true,
        });
        b.setButtonText(tr("Play sample")).setDisabled(false);
      })
    );
  }

  private playSample(button: HTMLButtonElement, voice: string, name: string): void {
    if (this.sampleButton === button) {
      stopSpeaking();
      return;
    }
    const label = button.getAttribute("aria-label") ?? tr("Play");
    const render = (state: "idle" | "loading" | "playing") => {
      button.toggleClass("is-loading", state === "loading");
      button.toggleClass("is-playing", state === "playing");
      setIcon(button, state === "idle" ? "play" : state === "loading" ? "loader" : "square");
      button.setAttribute("aria-label", state === "idle" ? label : tr("Stop"));
    };
    this.sampleButton = button;
    render("loading");

    void speak(this.plugin, samplePhrase(name, this.sampleLanguage()), {
      voice,
      cache: true,
      onPlaying: () => render("playing"),
    }).finally(() => {
      render("idle");
      if (this.sampleButton === button) this.sampleButton = null;
    });
  }

  private stopSample(): void {
    if (this.sampleButton) stopSpeaking();
  }

  private sampleLanguage(): string {
    return pickSampleLanguage(this.s.voiceLanguage, getLanguage());
  }

  private currentVoiceName(): string {
    const s = this.s;
    if (s.ttsProvider === "eleven") {
      return s.elevenVoices.find((v) => v.id === s.elevenVoice)?.name ?? "ElevenLabs";
    }
    return capitalize(s.ttsVoice);
  }

  private async fetchVoices(): Promise<void> {
    if (this.fetchingVoices) return;
    this.fetchingVoices = true;
    this.repaint("elevenFetch");
    try {
      const voices = await elevenVoices(this.s.elevenApiKey);
      this.s.elevenVoices = voices.map((v) => ({
        id: v.id,
        name: v.name,
        category: v.category,
      }));
      if (!this.s.elevenVoice && voices[0]) this.s.elevenVoice = voices[0].id;
      await this.save();
      const ownCount = voices.filter(
        (v) => v.category === "cloned" || v.category === "professional"
      ).length;
      new Notice(
        (voices.length === 1 ? tr("1 voice") : tr("{n} voices", { n: voices.length })) +
          (ownCount > 0
            ? " · " + (ownCount === 1 ? tr("1 yours") : tr("{n} yours", { n: ownCount }))
            : "") +
          "."
      );
    } catch (err) {
      new Notice(
        tr("Could not load voices: {error}", {
          error: err instanceof Error ? err.message : String(err),
        })
      );
    } finally {
      this.fetchingVoices = false;
      this.repaint("elevenFetch");
      this.repaint("elevenVoice");
      this.refreshVisibility();
    }
  }

  private paintEmbeddingModel(row: Setting): void {
    const s = this.s;
    const specs = getAllEmbeddingModels();
    this.pickButton(row, {
      items: specs.map((spec) => {

        const freeLabel = spec.local
          ? tr("local")
          : spec.provider === "gemini"
            ? geminiHasFreeTier(spec.model)
              ? tr("free tier")
              : ""
            : isTrulyFree(spec.model, s.freeModels?.[spec.provider], spec.free === true)
              ? tr("free")
              : "";
        const extras = [
          freeLabel,
          providerConfigured(this.s, spec.provider)
            ? ""
            : spec.provider === "ollama"
              ? tr("needs Ollama")
              : tr("needs key"),
        ].filter(Boolean);
        return {
          value: spec.model,
          label: [prettyModelName(spec.model), ...extras].join(" · "),
          icon:
            PROVIDERS.find((p) => p.id === spec.provider)?.icon ?? "box",
        };
      }),
      value: s.ragEmbeddingModel,
      onPick: async (v) => {
        const spec = specs.find((m) => m.model === v);
        s.ragEmbeddingModel = v;
        if (spec) s.ragEmbeddingProvider = spec.provider;
        await this.save();
        this.repaint("embedding");

        this.repaint("index");
      },
    });
  }

  private paintIndex(row: Setting): void {
    const s = this.s;
    const size = this.plugin.rag.index?.size ?? 0;

    const pending = pendingIndexUpdate(this.plugin.rag.index ?? null, s);
    const folder = s.ragIndexPath;
    row.setDesc(
      (size === 0
        ? tr("No index yet (folder: {folder}).", { folder })
        : size === 1
          ? tr("Index loaded: 1 chunk (folder: {folder}).", { folder })
          : tr("Index loaded: {n} chunks (folder: {folder}).", { n: size, folder })) +
        (pending ? ` ${pending}` : "")
    );
    row
      .addButton((b) =>
        b
          .setButtonText(this.plugin.rag.indexing ? tr("Cancel indexing") : tr("Index vault"))
          .setCta()
          .onClick(() => void this.runIndex())
      )
      .addButton((b) =>

        markDangerous(b.setButtonText(tr("Delete index")))
          .setDisabled(size === 0 && !this.plugin.rag.index)
          .onClick(async () => {
            await deleteIndex(this.app.vault.adapter, s.ragIndexPath);
            this.plugin.rag.index = null;
            new Notice(tr("Index deleted."));
            this.repaint("index");
          })
      );
  }

  private async runIndex(): Promise<void> {
    const run = this.plugin.rag.run();

    this.repaint("index");
    await run;
    this.repaint("index");
  }
}

import { Notice, Setting, setIcon } from "obsidian";
import type CorvusPlugin from "../../main";
import {
  PROVIDERS,
  isProviderId,
  providerConfigured,
  providerHealth,
  providerMeta,
  type ProviderHealth,
} from "../../core/providersMeta";
import { getModelCapabilities } from "../../providers/modelCapabilities";
import { freeTag, isTrulyFree, type FreeTag } from "../../usage/freeTag";
import { openaiFreeTierForModel } from "../../usage/freeTokens";
import { buildModelCatalog, byVendor, looseByVendor } from "../modelCatalog";
import { MULTI_VENDOR_PROVIDERS } from "../../providers/vendors";
import { prettyModelName } from "../../providers/modelDescriptions";
import { modelLogo } from "../../providers/modelLogo";
import { seedThumb, thumbOf, type Thumb } from "./thumb";
import { uiLocale, mark, tr } from "../../i18n/tr";

export const FAVORITE_LIMIT = 5;

const HEALTH_TEXT: Record<ProviderHealth, string> = {
  off: mark("no credential"),
  unknown: mark("not tested"),
  ok: mark("connected"),
  fail: mark("last test failed"),
};

const CONN_TEXT: Record<string, (detail?: string) => string> = {
  unknown: () => tr("Not tested yet — hit Test to check the credential."),
  testing: () => tr("Talking to the provider…"),
  ok: (d) => tr("Connected. {detail}", { detail: d ?? "" }).trim(),
  fail: (d) => tr("Failed. {detail}", { detail: d ?? "" }).trim(),
};

interface ConnState {
  state: "unknown" | "testing" | "ok" | "fail";
  detail?: string;
}

export interface ProviderSectionHost {
  plugin: CorvusPlugin;
  save: () => Promise<void>;
  repaint: (id: string) => void;
  refreshVisibility: () => void;
  placeThumb: (row: HTMLElement) => void;
  currentProvider: () => string;
  railEl: () => HTMLElement | null;
}

export class ProviderSection {
  private catalog: Record<string, string[]> = {};
  private kind = "all";
  private openFam: string | null = null;
  private openVendor: string | null = null;
  private conn: Record<string, ConnState> = {};
  private fetchingFor: string | null = null;
  private ollamaTimer: number | null = null;

  constructor(private readonly host: ProviderSectionHost) {}

  private get s() {
    return this.host.plugin.settings;
  }

  resetFilter(): void {
    this.kind = "all";
  }

  private connOf(id: string): ConnState {
    const live = this.conn[id];
    if (live) return live;
    const saved = this.s.providerStatus?.[id];
    if (!saved) return { state: "unknown" };
    return { state: saved.ok ? "ok" : "fail", detail: saved.detail };
  }

  private healthOf(id: string): ProviderHealth {
    if (!providerConfigured(this.s, id)) return "off";
    const live = this.conn[id];
    if (live?.state === "ok") return "ok";
    if (live?.state === "fail") return "fail";
    return providerHealth(this.s, id);
  }

  syncReady(): void {
    const rail = this.host.railEl();
    if (!rail) return;
    for (const btn of Array.from(
      rail.querySelectorAll<HTMLElement>(".corvus-seg-item")
    )) {
      const id = btn.dataset.provider;
      if (!id) continue;
      btn.toggleClass("is-ready", providerConfigured(this.s, id));
      const health = this.healthOf(id);
      const dot = btn.querySelector<HTMLElement>(".corvus-seg-dot");
      if (dot) {
        dot.className = `corvus-seg-dot is-${health}`;
        dot.setAttribute("aria-hidden", "true");
      }
      btn.setAttribute(
        "title",
        `${PROVIDERS.find((x) => x.id === id)?.name ?? id} · ${tr(HEALTH_TEXT[health])}`
      );
    }
  }

  paintCredential(row: Setting, providerId: string): void {
    if (!isProviderId(providerId)) return;
    const credential = providerMeta(providerId).credential;
    const s = this.s;

    const changed = () => {
      this.syncReady();
      this.host.repaint(`conn:${providerId}`);
      this.host.refreshVisibility();
    };
    if (credential !== "ollamaEndpoint") {
      const key = credential;
      row.addText((t) => {
        t.inputEl.type = "password";
        t.setPlaceholder(tr("key…"))
          .setValue(s[key])
          .onChange(async (v) => {
            s[key] = v.trim();
            await this.host.save();
            changed();
          });
      });
    } else {
      row.addText((t) =>
        t
          .setPlaceholder("http://localhost:11434")
          .setValue(s.ollamaEndpoint)
          .onChange(async (v) => {
            s.ollamaEndpoint = v.trim();
            await this.host.save();
            changed();
            this.recheckOllamaSoon();
          })
      );
    }
  }

  private recheckOllamaSoon(): void {
    if (this.catalog.ollama) {
      delete this.catalog.ollama;
      this.host.repaint("catalog:ollama");
    }
    if (this.ollamaTimer !== null) window.clearTimeout(this.ollamaTimer);
    this.ollamaTimer = window.setTimeout(() => {
      this.ollamaTimer = null;
      void (async () => {
        const installed = await this.host.plugin.models.syncOllama({ onlyFactoryList: false });
        if (installed === null) return;
        this.catalog.ollama = installed;
        this.host.repaint("catalog:ollama");
        this.host.repaint("model:ollama");

        await this.host.plugin.models.scanEmbeddings("ollama");
        this.host.repaint("embedding");
      })();
    }, 900);
  }

  paintConnection(row: Setting, providerId: string): void {
    const st = this.connOf(providerId);
    row.setDesc(CONN_TEXT[st.state](st.detail));
    row.addButton((b) => {
      b.setButtonText(st.state === "testing" ? tr("Testing…") : tr("Test"))
        .setDisabled(
          st.state === "testing" || !providerConfigured(this.s, providerId)
        )
        .onClick(() => void this.testConnection(providerId));
    });
    row.nameEl.addClass("corvus-conn-name");
    row.nameEl.querySelector(".corvus-conn-dot")?.remove();
    row.nameEl.prepend(row.nameEl.createSpan({ cls: `corvus-conn-dot is-${st.state}` }));
    row.descEl.removeClass("is-unknown", "is-testing", "is-ok", "is-fail");
    row.descEl.addClass("corvus-conn-desc", `is-${st.state}`);
  }

  private async testConnection(providerId: string): Promise<void> {
    if (this.conn[providerId]?.state === "testing") return;
    this.conn[providerId] = { state: "testing" };
    this.host.repaint(`conn:${providerId}`);
    try {
      const endpointBefore = this.s.ollamaEndpoint;
      const models = await this.host.plugin.models.scanModels(providerId);

      const sameEndpoint = providerId !== "ollama" || this.s.ollamaEndpoint === endpointBefore;
      if (sameEndpoint && (models.length > 0 || providerId === "ollama")) {
        this.catalog[providerId] = models;
      }
      this.conn[providerId] = {
        state: "ok",
        detail:
          models.length === 0
            ? tr("The provider answered, but listed no models.")
            : models.length === 1
              ? tr("1 model available.")
              : tr("{n} models available.", { n: models.length }),
      };
    } catch (err) {
      this.conn[providerId] = {
        state: "fail",
        detail: err instanceof Error ? err.message : String(err),
      };
    }

    const now = this.conn[providerId];
    (this.s.providerStatus ??= {})[providerId] = {
      ok: now.state === "ok",
      at: Date.now(),
      detail: now.detail,
    };
    await this.host.save();
    this.host.repaint(`conn:${providerId}`);
    this.host.repaint(`catalog:${providerId}`);
    this.host.repaint(`model:${providerId}`);
    this.syncReady();
    if (providerId === "openai") this.freeOfferChanged();
  }

  paintNewChatModel(row: Setting, providerId: string): void {
    if (!isProviderId(providerId)) return;
    const field = providerMeta(providerId).model;
    row.addText((t) =>
      t.setValue(this.s[field]).onChange(async (v) => {
        const m = v.trim();
        if (!m) return;
        this.s[field] = m;
        this.addToList("activeModels", providerId, m);
        await this.host.save();
      })
    );
  }

  paintFetch(row: Setting, providerId: string): void {
    const busy = this.fetchingFor === providerId;
    row.addButton((b) =>
      b
        .setButtonText(busy ? tr("Fetching…") : tr("Fetch models"))
        .setCta()
        .setDisabled(this.fetchingFor !== null)
        .onClick(() => void this.fetchModels(providerId))
    );
  }

  private async fetchModels(providerId: string): Promise<void> {
    if (this.fetchingFor) return;
    this.fetchingFor = providerId;
    this.host.repaint(`fetch:${providerId}`);
    this.host.repaint(`catalog:${providerId}`);
    try {
      const endpointBefore = this.s.ollamaEndpoint;
      const [models, embeds, transcriptions] = await Promise.all([
        this.host.plugin.models.scanModels(providerId),
        this.host.plugin.models.scanEmbeddings(providerId),
        this.host.plugin.models.scanTranscriptions(providerId),
      ]);

      if (providerId === "ollama" && this.s.ollamaEndpoint !== endpointBefore) return;
      this.catalog[providerId] = models;

      if (embeds.length > 0 || providerId === "ollama") this.host.repaint("embedding");
      if (transcriptions.length > 0) this.host.repaint("pick:voiceModel");

      const freeCount = models.filter((m) => this.freeTagFor(providerId, m) !== null).length;
      const parts = [
        models.length === 1
          ? tr("1 model found")
          : tr("{n} models found", { n: models.length }),
        ...(freeCount > 0 ? [tr("{n} free", { n: freeCount })] : []),
        ...(embeds.length > 0
          ? [tr("{n} for Vault Q&A embeddings", { n: embeds.length })]
          : []),
        ...(transcriptions.length > 0
          ? [tr("{n} for voice transcription", { n: transcriptions.length })]
          : []),
      ];
      new Notice(
        models.length > 0
          ? `${parts.join(" · ")}.`
          : tr("No models returned — check the key or the endpoint.")
      );
    } catch (err) {
      console.error("[corvus] scanModels failed:", err);
      new Notice(
        tr("Fetch failed: {error}", {
          error: err instanceof Error ? err.message : String(err),
        })
      );
    } finally {
      this.fetchingFor = null;
      this.host.repaint(`fetch:${providerId}`);
      this.host.repaint(`catalog:${providerId}`);
      this.host.repaint(`model:${providerId}`);
      if (providerId === "openai") this.freeOfferChanged();
    }
  }

  freeOfferCount(): number {
    return (this.catalog.openai ?? this.s.activeModels.openai ?? []).filter(
      (m) => openaiFreeTierForModel(m) !== null
    ).length;
  }

  freeOfferText(): string {
    const n = this.freeOfferCount();
    return n === 1
      ? tr("1 model in this list would get a daily quota — it is the one marked with a \"+\".")
      : tr(
          "{n} models in this list would get a daily quota — they are the ones marked with a \"+\".",
          { n }
        );
  }

  private freeOfferChanged(): void {
    this.host.repaint("freeOffer");
    this.host.refreshVisibility();
  }

  paintCatalog(row: Setting, providerId: string): void {
    const el = row.settingEl;

    const oldFilter = el.querySelector<HTMLElement>(".corvus-models-filter");
    const thumb = oldFilter ? thumbOf(oldFilter) : null;
    el.empty();
    el.addClass("corvus-set-block", "corvus-set-catalog");
    if (providerId !== this.host.currentProvider()) return;
    this.drawModels(el.createDiv({ cls: "corvus-models" }), providerId, thumb);
  }

  private drawModels(
    list: HTMLElement,
    providerId: string,
    thumb?: Thumb | null
  ): void {
    const redraw = () => this.host.repaint(`catalog:${providerId}`);

    const shown = this.s.activeModels[providerId] ?? [];
    const favs = this.s.favoriteModels?.[providerId] ?? [];
    const models = Array.from(
      new Set([...(this.catalog[providerId] ?? []), ...shown, ...favs])
    ).sort();

    if (models.length === 0) {
      list.createEl("p", {
        cls: "corvus-models-empty",
        text:
          this.fetchingFor === providerId
            ? tr("Fetching…")
            : tr("No models yet — fetch the catalog, or type one in the field above."),
      });
      return;
    }

    const head = list.createDiv({ cls: "corvus-models-head" });
    head.createSpan({
      text: models.length === 1 ? tr("1 model") : tr("{n} models", { n: models.length }),
    });
    head.createSpan({
      cls: "corvus-models-legend",
      text: tr("Show · Favorite ({n}/{max})", { n: favs.length, max: FAVORITE_LIMIT }),
    });

    const groups = buildModelCatalog(providerId, models);
    if (
      this.kind !== "all" &&
      this.kind !== "free" &&
      !groups.some((g) => g.id === this.kind)
    ) {
      this.kind = "all";
    }

    if (favs.length > 0) {
      const sec = list.createDiv({ cls: "corvus-models-fav" });
      const favHead = sec.createDiv({ cls: "corvus-models-fav-head" });
      const ico = favHead.createSpan({ cls: "corvus-models-fav-ico" });
      setIcon(ico, "star");
      favHead.createSpan({ text: tr("Favorites") });
      favHead.createSpan({
        cls: "corvus-model-section-count",
        text: `${favs.length}/${FAVORITE_LIMIT}`,
      });
      for (const m of [...favs].sort()) this.modelRow(sec, providerId, m, redraw);
    }

    const freeIds = models.filter((m) => this.freeTagFor(providerId, m) !== null);
    if (freeIds.length > 0) {
      head.firstElementChild?.setText(
        models.length === 1
          ? tr("1 model · {free} free", { free: freeIds.length })
          : tr("{n} models · {free} free", { n: models.length, free: freeIds.length })
      );
    }

    if (groups.length > 1 || freeIds.length > 0) {
      const filter = list.createDiv({ cls: "corvus-seg corvus-models-filter" });
      seedThumb(filter, thumb);
      const items = [
        { id: "all", label: tr("All"), icon: "layers" },
        ...(freeIds.length > 0
          ? [{ id: "free", label: tr("Free"), icon: "gift" }]
          : []),
        ...groups.map((g) => ({ id: g.id, label: g.label, icon: g.icon })),
      ];
      for (const it of items) {
        const active = it.id === this.kind;
        const btn = filter.createEl("button", {
          cls: "corvus-seg-item" + (active ? " is-active" : ""),
          attr: {
            type: "button",
            "aria-pressed": String(active),
            "aria-label": it.label,
            title: it.label,
          },
        });
        const markEl = btn.createSpan({ cls: "corvus-seg-ico" });
        setIcon(markEl, it.icon);

        if (active) btn.createSpan({ cls: "corvus-seg-label", text: it.label });
        btn.onclick = () => {
          this.kind = it.id;
          redraw();
        };
      }
      this.host.placeThumb(filter);
    }

    const multi = MULTI_VENDOR_PROVIDERS.has(providerId);

    const panes: { key: string; sec: HTMLElement; wrap: HTMLElement }[] = [];
    const vendors: { key: string; sec: HTMLElement; body: HTMLElement }[] = [];
    const applyOpen = () => {
      for (const pane of panes) {
        const closed = pane.key !== this.openFam;
        pane.sec.toggleClass("is-closed", closed);
        pane.wrap.toggleClass("is-closed", closed);
        pane.sec.setAttribute("aria-expanded", String(!closed));
      }
      for (const v of vendors) {
        const closed = v.key !== this.openVendor;
        v.sec.toggleClass("is-closed", closed);
        v.body.toggleClass("is-closed", closed);
        v.sec.setAttribute("aria-expanded", String(!closed));
      }
    };

    const vendorSection = (vendorKey: string, label: string, total: number, sampleModel: string) => {
      const key = `${providerId}:v:${vendorKey}`;
      const closed = key !== this.openVendor;
      const sec = list.createEl("button", {
        cls: closed ? "corvus-model-vendor is-closed" : "corvus-model-vendor",
        attr: { type: "button", "aria-expanded": String(!closed) },
      });
      setIcon(sec.createSpan({ cls: "corvus-model-vendor-ico" }), modelLogo(sampleModel));
      sec.createSpan({ cls: "corvus-model-vendor-name", text: label });
      sec.createSpan({ cls: "corvus-model-section-count", text: String(total) });
      setIcon(sec.createSpan({ cls: "corvus-model-section-chev" }), "chevron-down");
      const body = list.createDiv({
        cls: closed ? "corvus-model-vendor-body is-closed" : "corvus-model-vendor-body",
      });
      vendors.push({ key, sec, body });
      sec.onclick = () => {
        this.openVendor = this.openVendor === key ? null : key;
        applyOpen();
      };
      return body;
    };

    const familySection = (
      host: HTMLElement,
      key: string,
      g: { id: string; label: string; icon: string },
      fam: { id: string; label: string; icon: string; models: string[] }
    ) => {
      const orphan = fam.id === "other";
      const closed = key !== this.openFam;
      const sec = host.createEl("button", {
        cls: closed ? "corvus-model-section is-closed" : "corvus-model-section",
        attr: { type: "button", "aria-expanded": String(!closed) },
      });
      const markEl = sec.createSpan({ cls: "corvus-model-section-ico" });
      setIcon(markEl, orphan ? g.icon : fam.icon);
      sec.createSpan({
        cls: "corvus-model-section-name",
        text: orphan ? g.label : fam.label,
      });

      if (this.kind === "all" && !orphan) {
        sec.createSpan({ cls: "corvus-model-section-role", text: g.label });
      }
      sec.createSpan({
        cls: "corvus-model-section-count",
        text: String(fam.models.length),
      });
      const chev = sec.createSpan({ cls: "corvus-model-section-chev" });
      setIcon(chev, "chevron-down");

      const wrap = host.createDiv({
        cls: closed ? "corvus-model-fam is-closed" : "corvus-model-fam",
      });
      for (const m of fam.models) this.modelRow(wrap, providerId, m, redraw);

      panes.push({ key, sec, wrap });
      sec.onclick = () => {
        this.openFam = this.openFam === key ? null : key;
        applyOpen();
      };
    };

    if (this.kind === "free") {
      const note = this.freeNote(providerId);
      if (note) list.createEl("p", { cls: "corvus-models-free-note", text: note });
      if (freeIds.length === 0) {
        list.createEl("p", {
          cls: "corvus-models-empty",
          text: tr("Nothing free in this catalog."),
        });
        return;
      }
      if (!multi) {
        const wrap = list.createDiv({ cls: "corvus-model-fam" });
        for (const m of freeIds) this.modelRow(wrap, providerId, m, redraw);
        return;
      }
      for (const v of looseByVendor(freeIds)) {
        const body = vendorSection(v.vendor.key, v.vendor.name, v.models.length, v.models[0]);
        const wrap = body.createDiv({ cls: "corvus-model-fam" });
        for (const m of v.models) this.modelRow(wrap, providerId, m, redraw);
      }
      return;
    }

    const visible =
      this.kind === "all" ? groups : groups.filter((g) => g.id === this.kind);

    if (!multi) {
      for (const g of visible) {
        for (const fam of g.families) {
          familySection(list, `${providerId}:${g.id}:${fam.id}`, g, fam);
        }
      }
      return;
    }

    for (const v of byVendor(visible)) {
      const body = vendorSection(
        v.vendor.key,
        v.vendor.name,
        v.total,
        v.sections[0].family.models[0]
      );
      if (v.sections.length === 1) {
        const wrap = body.createDiv({ cls: "corvus-model-fam" });
        for (const m of v.sections[0].family.models) this.modelRow(wrap, providerId, m, redraw);
        continue;
      }
      for (const s of v.sections) {
        familySection(
          body,
          `${providerId}:${v.vendor.key}:${s.roleId}:${s.family.id}`,
          { id: s.roleId, label: s.roleLabel, icon: s.roleIcon },
          s.family
        );
      }
    }
  }

  private freeTagFor(providerId: string, m: string): FreeTag | null {
    return freeTag(providerId, m, {
      free: isTrulyFree(
        m,
        this.s.freeModels?.[providerId],
        getModelCapabilities(providerId, m).free === true
      ),
      dataSharing: this.s.openaiDataSharing === true,
      tier: this.s.openaiTier ?? 1,
      quota: this.s.freeQuota?.[providerId],
    });
  }

  private freeNote(providerId: string): string | null {
    if (providerId === "openrouter") {
      const c = this.s.freeQuota?.[providerId];
      if (!c) {
        return tr(
          "No cost, checked by price, not by the \":free\" in the name. They share 20 requests a minute and 50 a day (1,000 once you've bought $10 in credits)."
        );
      }
      const n = c.limit.toLocaleString(uiLocale());
      return c.limit >= 1000
        ? tr(
            "No cost, checked by price, not by the \":free\" in the name. They share 20 requests a minute and {n} a day on this key.",
            { n }
          )
        : tr(
            "No cost, checked by price, not by the \":free\" in the name. They share 20 requests a minute and {n} a day on this key (1,000 once you've bought $10 in credits).",
            { n }
          );
    }
    if (providerId === "nim") {
      return tr(
        "No cost: the models NVIDIA marks as Free Endpoint, for development and testing, 40 requests a minute. The rest of NIM isn't part of the free tier."
      );
    }
    return null;
  }

  private modelRow(
    host: HTMLElement,
    providerId: string,
    m: string,
    redraw: () => void
  ): void {
    const shown = this.s.activeModels[providerId] ?? [];
    const favs = this.s.favoriteModels?.[providerId] ?? [];

    const row = host.createDiv({ cls: "corvus-model-row" });
    const info = row.createDiv({ cls: "corvus-model-info" });
    const title = info.createDiv({ cls: "corvus-model-name" });
    title.createSpan({ text: prettyModelName(m) });

    const tag = this.freeTagFor(providerId, m);
    if (tag) {
      title.createSpan({
        cls: `corvus-tag is-free is-${tag.kind}`,
        text: tag.label,
        attr: { title: tag.detail },
      });
    }
    info.createDiv({ cls: "corvus-model-id", text: m });

    const actions = row.createDiv({ cls: "corvus-model-actions" });

    const isShown = shown.includes(m);
    const showBtn = actions.createEl("button", {
      cls: isShown ? "corvus-model-toggle is-on" : "corvus-model-toggle",
      text: tr("Show"),
      attr: {
        type: "button",
        "aria-pressed": String(isShown),
        title: tr("Appears in this provider's model list"),
      },
    });
    showBtn.onclick = async () => {
      this.toggleInList("activeModels", providerId, m);
      await this.host.save();
      redraw();
    };

    const isFav = favs.includes(m);
    const favBtn = actions.createEl("button", {
      cls: isFav ? "corvus-model-toggle is-fav" : "corvus-model-toggle",
      attr: {
        type: "button",
        "aria-pressed": String(isFav),
        title: tr("Appears on the new-chat screen (max {n})", { n: FAVORITE_LIMIT }),
      },
    });
    setIcon(favBtn, isFav ? "star" : "star-off");
    favBtn.onclick = async () => {
      const list = this.s.favoriteModels?.[providerId] ?? [];
      if (!list.includes(m) && list.length >= FAVORITE_LIMIT) {
        new Notice(
          tr("{n} favorites per provider is the limit — unstar one first.", {
            n: FAVORITE_LIMIT,
          })
        );
        return;
      }
      this.toggleInList("favoriteModels", providerId, m);

      if (this.s.favoriteModels[providerId]?.includes(m)) {
        this.addToList("activeModels", providerId, m);
      }
      await this.host.save();
      redraw();
    };
  }

  private addToList(
    field: "activeModels" | "favoriteModels",
    providerId: string,
    model: string
  ): void {
    const map = (this.s[field] ??= {});
    const list = map[providerId] ?? [];
    if (!list.includes(model)) map[providerId] = [model, ...list];
  }

  private toggleInList(
    field: "activeModels" | "favoriteModels",
    providerId: string,
    model: string
  ): void {
    const map = (this.s[field] ??= {});
    const list = map[providerId] ?? [];
    map[providerId] = list.includes(model)
      ? list.filter((x) => x !== model)
      : [model, ...list];
  }
}

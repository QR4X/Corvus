import type CorvusPlugin from "../../main";
import type { ChatSession } from "../../core/session";
import {
  PROVIDERS,
  providerBlockedReason,
  providerHealth,
} from "../../core/providersMeta";
import { prettyModelName } from "../../providers/modelDescriptions";
import {
  EFFORT_LEVELS,
  EFFORT_LABELS,
  describeEffort,
  type EffortLevel,
} from "../../core/effort";
import { Icon } from "../Icon";
import {
  Sheet,
  SheetGroup,
  SheetNavRow,
  SheetToggleRow,
  SheetNote,
  SheetRow,
  SheetSearch,
  SheetSeg,
} from "../Sheet";
import { filterModels } from "../modelGroups";
import { FAVORITE_LIMIT } from "../settings/providerSection";
import { mark, tr } from "../../i18n/tr";
import { ModelList, ModelRow } from "./ModelPicker";

const MODEL_SHEET_TITLE: Record<string, string> = {
  root: mark("Select model"),
  list: mark("All models"),
  effort: mark("Effort"),
};

export function ModelSheet({
  plugin,
  session,
  open,
  onClose,
  modelView,
  onModelView,
  pickProvider,
  onPickProvider,
  modelQuery,
  onModelQuery,
  modelTab,
  onModelTab,
  providerActive,
  providerCatalog,
  allModels,
  favorites,
  rest,
  effort,
  onBlockedTap,
  onToggleFavorite,
  onChooseModel,
}: {
  plugin: CorvusPlugin;
  session: ChatSession;
  open: boolean;
  onClose: () => void;
  modelView: "root" | "list" | "effort";
  onModelView: (v: "root" | "list" | "effort") => void;
  pickProvider: string;
  onPickProvider: (id: string) => void;
  modelQuery: string;
  onModelQuery: (v: string) => void;
  modelTab: string;
  onModelTab: (v: string) => void;
  providerActive: string[];
  providerCatalog: string[];
  allModels: string[];
  favorites: string[];
  rest: string[];
  effort: EffortLevel;
  onBlockedTap: (id: string, reason: string, insisted: boolean) => Promise<void>;
  onToggleFavorite: (m: string) => Promise<void>;
  onChooseModel: (m: string) => void;
}) {
  const cfg = session.config;
  return (
    <Sheet
      title={tr(MODEL_SHEET_TITLE[modelView])}
      open={open}
      onClose={onClose}
      onBack={modelView === "root" ? undefined : () => onModelView("root")}
      startFull
    >
      {modelView === "root" && (
        <SheetSeg
          label={tr("Provider")}
          activeId={pickProvider}
          onPick={onPickProvider}
          onBlocked={(id, reason, insisted) =>
            void onBlockedTap(id, reason, insisted)
          }
          items={PROVIDERS.map((p) => ({
            id: p.id,
            icon: p.icon,
            label: p.name,
            health: providerHealth(plugin.settings, p.id),
            blocked: providerBlockedReason(plugin.settings, p.id),
          }))}
        />
      )}

      {modelView === "root" && (
        <SheetSearch
          value={modelQuery}
          placeholder={tr("Search models")}
          found={
            modelQuery.trim()
              ? filterModels(allModels, modelQuery, prettyModelName).length
              : undefined
          }
          onChange={onModelQuery}
        />
      )}

      {modelView === "effort" ? (
        <SheetGroup>
          {EFFORT_LEVELS.map((l) => (
            <SheetRow
              key={l}
              title={tr(EFFORT_LABELS[l])}
              note={describeEffort(l, plugin.settings.effortConfigs)}
              tag={l === plugin.settings.defaultEffort ? tr("Default") : undefined}
              selected={l === cfg.effort}
              onClick={() => {
                session.setEffort(l);
                onClose();
              }}
            />
          ))}
        </SheetGroup>
      ) : modelView === "list" ||
        (modelView === "root" && modelQuery.trim().length > 0) ? (
        <ModelList
          provider={pickProvider}
          models={providerActive}
          catalog={providerCatalog}
          current={pickProvider === cfg.provider ? cfg.model : ""}
          query={modelQuery}
          onQuery={onModelQuery}
          tab={modelTab}
          onTab={onModelTab}
          favorites={favorites}
          onToggleFavorite={(m) => void onToggleFavorite(m)}
          onPick={onChooseModel}
          searchable={modelView !== "root"}
        />
      ) : (
        <>
          {favorites.length > 0 ? (
            <SheetGroup>
              {favorites.map((m) => (
                <ModelRow
                  key={m}
                  provider={pickProvider}
                  model={m}
                  selected={m === cfg.model && pickProvider === cfg.provider}
                  favorite
                  onToggleFavorite={() => void onToggleFavorite(m)}
                  onClick={() => onChooseModel(m)}
                />
              ))}
            </SheetGroup>
          ) : (
            <SheetGroup>
              <SheetNote>
                {rest.length > 0
                  ? tr(
                      "No favorites yet. Star up to {n} models in Settings, or open the full list.",
                      { n: FAVORITE_LIMIT }
                    )
                  : tr(
                      "Nothing marked yet. Pick what shows here in Settings → Providers."
                    )}
              </SheetNote>
            </SheetGroup>
          )}
          <div className="corvus-effort-inline">
            <div className="corvus-effort-inline-head">
              <Icon name="timer" size={14} />
              <span className="corvus-field-label">{tr("Effort")}</span>
              <span className="corvus-effort-inline-desc">
                {describeEffort(effort, plugin.settings.effortConfigs)}
              </span>
            </div>
            <div
              className="corvus-effort-pills"
              role="radiogroup"
              aria-label={tr("Effort")}
            >
              {EFFORT_LEVELS.map((l) => {
                const active = l === cfg.effort;
                return (
                  <button
                    key={l}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={
                      active
                        ? "corvus-mode-chip is-active"
                        : "corvus-mode-chip"
                    }
                    onClick={() => session.setEffort(l)}
                  >
                    <span>{tr(EFFORT_LABELS[l])}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <SheetGroup>
            {rest.length > 0 && (
              <SheetNavRow
                icon="list"
                title={tr("All models")}
                note={`${allModels.length}`}
                onClick={() => onModelView("list")}
              />
            )}
            <SheetToggleRow
              icon="library"
              title={tr("Use my notes")}
              note={cfg.vault ? tr("On") : tr("Off")}
              on={cfg.vault}
              onToggle={(on) => session.setVault(on)}
            />
          </SheetGroup>
        </>
      )}
    </Sheet>
  );
}

export function EffortSheet({
  plugin,
  session,
  open,
  onClose,
}: {
  plugin: CorvusPlugin;
  session: ChatSession;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Sheet title={tr("Effort")} open={open} onClose={onClose}>
      <SheetGroup>
        {EFFORT_LEVELS.map((l) => (
          <SheetRow
            key={l}
            title={tr(EFFORT_LABELS[l])}
            note={describeEffort(l, plugin.settings.effortConfigs)}
            tag={l === plugin.settings.defaultEffort ? tr("Default") : undefined}
            selected={l === session.config.effort}
            onClick={() => {
              session.setEffort(l);
              onClose();
            }}
          />
        ))}
      </SheetGroup>
    </Sheet>
  );
}

import { useMemo } from "react";
import { getModelCard, prettyModelName } from "../../providers/modelDescriptions";
import { modelLogo } from "../../providers/modelLogo";
import { filterModels, groupModels, mergeModelOptions } from "../modelGroups";
import { SheetGroup, SheetNote, SheetRow, SheetSearch, SheetTabs } from "../Sheet";
import { tr } from "../../i18n/tr";

export function ModelRow({
  provider,
  model,
  selected,
  favorite,
  onToggleFavorite,
  onClick,
}: {
  provider: string;
  model: string;
  selected: boolean;
  favorite?: boolean;
  onToggleFavorite?: () => void;
  onClick: () => void;
}) {
  const card = getModelCard(provider, model);
  return (
    <SheetRow
      title={prettyModelName(model)}
      note={card.goodFor ?? card.description}
      icon={modelLogo(model)}
      selected={selected}
      action={
        onToggleFavorite
          ? {
              icon: favorite ? "star" : "star-off",
              label: favorite ? tr("Remove from favorites") : tr("Add to favorites"),
              on: favorite,
              onClick: onToggleFavorite,
            }
          : undefined
      }
      onClick={onClick}
    />
  );
}

export function ModelList({
  provider,
  models,
  catalog,
  current,
  query,
  onQuery,
  tab,
  onTab,
  favorites,
  onToggleFavorite,
  onPick,
  searchable = true,
}: {
  provider: string;
  models: string[];
  catalog: string[];
  current: string;
  query: string;
  onQuery: (v: string) => void;
  tab: string;
  onTab: (id: string) => void;
  favorites: string[];
  onToggleFavorite: (m: string) => void;
  onPick: (m: string) => void;
  searchable?: boolean;
}) {
  const all = useMemo(
    () => mergeModelOptions(models, catalog),
    [models, catalog]
  );
  const filtered = useMemo(
    () => filterModels(all, query, prettyModelName),
    [all, query]
  );
  const groups = useMemo(
    () => groupModels(provider, filtered),
    [provider, filtered]
  );

  const activeGroup = groups.find((g) => g.label === tab) ?? groups[0];

  const SEARCH_MIN = 8;
  return (
    <>
      {searchable && all.length >= SEARCH_MIN && (
        <SheetSearch
          value={query}
          placeholder={tr("Search models")}
          found={filtered.length}
          onChange={onQuery}
        />
      )}
      {groups.length > 1 && (
        <SheetTabs
          label={tr("Model category")}
          activeId={activeGroup?.label ?? ""}
          items={groups.map((g) => ({
            id: g.label,
            label: tr(g.label),
            count: g.models.length,
          }))}
          onPick={onTab}
        />
      )}
      {activeGroup && (
        <SheetGroup>
          {activeGroup.models.map((m) => (
            <ModelRow
              key={m}
              provider={provider}
              model={m}
              selected={m === current}
              favorite={favorites.includes(m)}
              onToggleFavorite={() => onToggleFavorite(m)}
              onClick={() => onPick(m)}
            />
          ))}
        </SheetGroup>
      )}
      {filtered.length === 0 && (
        <SheetGroup>
          <SheetNote>{tr("No model matches that.")}</SheetNote>
        </SheetGroup>
      )}
    </>
  );
}

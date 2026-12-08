import { useEffect, useMemo, useReducer, useState, type ReactNode } from "react";
import { Notice, TFile, normalizePath } from "obsidian";
import type CorvusPlugin from "../main";
import { skillModes, type Skill } from "../skills/skills";
import {
  EMPTY_SKILL_DRAFT,
  skillFileName,
  skillMarkdown,
  skillProblem,
  type SkillDraft,
} from "../skills/skillFile";
import { ensureFolder } from "../core/vaultFs";
import { SKILLS_FOLDER } from "../core/vaultPaths";
import { ConfirmModal } from "./modals";
import { Icon } from "./Icon";
import { Sheet, SheetSearch, useSheetFull } from "./Sheet";
import { Segmented } from "./Segmented";
import { projectColor } from "../projects";
import { SheetProgress, SheetSubmit, SheetWizardFoot } from "./SheetForm";
import { wizardFoot } from "./wizard";
import { SkillForm, SKILL_STEPS } from "./SkillSheet";
import { openActions } from "./menu";
import { MODULES, relativeShort } from "./modules";
import { CHAT_MODES, isChatMode, type ChatMode } from "../core/session";
import { mark, tr } from "../i18n/tr";

const MODE_RING_COLOR: Record<ChatMode, string> = {
  chat: "var(--corvus-mode-chat)",
  "vault-qa": "var(--corvus-mode-vault)",
  agent: "var(--corvus-mode-agent)",
};

const TABS: Array<{ id: string; label: string }> = [
  { id: "all", label: mark("All") },
  ...CHAT_MODES.map((m) => ({ id: m, label: MODULES[m].short })),
];

export function SkillsView({
  plugin,
  open,
  onUse,
  onClose,
}: {
  plugin: CorvusPlugin;
  open: boolean;
  onUse: (skill: Skill) => void;
  onClose: () => void;
}) {
  const [, force] = useReducer((n: number) => n + 1, 0);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("all");
  const [draft, setDraft] = useState<SkillDraft | null>(null);

  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [openSkillId, setOpenSkillId] = useState<string | null>(null);
  const [compactList, setCompactList] = useState(false);

  const [step, setStep] = useState(0);

  const [browsing, setBrowsing] = useState(false);

  useEffect(() => {
    if (!open) return;
    void plugin.reloadSkills().then(() => force());
    return plugin.onSettingsChange(force);
  }, [plugin, open]);

  const skills = plugin.skills;
  const folder = plugin.settings.skillsPath || SKILLS_FOLDER;
  const openSkill = skills.find((s) => s.id === openSkillId) ?? null;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();

    const inMode =
      tab === "all"
        ? skills
        : skills.filter((s) => {
            const ms = skillModes(s);
            return ms.length === 0 || (isChatMode(tab) && ms.includes(tab));
          });
    if (!q) return inMode;
    return inMode.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.body.toLowerCase().includes(q)
    );
  }, [skills, query, tab]);

  const problem = draft
    ? skillProblem(
        draft,
        skills.map((s) => s.path),
        editingPath ?? undefined
      )
    : null;

  const openNote = (path: string) => {
    const f = plugin.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) void plugin.app.workspace.getLeaf(true).openFile(f);
    else new Notice(tr("Not found: {path}", { path }));
  };

  const startCreate = () => {
    setEditingPath(null);
    setStep(0);
    setBrowsing(false);
    setDraft(EMPTY_SKILL_DRAFT);
  };

  const startEdit = (s: Skill) => {
    setEditingPath(s.path);
    setBrowsing(false);
    const ms = skillModes(s);
    setDraft({
      name: s.name,
      description: s.description,
      icon: s.icon,
      color: s.color,
      mode: ms.length === 1 ? ms[0] : "",
      modes: ms.length > 0 ? ms : undefined,
      body: s.body,
    });
  };

  const closeForm = () => {
    setDraft(null);
    setEditingPath(null);
    setBrowsing(false);
    setStep(0);
  };

  const save = async () => {
    if (!draft || problem) return;
    const targetPath = normalizePath(`${folder}/${skillFileName(draft.name)}`);
    const content = skillMarkdown(draft);
    try {
      await ensureFolder(plugin.app.vault.adapter, folder);
      const existing = editingPath
        ? plugin.app.vault.getAbstractFileByPath(editingPath)
        : null;
      if (existing instanceof TFile) {
        if (existing.path !== targetPath) {
          await plugin.app.fileManager.renameFile(existing, targetPath);
        }
        const file = plugin.app.vault.getAbstractFileByPath(targetPath);
        if (file instanceof TFile) {
          await plugin.app.vault.modify(file, content);
        }
      } else {
        await plugin.app.vault.create(targetPath, content);
      }
      await plugin.reloadSkills();
      closeForm();
      force();
    } catch (err) {
      new Notice(
        tr("Could not save the skill: {error}", {
          error: err instanceof Error ? err.message : String(err),
        })
      );
    }
  };

  const updateSkillModes = async (s: Skill, next: ChatMode[]) => {
    const f = plugin.app.vault.getAbstractFileByPath(s.path);
    if (!(f instanceof TFile)) return;
    const normalized =
      next.length === 0 || next.length === CHAT_MODES.length ? [] : next;
    const nextDraft: SkillDraft = {
      name: s.name,
      description: s.description,
      icon: s.icon,
      color: s.color,
      mode: normalized.length === 1 ? normalized[0] : "",
      modes: normalized.length > 0 ? normalized : undefined,
      body: s.body,
    };
    try {
      await plugin.app.vault.modify(f, skillMarkdown(nextDraft));
      await plugin.reloadSkills();
      force();
    } catch (err) {
      new Notice(
        tr("Could not update modes: {error}", {
          error: err instanceof Error ? err.message : String(err),
        })
      );
    }
  };

  const deleteSkill = async (s: Skill) => {
    const ok = await new ConfirmModal(plugin.app, {
      title: tr("Delete \"{name}\"?", { name: s.name }),
      body: tr("The note goes to the trash — you can get it back from there."),
      confirmLabel: tr("Delete"),
      danger: true,
    }).openAndWait();
    if (!ok) return;
    const f = plugin.app.vault.getAbstractFileByPath(s.path);
    if (f) await plugin.app.fileManager.trashFile(f);
    if (openSkillId === s.id) setOpenSkillId(null);
    await plugin.reloadSkills();
    force();
  };

  const seedExamples = async () => {
    const n = await plugin.seedExampleSkills();
    new Notice(
      n === 1
        ? tr("1 example skill created.")
        : n > 1
          ? tr("{n} example skills created.", { n })
          : tr("The examples are already here.")
    );
    force();
  };

  const inForm = draft !== null;

  const creating = inForm && editingPath === null;

  const footer = browsing ? (

    undefined
  ) : creating ? (
    <SheetWizardFoot
      current={step}
      total={SKILL_STEPS.length}
      onStep={setStep}
      problem={problem}
      label={tr("Create skill")}
      onSubmit={() => void save()}
    />
  ) : inForm ? (
    <SheetSubmit
      label={tr("Save skill")}
      problem={problem}
      onSubmit={() => void save()}
    />
  ) : openSkill ? (
    <div className="corvus-skill-detail-foot">
      <button
        type="button"
        className="corvus-mode-chip"
        onClick={() => startEdit(openSkill)}
      >
        <Icon name="pencil" size={14} />
        <span>{tr("Edit")}</span>
      </button>
      <button
        type="button"
        className="corvus-mode-chip"
        onClick={() => openNote(openSkill.path)}
      >
        <Icon name="file-text" size={14} />
        <span>{tr("Open note")}</span>
      </button>
      <button
        type="button"
        className="corvus-form-submit corvus-skill-use-btn"
        onClick={() => {
          setOpenSkillId(null);
          onUse(openSkill);
        }}
      >
        <Icon name="corner-down-left" size={15} />
        <span>{tr("Use skill")}</span>
      </button>
    </div>
  ) : undefined;

  return (
    <Sheet
      footer={footer}

      progress={
        creating && !browsing ? (
          <SheetProgress current={step} total={SKILL_STEPS.length} />
        ) : undefined
      }

      action={
        inForm
          ? undefined
          : openSkill
            ? {
                icon: "trash-2",
                label: tr("Delete"),
                onClick: () => void deleteSkill(openSkill),
              }
            : {
                icon: "plus",
                label: tr("New skill"),
                text: tr("New"),
                onClick: startCreate,
              }
      }

      title={
        creating
          ? tr("New skill · {step}", { step: tr(SKILL_STEPS[step].label) })
          : inForm
            ? tr("Edit skill")
            : openSkill
              ? openSkill.name
              : tr("Skills")
      }
      open={open}
      onClose={() => {
        closeForm();
        setOpenSkillId(null);
        onClose();
      }}

      onBack={
        inForm
          ? creating &&
            wizardFoot({ current: step, total: SKILL_STEPS.length }).back ===
              "step"
            ? () => setStep(step - 1)
            : closeForm
          : openSkill
            ? () => setOpenSkillId(null)
            : undefined
      }

      startFull

      focusOnOpen={false}
    >
      {inForm ? (
        <SkillForm
          draft={draft ?? EMPTY_SKILL_DRAFT}
          focus={inForm}
          onDraft={setDraft}
          plugin={plugin}
          step={creating ? SKILL_STEPS[step].id : undefined}
          browsing={browsing}
          onBrowse={setBrowsing}
        />
      ) : openSkill ? (() => {
        const selected = skillModes(openSkill);
        const isAny = selected.length === 0;
        const toggleMode = (m: ChatMode) => {
          const cur = isAny ? [] : selected;
          const next = cur.includes(m)
            ? cur.filter((x) => x !== m)
            : CHAT_MODES.filter((cm) => cur.includes(cm) || cm === m);
          void updateSkillModes(openSkill, next);
        };
        return (
          <div className="corvus-skill-detail">
            <div className="corvus-form-preview">
              <span
                className="corvus-thing-mark"
                style={{ color: projectColor(openSkill.color) }}
                aria-hidden="true"
              >
                <Icon name={openSkill.icon || "sparkles"} size={20} />
              </span>
              <span className="corvus-thing-text">
                <span className="corvus-thing-name">{openSkill.name}</span>
                <span className="corvus-thing-note">
                  {openSkill.description || openSkill.path}
                </span>
              </span>
            </div>

            <div className="corvus-field">
              <span className="corvus-field-label">{tr("Available in")}</span>
              <span className="corvus-field-hint">
                {tr("Toggle modes to move this skill directly.")}
              </span>
              <div className="corvus-mode-multi" role="group" aria-label={tr("Mode")}>
                <button
                  type="button"
                  className={isAny ? "corvus-mode-chip is-active" : "corvus-mode-chip"}
                  aria-pressed={isAny}
                  onClick={() => void updateSkillModes(openSkill, [])}
                >
                  <Icon name="globe" size={14} />
                  <span>{tr("Any mode")}</span>
                </button>
                {CHAT_MODES.map((m) => {
                  const active = !isAny && selected.includes(m);
                  return (
                    <button
                      key={m}
                      type="button"
                      data-mode={m}
                      className={
                        active ? "corvus-mode-chip is-active" : "corvus-mode-chip"
                      }
                      aria-pressed={active}
                      onClick={() => toggleMode(m)}
                    >
                      <span className="corvus-dash-mode-dot" aria-hidden="true" />
                      <span>{tr(MODULES[m].short)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="corvus-field">
              <span className="corvus-field-label">{tr("Prompt")}</span>
              <pre className="corvus-skill-prompt-box">{openSkill.body}</pre>
            </div>
          </div>
        );
      })() : (

        <FullList>
        <div className="corvus-sheet-stack">
          {}
          {skills.length > 0 && (
            <Segmented
              label={tr("Filter skills by mode")}
              value={tab}
              onChange={setTab}

              options={TABS.map((a) => ({
                id: a.id,
                label: a.id === "all" ? tr(a.label) : a.label,
              }))}
            />
          )}

          {}
          <div className="corvus-skills-toolbar">
            <SheetSearch
              value={query}
              placeholder={tr("Search skills")}
              found={visible.length}
              onChange={setQuery}
            />
            {skills.length > 0 && (
              <button
                type="button"
                className="corvus-icon-btn"
                aria-label={
                  compactList ? tr("Grid view") : tr("Compact list view")
                }
                title={compactList ? tr("Grid view") : tr("Compact list view")}
                onClick={() => setCompactList((v) => !v)}
              >
                <Icon name={compactList ? "layout-grid" : "list"} size={16} />
              </button>
            )}
          </div>

          {visible.length > 0 && (
            <div className={compactList ? "corvus-tiles is-list" : "corvus-tiles"}>
              {visible.map((s) => {
                const ms = skillModes(s);
                const ringModes: ChatMode[] =
                  ms.length === 0 ? [...CHAT_MODES] : ms;
                const ringStyle =
                  tab === "all"
                    ? ({
                        "--corvus-rc1": MODE_RING_COLOR[ringModes[0]],
                        "--corvus-rc2": ringModes[1]
                          ? MODE_RING_COLOR[ringModes[1]]
                          : undefined,
                        "--corvus-rc3": ringModes[2]
                          ? MODE_RING_COLOR[ringModes[2]]
                          : undefined,
                      } as Record<string, string | undefined>)
                    : undefined;
                const modeLabel =
                  ms.length === 0
                    ? tr("Any mode")
                    : ms.map((m) => tr(MODULES[m].short)).join(" · ");
                return (
                <div key={s.id} className="corvus-tile-wrap">
                  <button
                    type="button"
                    className={
                      tab === "all"
                        ? `corvus-tile corvus-tile-rings-${ringModes.length}`
                        : "corvus-tile"
                    }
                    style={ringStyle}
                    onClick={() => setOpenSkillId(s.id)}
                  >
                    {}
                    <span className="corvus-tile-paper">
                      <span className="corvus-tile-text">{s.body}</span>
                    </span>
                    {}
                    <span className="corvus-tile-head">
                      <span
                        className="corvus-thing-mark is-dense"
                        style={{ color: projectColor(s.color) }}
                        aria-hidden="true"
                      >
                        {}
                        <Icon name={s.icon || "sparkles"} size={14} />
                      </span>
                      <span className="corvus-tile-name">{s.name}</span>
                    </span>
                    <span className="corvus-tile-meta">
                      <span className="corvus-tile-modes">{modeLabel}</span>
                      {s.mtime ? (
                        <span className="corvus-tile-age">
                          · {relativeShort(new Date(s.mtime).toISOString())}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="corvus-icon-btn corvus-tile-more"
                    aria-label={tr("Actions for {name}", { name: s.name })}
                    onClick={(e) =>
                      openActions(e, [
                        {
                          label: tr("Use"),
                          icon: "corner-down-left",
                          run: () => onUse(s),
                        },
                        {
                          label: tr("Edit"),
                          icon: "pencil",
                          run: () => startEdit(s),
                        },
                        {
                          label: tr("Open note"),
                          icon: "file-text",
                          run: () => openNote(s.path),
                        },
                        {
                          label: tr("Delete"),
                          icon: "trash-2",
                          danger: true,
                          run: () => void deleteSkill(s),
                        },
                      ])
                    }
                  >
                    <Icon name="more-horizontal" size={18} />
                  </button>
                </div>
                );
              })}
            </div>
          )}

          {visible.length === 0 && (
            <div className="corvus-home-empty">
              <Icon name="sparkles" size={42} />
              <p>
                {skills.length > 0
                  ? tr("Nothing matches that.")
                  : tr(
                      "A skill is a saved prompt. Write once, then use it with + or / in any chat."
                    )}
              </p>
              {skills.length === 0 && (
                <button
                  type="button"
                  className="corvus-home-pill"
                  onClick={() => void seedExamples()}
                >
                  <Icon name="wand" size={18} />
                  <span>{tr("Start with three examples")}</span>
                </button>
              )}
            </div>
          )}

        </div>
        </FullList>
      )}
    </Sheet>
  );
}

function FullList({ children }: { children: ReactNode }) {
  useSheetFull();
  return <>{children}</>;
}

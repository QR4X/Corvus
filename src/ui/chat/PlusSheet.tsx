import type { RefObject } from "react";
import type CorvusPlugin from "../../main";
import type { MessageAttachment } from "../../providers/base";
import type { Skill } from "../../skills/skills";
import { GENERATION_FOLDER } from "../../core/vaultPaths";
import { artifactIcon, type ArtifactLike } from "../attachSources";
import { activeNote, type NoteLike } from "../notePicker";
import { Sheet, SheetGroup, SheetNote, SheetRow, SheetSearch } from "../Sheet";
import { writeControl } from "../settings/values";
import { mark, tr } from "../../i18n/tr";

const PLUS_SHEET_TITLE: Record<string, string> = {
  root: mark("Add context"),
  notes: mark("Attach note"),
  skills: mark("Use a skill"),
  artifacts: mark("Attach artifact"),
};

export function PlusSheet({
  plugin,
  open,
  onClose,
  plusView,
  onPlusView,
  noteQuery,
  onNoteQuery,
  noteHits,
  artifacts,
  attachments,
  modelSeesImages,
  modelReadsPdf,
  imageRef,
  pdfRef,
  onAttachNote,
  onAttachArtifact,
  onAttachLink,
  onUseSkill,
}: {
  plugin: CorvusPlugin;
  open: boolean;
  onClose: () => void;
  plusView: "root" | "notes" | "skills" | "artifacts";
  onPlusView: (v: "root" | "notes" | "skills" | "artifacts") => void;
  noteQuery: string;
  onNoteQuery: (v: string) => void;
  noteHits: NoteLike[];
  artifacts: ArtifactLike[];
  attachments: MessageAttachment[];
  modelSeesImages: boolean;
  modelReadsPdf: boolean;
  imageRef: RefObject<HTMLInputElement>;
  pdfRef: RefObject<HTMLInputElement>;
  onAttachNote: (path: string) => Promise<void>;
  onAttachArtifact: (a: ArtifactLike) => Promise<void>;
  onAttachLink: () => Promise<void>;
  onUseSkill: (skill: Skill) => void;
}) {
  return (
    <Sheet
      title={tr(PLUS_SHEET_TITLE[plusView])}
      open={open}
      onClose={onClose}
      onBack={plusView === "root" ? undefined : () => onPlusView("root")}
      fit
    >
      {plusView === "notes" ? (
        <>
          <SheetSearch
            value={noteQuery}
            placeholder={tr("Search notes")}
            found={noteHits.length}
            autoFocus
            onChange={onNoteQuery}
          />
          <SheetGroup>
            {noteHits.map((n) => (
              <SheetRow
                key={n.path}
                dense
                icon="file-text"
                title={n.basename}
                note={n.path}
                onClick={() => {
                  void onAttachNote(n.path);
                  onClose();
                }}
              />
            ))}
            {noteHits.length === 0 && (
              <SheetNote>{tr("No note matches that.")}</SheetNote>
            )}
          </SheetGroup>
        </>
      ) : plusView === "skills" ? (
        <SheetGroup>
          {plugin.skills.map((sk) => (
            <SheetRow
              key={sk.id}
              title={sk.name}
              note={sk.description}
              onClick={() => {
                onUseSkill(sk);
                onClose();
              }}
            />
          ))}
          {plugin.skills.length === 0 && (
            <SheetNote>
              {tr(
                "No skills yet. They live as notes in your vault and appear here once created."
              )}
            </SheetNote>
          )}
        </SheetGroup>
      ) : plusView === "artifacts" ? (
        <SheetGroup>
          {artifacts.map((a) => (
            <SheetRow
              key={a.path}
              dense
              icon={artifactIcon(a.extension)}
              title={a.basename}
              note={a.path}
              onClick={() => {
                void onAttachArtifact(a);
                onClose();
              }}
            />
          ))}
          {artifacts.length === 0 && (
            <SheetNote>
              {tr(
                "Nothing yet. Images, audio and video you make land in {folder} and appear here.",
                { folder: GENERATION_FOLDER }
              )}
            </SheetNote>
          )}
        </SheetGroup>
      ) : (
        <SheetGroup>
          {(() => {
            const openNote = open ? activeNote(plugin.app) : null;
            if (
              !openNote ||
              attachments.some(
                (a) => a.type === "note" && a.path === openNote.path
              )
            ) {
              return null;
            }
            return (
              <SheetRow
                badge
                chevron
                icon="file-check"
                title={tr("Current note")}
                note={openNote.basename}
                onClick={() => {
                  void onAttachNote(openNote.path);
                  onClose();
                }}
              />
            );
          })()}

          <SheetRow
            badge
            chevron
            icon="file-text"
            title={tr("Vault notes")}
            note={tr("Search and attach notes")}
            onClick={() => {
              onNoteQuery("");
              onPlusView("notes");
            }}
          />

          <SheetRow
            badge
            chevron
            icon="image"
            title={tr("Image")}
            note={
              modelSeesImages
                ? tr("Photo library or camera")
                : tr("This model can't read images")
            }
            disabled={!modelSeesImages}
            onClick={() => {
              onClose();
              imageRef.current?.click();
            }}
          />

          <SheetRow
            badge
            chevron
            icon="file-type-2"
            title={tr("PDF document")}
            note={
              modelReadsPdf
                ? tr("From this device")
                : tr("This model can't read PDFs")
            }
            disabled={!modelReadsPdf}
            onClick={() => {
              onClose();
              pdfRef.current?.click();
            }}
          />

          <SheetRow
            badge
            chevron
            icon="link"
            title={tr("Web link")}
            note={tr("Fetch a web page as context")}
            onClick={() => {
              onClose();
              void onAttachLink();
            }}
          />

          <SheetRow
            badge
            chevron
            icon="sparkles"
            title={tr("Skill")}
            note={
              plugin.skills.length > 0
                ? tr("{n} in your vault", { n: plugin.skills.length })
                : tr("None yet")
            }
            onClick={() => onPlusView("skills")}
          />

          <SheetRow
            badge
            chevron
            icon="box"
            title={tr("Artifacts")}
            note={tr("Images, audio and video made here")}
            onClick={() => onPlusView("artifacts")}
          />

          <SheetRow
            badge
            icon="help-circle"
            title={tr("Clarifying questions")}
            note={
              plugin.settings.agentAskUser !== false
                ? tr("On: AI may ask when unclear")
                : tr("Off: AI answers directly")
            }
            onClick={() => {
              void writeControl(
                plugin,
                "agentAskUser",
                plugin.settings.agentAskUser === false
              );
              onClose();
            }}
          />
        </SheetGroup>
      )}
    </Sheet>
  );
}

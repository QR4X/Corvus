import type { App } from "obsidian";

export interface NoteLike {
  path: string;
  basename: string;

  mtime: number;
}

function matchRank(note: NoteLike, query: string): number {
  const name = note.basename.toLowerCase();
  const path = note.path.toLowerCase();
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  if (path.includes(query)) return 3;
  return 4;
}

export function rankNotes(
  notes: readonly NoteLike[],
  query: string,
  limit = 30
): NoteLike[] {
  const q = query.trim().toLowerCase();
  const candidates = q
    ? notes.filter((n) => matchRank(n, q) < 4)
    : notes.slice();
  candidates.sort((a, b) => {
    if (q) {
      const d = matchRank(a, q) - matchRank(b, q);
      if (d !== 0) return d;
    }
    return b.mtime - a.mtime;
  });
  return candidates.slice(0, limit);
}

export function activeNote(app: App): { path: string; basename: string } | null {
  const f = app.workspace.getActiveFile();
  return f && f.extension === "md" ? { path: f.path, basename: f.basename } : null;
}

export interface FolderLike {
  path: string;
  name: string;
  notes: string[];
}

export function vaultFolders(app: App): FolderLike[] {
  const byPath = new Map<string, Set<string>>();
  for (const f of app.vault.getMarkdownFiles()) {
    const parts = f.path.split("/");
    parts.pop();
    let acc = "";
    for (const seg of parts) {
      if (!seg || seg.startsWith(".")) break;
      acc = acc ? `${acc}/${seg}` : seg;
      let set = byPath.get(acc);
      if (!set) {
        set = new Set();
        byPath.set(acc, set);
      }
      set.add(f.path);
    }
  }
  const all =
    typeof app.vault.getAllLoadedFiles === "function"
      ? app.vault.getAllLoadedFiles()
      : [];
  for (const item of all) {
    if (
      item &&
      "children" in item &&
      typeof item.path === "string" &&
      item.path &&
      !item.path.startsWith(".") &&
      !item.path.split("/").some((s) => s.startsWith("."))
    ) {
      if (!byPath.has(item.path)) byPath.set(item.path, new Set());
    }
  }
  return [...byPath.entries()]
    .map(([path, set]) => ({
      path,
      name: path.split("/").pop() ?? path,
      notes: [...set].sort((a, b) => a.localeCompare(b)),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

export function vaultNotes(app: App): NoteLike[] {
  return app.vault.getMarkdownFiles().map((f) => ({
    path: f.path,
    basename: f.basename,
    mtime: f.stat?.mtime ?? 0,
  }));
}

export async function readNote(
  app: App,
  path: string
): Promise<{ path: string; content: string } | null> {
  const file = app.vault.getAbstractFileByPath(path);

  if (!file || !("stat" in file)) return null;
  try {
    const content = await app.vault.cachedRead(file as never);
    return { path, content };
  } catch {
    return null;
  }
}

export function wikilinkQuery(
  text: string,
  cursor: number
): { start: number; query: string } | null {
  const before = text.slice(0, cursor);
  const openAt = before.lastIndexOf("[[");
  if (openAt === -1) return null;
  const typed = before.slice(openAt + 2);
  if (typed.includes("]]") || typed.includes("\n")) return null;

  if (typed.length > 80) return null;
  return { start: openAt, query: typed };
}

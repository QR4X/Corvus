import { TFile, TFolder, type App, type TAbstractFile } from "obsidian";
import type { ToolContext } from "./types";
import { hybridSearch } from "../rag/hybrid";
import { toolWebFetch, toolWebSearch } from "./web";
import {
  getConfigDir,
  listAllowedConfigDir,
  resolveAllowedConfigDir,
  resolveAllowedConfigFile,
} from "./configAccess";

const VAULT_ROOT_MAX_DEPTH = 32;
const pathLocks = new Map<string, Promise<void>>();

function canonicalLockPath(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/+|\/+$/g, "");
}

export function lockPathsForArgs(args: Record<string, unknown>): string[] {
  const unique = new Set<string>();
  for (const raw of [args.path, args.from, args.to]) {
    if (typeof raw !== "string") continue;
    const key = canonicalLockPath(raw.trim());
    if (key) unique.add(key);
  }
  return [...unique].sort();
}

export async function withPathLock<T>(
  paths: readonly string[],
  fn: () => Promise<T>
): Promise<T> {
  const keys = [...new Set(paths.map(canonicalLockPath).filter(Boolean))].sort();
  if (keys.length === 0) return fn();

  const acquired: Array<{ key: string; tail: Promise<void>; release: () => void }> = [];
  for (const key of keys) {
    const prev = pathLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => next);
    pathLocks.set(key, tail);
    acquired.push({ key, tail, release });
    await prev;
  }

  try {
    return await fn();
  } finally {
    for (let i = acquired.length - 1; i >= 0; i--) {
      const { key, tail, release } = acquired[i];
      release();
      if (pathLocks.get(key) === tail) pathLocks.delete(key);
    }
  }
}

export function isTransientError(message: string): boolean {
  const m = (message || "").toLowerCase();
  return (
    m.includes("network") ||
    m.includes("timeout") ||
    m.includes("locked") ||
    m.includes("busy")
  );
}

export function normalizePath(
  path: string,
  appDataPaths: readonly string[] = []
): string {
  if (!path || typeof path !== "string") {
    throw new Error("Empty or invalid path.");
  }
  const normalized = path
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\//, "");

  const segments = normalized.split("/");
  if (segments.some((s) => s === ".." || s === ".")) {
    throw new Error("Paths containing '..' are not allowed.");
  }
  if (normalized.includes(":")) {
    throw new Error("Paths containing ':' are not allowed (no drive letters).");
  }

  const hidden = segments.find((s) => s.startsWith("."));
  if (hidden) {
    throw new Error(
      `Hidden folders are off limits to the agent: "${hidden}". ` +
        `They hold app config and plugin data, not your notes.`
    );
  }

  for (const dataPath of appDataPaths) {
    const prefix = dataPath.replace(/\/+$/, "");
    if (!prefix || prefix === ".") continue;
    if (normalized === prefix || normalized.startsWith(prefix + "/")) {
      throw new Error(
        `App data folders are off limits to the agent: "${prefix}". ` +
          `They hold your chats and the RAG index, not your notes.`
      );
    }
  }
  if (normalized.split("/").length > VAULT_ROOT_MAX_DEPTH) {
    throw new Error(`Paths deeper than ${VAULT_ROOT_MAX_DEPTH} levels are blocked.`);
  }
  return normalized;
}

function findEntry(app: App, path: string): TAbstractFile | null {
  return app.vault.getAbstractFileByPath(path);
}

function findFile(app: App, path: string): TFile {
  const target = findEntry(app, path);
  if (!target) throw new Error(`File does not exist: ${path}`);
  if (!(target instanceof TFile)) throw new Error(`${path} is not a file.`);
  return target;
}

async function ensureFolder(app: App, dir: string): Promise<void> {
  if (!dir) return;
  const parts = dir.split("/");
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    if (!findEntry(app, current)) await app.vault.createFolder(current);
  }
}

function dirOf(path: string): string {
  const parts = path.split("/");
  if (parts.length <= 1) return "";
  return parts.slice(0, -1).join("/");
}

interface ListArgs {
  folder?: string;
}

export async function toolVaultList(ctx: ToolContext, args: ListArgs): Promise<string> {
  const configDir = ctx.allowObsidianConfig ? getConfigDir(ctx.app) : null;
  if (configDir && args.folder) {
    const allowedDir = resolveAllowedConfigDir(args.folder, configDir);
    if (allowedDir) {
      const listed = await listAllowedConfigDir(ctx.app, allowedDir, configDir);
      if (!listed) {
        return `Folder does not exist: ${allowedDir}`;
      }
      const all = [
        ...listed.folders.map((f) => `📁 ${f}`),
        ...listed.files.map((f) => `📄 ${f}`),
      ];
      if (all.length === 0) {
        return `Empty folder: ${allowedDir}`;
      }
      return `Contents of ${allowedDir} (${all.length} items):\n` + all.join("\n");
    }
  }

  const folder = args.folder ? normalizePath(args.folder, ctx.appDataPaths) : "";

  const target = folder ? findEntry(ctx.app, folder) : ctx.app.vault.getRoot();
  if (!target) {
    return `Folder does not exist: ${folder}`;
  }
  if (!(target instanceof TFolder)) {
    return `${folder} is not a folder.`;
  }

  const folders = target.children
    .filter((c): c is TFolder => c instanceof TFolder)
    .map((f) => `📁 ${f.path}`);
  if (!folder && configDir && !folders.includes(`📁 ${configDir}`)) {
    if (await ctx.app.vault.adapter?.exists(configDir)) {
      folders.push(`📁 ${configDir}`);
    }
  }
  const files = target.children
    .filter((c): c is TFile => c instanceof TFile)
    .map((f) => `📄 ${f.path}`);
  const all = [...folders, ...files];
  if (all.length === 0) {
    return `Empty folder: ${folder || "/"}`;
  }
  return `Contents of ${folder || "/"} (${all.length} items):\n` + all.join("\n");
}

interface ReadArgs {
  path: string;
}

const MAX_READ_CHARS = 200_000;

function truncateRead(content: string): string {
  if (content.length > MAX_READ_CHARS) {
    let cut = MAX_READ_CHARS;
    const code = content.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
    return `(file truncated at ${cut} chars — original had ${content.length})\n\n${content.slice(0, cut)}`;
  }
  return content;
}

export async function toolVaultRead(ctx: ToolContext, args: ReadArgs): Promise<string> {
  const configDir = ctx.allowObsidianConfig ? getConfigDir(ctx.app) : null;
  if (configDir) {
    const allowedFile = resolveAllowedConfigFile(args.path, configDir);
    if (allowedFile) {
      const adapter = ctx.app.vault.adapter;
      if (!adapter || !(await adapter.exists(allowedFile))) {
        throw new Error(`File does not exist: ${allowedFile}`);
      }
      const content = await adapter.read(allowedFile);
      return truncateRead(content);
    }
  }

  const path = normalizePath(args.path, ctx.appDataPaths);
  const file = findFile(ctx.app, path);

  const content = await ctx.app.vault.read(file);
  return truncateRead(content);
}

interface CreateArgs {
  path: string;
  content: string;
}

export async function toolVaultCreate(
  ctx: ToolContext,
  args: CreateArgs
): Promise<string> {
  const path = normalizePath(args.path, ctx.appDataPaths);
  if (findEntry(ctx.app, path)) {
    throw new Error(
      `File already exists: ${path}. Use vault_edit to modify or vault_move to rename.`
    );
  }
  await ensureFolder(ctx.app, dirOf(path));
  await ctx.app.vault.create(path, args.content ?? "");
  return `File created: ${path} (${(args.content ?? "").length} chars)`;
}

interface EditArgs {
  path: string;

  oldStr: string;

  newStr: string;
}

export async function toolVaultEdit(ctx: ToolContext, args: EditArgs): Promise<string> {
  const path = normalizePath(args.path, ctx.appDataPaths);
  const file = findFile(ctx.app, path);

  await ctx.app.vault.process(file, (current) => {
    const occurrences = current.split(args.oldStr).length - 1;
    if (occurrences === 0) {
      throw new Error(
        `String not found in ${path}: "${args.oldStr.slice(0, 100)}"`
      );
    }
    if (occurrences > 1) {
      throw new Error(
        `String "${args.oldStr.slice(0, 60)}..." appears ${occurrences}x in ${path}. ` +
          `Use a more specific string to avoid ambiguity.`
      );
    }
    return current.split(args.oldStr).join(args.newStr);
  });
  const delta = args.newStr.length - args.oldStr.length;
  const sign = delta >= 0 ? "+" : "";
  return `Edited ${path} (${sign}${delta} chars)`;
}

interface MoveArgs {
  from: string;
  to: string;
}

export async function toolVaultMove(ctx: ToolContext, args: MoveArgs): Promise<string> {
  const from = normalizePath(args.from, ctx.appDataPaths);
  const to = normalizePath(args.to, ctx.appDataPaths);
  const target = findEntry(ctx.app, from);
  if (!target) {
    throw new Error(`Source does not exist: ${from}`);
  }
  if (findEntry(ctx.app, to)) {
    throw new Error(`Destination already exists: ${to}. Refusing to overwrite.`);
  }
  if (target instanceof TFolder && (to === from || to.startsWith(from + "/"))) {
    throw new Error("Cannot move a folder into itself.");
  }
  await ensureFolder(ctx.app, dirOf(to));

  await ctx.app.fileManager.renameFile(target, to);
  return `Moved: ${from} → ${to} (links updated)`;
}

interface DeleteArgs {
  path: string;
}

export async function toolVaultDelete(
  ctx: ToolContext,
  args: DeleteArgs
): Promise<string> {
  const path = normalizePath(args.path, ctx.appDataPaths);
  const target = findEntry(ctx.app, path);
  if (!target) {
    throw new Error(`File does not exist: ${path}`);
  }
  if (target instanceof TFolder && target.children.length > 0) {
    throw new Error(
      `Folder ${path} is not empty. Delete the files first (safety).`
    );
  }

  await ctx.app.fileManager.trashFile(target);
  const kind = target instanceof TFolder ? "Empty folder" : "File";
  return `${kind} moved to trash: ${path}`;
}

interface CreateFolderArgs {
  path: string;
}

export async function toolVaultCreateFolder(
  ctx: ToolContext,
  args: CreateFolderArgs
): Promise<string> {
  const path = normalizePath(args.path, ctx.appDataPaths);
  if (findEntry(ctx.app, path)) {
    return `Folder already exists: ${path}`;
  }
  await ensureFolder(ctx.app, path);
  return `Folder created: ${path}`;
}

interface SearchArgs {
  query: string;
  topK?: number;
}

async function toolVaultSearch(
  ctx: ToolContext,
  args: SearchArgs
): Promise<string> {
  const query = String(args.query ?? "").trim();
  if (!query) throw new Error("Empty 'query' parameter.");
  const topK = Math.min(Math.max(Number(args.topK) || 5, 1), 20);

  const hits = await hybridSearch({
    app: ctx.app,
    index: ctx.vectorIndex,
    creds: ctx.embed,
    query,
    topK,
  });
  if (hits.length === 0) {
    return `No relevant notes for "${query}". Try other terms or use vault_list to browse.`;
  }
  const lines = hits.map((h) => `### ${h.path} (${h.via})\n${h.text}`);
  return (
    `Hybrid search — ${hits.length} result(s) for "${query}":\n\n` +
    lines.join("\n\n---\n\n")
  );
}

type ToolExecutor = (
  ctx: ToolContext,
  args: Record<string, unknown>
) => Promise<string>;

export const TOOL_REGISTRY: Record<string, ToolExecutor> = {
  vault_search: (ctx, args) =>
    toolVaultSearch(ctx, args as unknown as SearchArgs),
  vault_list: (ctx, args) => toolVaultList(ctx, args),
  vault_read: (ctx, args) => toolVaultRead(ctx, args as unknown as ReadArgs),
  vault_create: (ctx, args) =>
    toolVaultCreate(ctx, args as unknown as CreateArgs),
  vault_edit: (ctx, args) => toolVaultEdit(ctx, args as unknown as EditArgs),
  vault_move: (ctx, args) => toolVaultMove(ctx, args as unknown as MoveArgs),
  vault_delete: (ctx, args) =>
    toolVaultDelete(ctx, args as unknown as DeleteArgs),
  vault_create_folder: (ctx, args) =>
    toolVaultCreateFolder(ctx, args as unknown as CreateFolderArgs),
  web_search: (ctx, args) =>
    toolWebSearch(ctx, args as unknown as { query: string; maxResults?: number }),
  web_fetch: (ctx, args) => toolWebFetch(ctx, args as unknown as { url: string }),
};

import type { App } from "obsidian";

const ALLOWED_ROOT_CONFIG_FILES: ReadonlySet<string> = new Set([
  "community-plugins.json",
  "core-plugins.json",
  "core-plugins-migration.json",
  "app.json",
  "appearance.json",
  "daily-notes.json",
  "templates.json",
  "types.json",
  "bookmarks.json",
  "hotkeys.json",
]);

function hasUnsafeRawChars(value: string): boolean {
  return value.includes("\\") || value.includes("\0") || value.includes(":");
}

function isSafeChildSegment(seg: string): boolean {
  return (
    seg.length > 0 &&
    seg !== "." &&
    seg !== ".." &&
    !seg.startsWith(".") &&
    !seg.includes("/")
  );
}

export function getConfigDir(app: App): string | null {
  const raw = app?.vault?.configDir;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed || hasUnsafeRawChars(trimmed)) return null;
  const segments = trimmed.split("/");
  if (segments.some((s) => !s || s === "." || s === "..")) return null;
  return segments.join("/");
}

function splitConfigRelative(
  rawPath: string,
  configDir: string
): string[] | null {
  if (!rawPath || typeof rawPath !== "string" || hasUnsafeRawChars(rawPath)) {
    return null;
  }
  const stripped = rawPath.replace(/^\/+|\/+$/g, "");
  if (!stripped) return null;
  const rawSegments = stripped.split("/");
  if (rawSegments.some((s) => !s || s === "." || s === "..")) return null;
  const canonical = rawSegments.join("/");
  if (canonical === configDir) return [];
  if (!canonical.startsWith(configDir + "/")) return null;
  return canonical.slice(configDir.length + 1).split("/");
}

export function resolveAllowedConfigFile(
  rawPath: string,
  configDir: string
): string | null {
  const rel = splitConfigRelative(rawPath, configDir);
  if (!rel || rel.length === 0) return null;
  if (rel.length === 1 && ALLOWED_ROOT_CONFIG_FILES.has(rel[0])) {
    return `${configDir}/${rel[0]}`;
  }
  if (
    rel.length === 3 &&
    rel[0] === "plugins" &&
    isSafeChildSegment(rel[1]) &&
    rel[2] === "manifest.json"
  ) {
    return `${configDir}/plugins/${rel[1]}/manifest.json`;
  }
  if (
    rel.length === 2 &&
    rel[0] === "snippets" &&
    isSafeChildSegment(rel[1]) &&
    rel[1].endsWith(".css") &&
    rel[1].length > 4
  ) {
    return `${configDir}/snippets/${rel[1]}`;
  }
  return null;
}

export function resolveAllowedConfigDir(
  rawPath: string,
  configDir: string
): string | null {
  const rel = splitConfigRelative(rawPath, configDir);
  if (!rel) return null;
  if (rel.length === 0) return configDir;
  if (rel.length === 1 && (rel[0] === "plugins" || rel[0] === "snippets")) {
    return `${configDir}/${rel[0]}`;
  }
  if (rel.length === 2 && rel[0] === "plugins" && isSafeChildSegment(rel[1])) {
    return `${configDir}/plugins/${rel[1]}`;
  }
  return null;
}

export async function listAllowedConfigDir(
  app: App,
  canonicalDir: string,
  configDir: string
): Promise<{ folders: string[]; files: string[] } | null> {
  const adapter = app.vault.adapter;
  if (!adapter || !(await adapter.exists(canonicalDir))) return null;
  const listing = await adapter.list(canonicalDir);
  const folders = listing.folders
    .map((f) => resolveAllowedConfigDir(f, configDir))
    .filter((f): f is string => f !== null);
  const files = listing.files
    .map((f) => resolveAllowedConfigFile(f, configDir))
    .filter((f): f is string => f !== null);
  return {
    folders: Array.from(new Set(folders)).sort(),
    files: Array.from(new Set(files)).sort(),
  };
}

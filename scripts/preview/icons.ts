import { createElement, icons, type IconNode } from "lucide";

const ICON_MAP = icons as Record<string, IconNode | undefined>;
const CACHE = new Map<string, IconNode | null>();

export function kebabToPascal(name: string): string {
  return name
    .trim()
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("");
}

export function resolveLucideIcon(name: string): IconNode | null {
  if (CACHE.has(name)) return CACHE.get(name) ?? null;
  const key = kebabToPascal(name);
  const found = ICON_MAP[key] ?? null;
  CACHE.set(name, found);
  return found;
}

export function renderIconInto(
  el: HTMLElement,
  name: string,
  customIcons: Map<string, string>
): void {
  const custom = customIcons.get(name);
  if (custom) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("width", "20");
    svg.setAttribute("height", "20");
    svg.classList.add("svg-icon");
    svg.innerHTML = custom;
    el.replaceChildren(svg);
    return;
  }

  const node = resolveLucideIcon(name);
  if (!node) {
    const fallback = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    fallback.setAttribute("viewBox", "0 0 24 24");
    fallback.setAttribute("width", "18");
    fallback.setAttribute("height", "18");
    fallback.classList.add("svg-icon", "lucide");
    el.replaceChildren(fallback);
    return;
  }

  const svg = createElement(node);
  svg.classList.add("svg-icon", "lucide", `lucide-${name}`);
  el.replaceChildren(svg);
}

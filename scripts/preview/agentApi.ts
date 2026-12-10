import { useChatStore } from "../../src/store/chat";
import { previewNotices } from "./obsidian-stub";
import type { ScenarioId } from "./scenarios";

export interface PreviewState {
  scenario: ScenarioId;
  theme: "dark" | "light";
  device: "mobile" | "desktop";
  kb: number;
  turnMs: number;
  chrome: boolean;
}

export interface InteractiveElementSummary {
  tag: string;
  role: string;
  label: string;
  selector: string;
  disabled: boolean;
  checked?: boolean;
}

export interface PreviewSnapshot {
  url: string;
  scenario: ScenarioId;
  theme: "dark" | "light";
  device: "mobile" | "desktop";
  kb: number;
  chrome: boolean;
  chatId: string | null;
  title: string;
  messageCount: number;
  isLoading: boolean;
  notices: string[];
  errors: string[];
  interactive: InteractiveElementSummary[];
}

export interface PreviewController {
  getState: () => PreviewState;
  setState: (patch: Partial<PreviewState>) => Promise<void>;
  reset: () => Promise<void>;
}

export interface RawInteractiveCandidate {
  tag: string;
  role: string;
  label: string;
  selector: string;
  disabled: boolean;
  checked?: boolean;
  visible: boolean;
}

export function buildInteractiveSummary(
  candidates: RawInteractiveCandidate[],
  maxItems = 80
): InteractiveElementSummary[] {
  const out: InteractiveElementSummary[] = [];
  for (const item of candidates) {
    if (!item.visible) continue;
    const label = item.label.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!label && !item.selector) continue;
    const summary: InteractiveElementSummary = {
      tag: item.tag.toLowerCase(),
      role: item.role,
      label,
      selector: item.selector,
      disabled: item.disabled,
    };
    if (typeof item.checked === "boolean") summary.checked = item.checked;
    out.push(summary);
    if (out.length >= maxItems) break;
  }
  return out;
}

function selectorFor(el: HTMLElement): string {
  if (el.id) return `#${el.id}`;
  const aria = el.getAttribute("aria-label");
  const tag = el.tagName.toLowerCase();
  if (aria) return `${tag}[aria-label="${aria.replace(/"/g, '\\"')}"]`;
  const testId = el.getAttribute("data-testid");
  if (testId) return `[data-testid="${testId}"]`;
  const cls = Array.from(el.classList)
    .filter((c) => !c.startsWith("is-"))
    .slice(0, 2)
    .join(".");
  return cls ? `${tag}.${cls}` : tag;
}

function collectInteractive(): InteractiveElementSummary[] {
  if (typeof document === "undefined") return [];
  const roots = [
    document.getElementById("app"),
    ...Array.from(document.querySelectorAll<HTMLElement>(".modal-container")),
    ...Array.from(document.querySelectorAll<HTMLElement>(".preview-menu")),
  ].filter((n): n is HTMLElement => n !== null);

  const query =
    'button, [role="button"], input, textarea, select, a[href], .checkbox-container';
  const candidates: RawInteractiveCandidate[] = [];

  for (const root of roots) {
    for (const el of Array.from(root.querySelectorAll<HTMLElement>(query))) {
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      const visible =
        rect.width > 0 &&
        rect.height > 0 &&
        style.visibility !== "hidden" &&
        style.display !== "none";
      const inputEl = el as HTMLInputElement;
      const role =
        el.getAttribute("role") ??
        (el.classList.contains("checkbox-container") ? "switch" : el.tagName.toLowerCase());
      const label =
        el.getAttribute("aria-label") ||
        el.getAttribute("title") ||
        el.getAttribute("placeholder") ||
        el.textContent ||
        "";
      const disabled = Boolean(inputEl.disabled) || el.classList.contains("is-disabled");
      const checked =
        el.classList.contains("checkbox-container")
          ? el.classList.contains("is-enabled")
          : inputEl.type === "checkbox"
            ? inputEl.checked
            : undefined;
      candidates.push({
        tag: el.tagName,
        role,
        label,
        selector: selectorFor(el),
        disabled,
        checked,
        visible,
      });
    }
  }
  return buildInteractiveSummary(candidates);
}

const capturedErrors: string[] = [];

function pushError(msg: string) {
  capturedErrors.push(msg);
  if (capturedErrors.length > 50) capturedErrors.shift();
}

export function clearPreviewDiagnostics(): void {
  capturedErrors.length = 0;
  previewNotices.length = 0;
}

async function waitTwoFrames(): Promise<void> {
  if (typeof requestAnimationFrame === "undefined") return;
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  );
}

export function installAgentApi(controller: PreviewController): void {
  if (typeof window === "undefined") return;

  window.addEventListener("error", (ev) => {
    pushError(ev.message || String(ev.error ?? "unknown error"));
  });
  window.addEventListener("unhandledrejection", (ev) => {
    pushError(String(ev.reason ?? "unhandled rejection"));
  });

  const snapshot = (): PreviewSnapshot => {
    const st = useChatStore.getState();
    const cfg = controller.getState();
    return {
      url: location.href,
      scenario: cfg.scenario,
      theme: cfg.theme,
      device: cfg.device,
      kb: cfg.kb,
      chrome: cfg.chrome,
      chatId: st.currentChatId,
      title: st.currentChatTitle,
      messageCount: st.messages.length,
      isLoading: st.isLoading,
      notices: previewNotices.map((n) => n.message),
      errors: [...capturedErrors],
      interactive: collectInteractive(),
    };
  };

  const waitIdle = async (timeoutMs = 5000): Promise<void> => {
    const deadline = Date.now() + timeoutMs;
    while (useChatStore.getState().isLoading && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
    await waitTwoFrames();
  };

  const api = {
    snapshot,
    async set(patch: Partial<PreviewState>): Promise<PreviewSnapshot> {
      await controller.setState(patch);
      await waitTwoFrames();
      return snapshot();
    },
    async reset(): Promise<PreviewSnapshot> {
      clearPreviewDiagnostics();
      await controller.reset();
      await waitTwoFrames();
      return snapshot();
    },
    waitIdle,
  };

  (window as unknown as { __preview: typeof api }).__preview = api;
}

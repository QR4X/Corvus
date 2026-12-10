export function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
}

export function parseYaml(_input: string): unknown {
  return {};
}

export const __notices: string[] = [];
export const __noticeInstances: Notice[] = [];
export class Notice {
  hidden = false;
  constructor(
    public message?: string | DocumentFragment,
    public duration?: number
  ) {
    const text =
      typeof message === "string"
        ? message
        : message?.textContent ?? "";
    __notices.push(text);
    __noticeInstances.push(this);
  }
  setMessage() {}
  hide() {
    this.hidden = true;
  }
}

let __requestUrlImpl: ((opts: unknown) => Promise<unknown>) | null = null;
export function __setRequestUrl(
  fn: ((opts: unknown) => Promise<unknown>) | null
): void {
  __requestUrlImpl = fn;
}
export async function requestUrl(opts: unknown): Promise<unknown> {
  if (__requestUrlImpl) return __requestUrlImpl(opts);
  throw new Error("requestUrl is not mocked; call __setRequestUrl in the test.");
}

export class Plugin {}
export class PluginSettingTab {}
export class ItemView {}
export class Modal {}

export class SuggestModal<T> {
  modalEl = {
    classes: new Set<string>(),
    addClass(...classes: string[]): void {
      for (const cls of classes) this.classes.add(cls);
    },
    hasClass(cls: string): boolean {
      return this.classes.has(cls);
    },
  };
  constructor(public app?: unknown) {}
  setPlaceholder(_p: string): void {}
  open(): void {}
  close(): void {}
  getSuggestions(_q: string): T[] {
    return [];
  }
}
export class MarkdownView {}
export class Setting {}
export class ToggleComponent {}
export class TFile {}
export class TFolder {}
export class Component {}
export const MarkdownRenderer = { render: async () => {} };
export function setIcon(): void {}

export function getLanguage(): string {
  return "en";
}

export const Platform = { isMobile: false };

export function getLinkpath(linktext: string): string {
  return linktext.replace(/#.*$/, "");
}

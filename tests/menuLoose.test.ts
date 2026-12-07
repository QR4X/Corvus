import { describe, it, expect, vi } from "vitest";
import { openActions } from "../src/ui/menu";

type Listener = (e: FakeEvent) => void;

interface FakeEvent {
  target: FakeEl;
  key?: string;
  stopped: boolean;
  stopPropagation(): void;
  preventDefault(): void;
}

class FakeEl {
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  classes = new Set<string>();
  attrs: Record<string, string> = {};
  style: Record<string, string> = {};
  text = "";
  listeners = new Map<string, Listener[]>();
  offsetHeight = 0;
  offsetWidth = 0;
  offsetTop = 0;
  scrollHeight = 0;
  clientHeight = 0;
  scrollTop = 0;
  classList = {
    add: (...c: string[]) => this.addClass(...c),
    contains: (c: string) => this.classes.has(c),
  };

  constructor(public ownerDocument: FakeDoc, public tag = "div") {}

  get firstChild(): FakeEl | null {
    return this.children[0] ?? null;
  }

  removeChild(child: FakeEl): void {
    this.children = this.children.filter((c) => c !== child);
    child.parent = null;
  }

  createEl(
    tag: string,
    o: { cls?: string; attr?: Record<string, string>; text?: string } = {}
  ): FakeEl {
    const el = new FakeEl(this.ownerDocument, tag);
    if (o.cls) el.addClass(...o.cls.split(" "));
    Object.assign(el.attrs, o.attr ?? {});
    el.text = o.text ?? "";
    el.parent = this;
    this.children.push(el);
    return el;
  }

  createDiv(o?: { cls?: string; attr?: Record<string, string> }): FakeEl {
    return this.createEl("div", o);
  }

  createSpan(o?: { cls?: string; text?: string }): FakeEl {
    return this.createEl("span", o);
  }

  addClass(...c: string[]): void {
    for (const x of c) this.classes.add(x);
  }

  removeClass(...c: string[]): void {
    for (const x of c) this.classes.delete(x);
  }

  toggleClass(c: string, on: boolean): void {
    if (on) this.classes.add(c);
    else this.classes.delete(c);
  }

  setCssStyles(s: Record<string, string>): void {
    Object.assign(this.style, s);
  }

  matches(selector: string): boolean {
    return selector
      .split(".")
      .filter(Boolean)
      .every((c) => this.classes.has(c));
  }

  closest(selector: string): FakeEl | null {
    for (let el: FakeEl | null = this; el; el = el.parent) {
      if (el.matches(selector)) return el;
    }
    return null;
  }

  querySelector(selector: string): FakeEl | null {
    for (const c of this.children) {
      if (c.matches(selector)) return c;
      const hit = c.querySelector(selector);
      if (hit) return hit;
    }
    return null;
  }

  contains(node: FakeEl | null): boolean {
    for (let el = node; el; el = el.parent) if (el === this) return true;
    return false;
  }

  remove(): void {
    this.parent?.removeChild(this);
  }

  addEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }

  removeEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((l) => l !== fn));
  }

  click(): void {
    const e: FakeEvent = {
      target: this,
      stopped: false,
      stopPropagation() {
        this.stopped = true;
      },
      preventDefault() {},
    };
    for (let el: FakeEl | null = this; el && !e.stopped; el = el.parent) {
      for (const fn of el.listeners.get("click") ?? []) fn(e);
    }
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 };
  }
}

class FakeDoc {
  body: FakeEl = new FakeEl(this, "body");
  defaultView = { innerWidth: 800, innerHeight: 600 };
  querySelector(selector: string): FakeEl | null {
    return this.body.querySelector(selector);
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}

const layerIn = (el: FakeEl) => el.children.find((c) => c.classes.has("corvus-pop-layer"));

function open(anchor: FakeEl, actions: Parameters<typeof openActions>[1], onClose?: () => void) {
  openActions(
    { currentTarget: anchor as unknown as EventTarget },
    actions,
    { onClose }
  );
}

describe("openActions picks where the popover lives from the anchor", () => {
  it("mounts in the anchor's own root, not the first root in the document", () => {
    const doc = new FakeDoc();
    const otherRoot = doc.body.createDiv({ cls: "corvus-root" });
    const ownRoot = doc.body.createDiv({ cls: "corvus-root" });
    const anchor = ownRoot.createEl("button");

    open(anchor, [{ label: "A", run: () => {} }]);

    const layer = layerIn(ownRoot);
    expect(layer).toBeTruthy();
    expect(layer!.classes.has("is-loose")).toBe(false);
    expect(layerIn(otherRoot)).toBeUndefined();
  });

  it("outside any root it mounts loose in the body, ignoring roots elsewhere", () => {
    const doc = new FakeDoc();
    const elsewhere = doc.body.createDiv({ cls: "corvus-root" });
    const anchor = doc.body.createEl("button");

    open(anchor, [{ label: "A", run: () => {} }]);

    const layer = layerIn(doc.body);
    expect(layer?.classes.has("is-loose")).toBe(true);
    expect(layerIn(elsewhere)).toBeUndefined();
  });

  it("outside any root but inside a modal it mounts loose in the modal", () => {
    const doc = new FakeDoc();
    const modal = doc.body.createDiv({ cls: "modal-container" });
    const anchor = modal.createDiv({ cls: "modal" }).createEl("button");

    open(anchor, [{ label: "A", run: () => {} }]);

    expect(layerIn(modal)?.classes.has("is-loose")).toBe(true);
    expect(layerIn(doc.body)).toBeUndefined();
  });
});

describe("openActions extra button and closing", () => {
  function setup() {
    const doc = new FakeDoc();
    const root = doc.body.createDiv({ cls: "corvus-root" });
    const anchor = root.createEl("button");
    const rowRun = vi.fn();
    const extraRun = vi.fn();
    const onClose = vi.fn();
    open(
      anchor,
      [{ label: "Voice", run: rowRun, extra: { icon: "play", label: "Preview", run: extraRun } }],
      onClose
    );
    const layer = layerIn(root)!;
    return { root, layer, rowRun, extraRun, onClose };
  }

  it("the extra button runs its own action without closing or picking the row", () => {
    const { root, layer, rowRun, extraRun, onClose } = setup();
    const extra = layer.querySelector(".corvus-pop-extra")!;

    extra.click();

    expect(extraRun).toHaveBeenCalledWith(extra);
    expect(rowRun).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(layerIn(root)).toBe(layer);
  });

  it("picking a row runs it, removes the layer and notifies the opener", () => {
    const { root, layer, rowRun, onClose } = setup();

    layer.querySelector(".corvus-pop-item")!.click();

    expect(rowRun).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(layerIn(root)).toBeUndefined();
  });

  it("clicking outside the popover closes it and notifies the opener", () => {
    const { root, layer, rowRun, onClose } = setup();

    layer.click();

    expect(rowRun).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
    expect(layerIn(root)).toBeUndefined();
  });
});

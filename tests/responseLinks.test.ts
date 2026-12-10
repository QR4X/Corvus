import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Platform, __notices } from "obsidian";
import type { App } from "obsidian";
import { openResponseLink } from "../src/ui/responseLinks";
import { wrapMarkdownTables } from "../src/ui/Markdown";
import { VIEW_TYPE_CORVUS } from "../src/ui/CorvusView";

interface Drawer {
  collapsed: boolean;
  collapse(): void;
}
const drawer = (): Drawer => ({
  collapsed: false,
  collapse() {
    this.collapsed = true;
  },
});

function setup(notes: string[], where: "right" | "left" | "center") {
  const rightSplit = drawer();
  const leftSplit = drawer();
  const center = {};
  const opened: Array<[string, string, unknown]> = [];
  const inside = { id: "response" };
  const leaf = {
    view: { containerEl: { contains: (n: unknown) => n === inside } },
    getRoot: () => (where === "right" ? rightSplit : where === "left" ? leftSplit : center),
  };
  const app = {
    metadataCache: {
      getFirstLinkpathDest: (path: string, source: string) =>
        source === "" && notes.includes(path) ? { path: path + ".md" } : null,
    },
    workspace: {
      rightSplit,
      leftSplit,
      openLinkText: async (text: string, source: string, newLeaf: unknown) => {
        opened.push([text, source, newLeaf]);
      },
      getLeavesOfType: (type: string) => (type === VIEW_TYPE_CORVUS ? [leaf] : []),
    },
  } as unknown as App;
  return { app, opened, rightSplit, leftSplit, inside: inside as unknown as Element };
}

describe("openResponseLink", () => {
  beforeEach(() => {
    __notices.length = 0;
  });
  afterEach(() => {
    Platform.isMobile = false;
  });

  it("opens the cited note with its heading and passes the new tab request", () => {
    const m = setup(["2026-09-24 Northwind kickoff"], "right");
    expect(openResponseLink(m.app, "2026-09-24 Northwind kickoff", false, m.inside)).toBe(true);
    expect(openResponseLink(m.app, "2026-09-24 Northwind kickoff#Decisions", "tab", m.inside)).toBe(true);
    expect(m.opened).toEqual([
      ["2026-09-24 Northwind kickoff", "", false],
      ["2026-09-24 Northwind kickoff#Decisions", "", "tab"],
    ]);
    expect(__notices).toEqual([]);
  });

  it("shows a notice and creates nothing when the citation leads nowhere", () => {
    const m = setup([], "right");
    expect(openResponseLink(m.app, "Made up note#Section", false, m.inside)).toBe(false);
    expect(m.opened).toEqual([]);
    expect(__notices).toEqual(["Not found: Made up note"]);
  });

  it("keeps the sidebar open on desktop", () => {
    const m = setup(["Note"], "right");
    openResponseLink(m.app, "Note", false, m.inside);
    expect(m.rightSplit.collapsed).toBe(false);
  });

  it("closes the drawer holding the chat on mobile", () => {
    Platform.isMobile = true;
    const r = setup(["Note"], "right");
    openResponseLink(r.app, "Note", false, r.inside);
    expect([r.rightSplit.collapsed, r.leftSplit.collapsed]).toEqual([true, false]);

    const l = setup(["Note"], "left");
    openResponseLink(l.app, "Note", false, l.inside);
    expect([l.rightSplit.collapsed, l.leftSplit.collapsed]).toEqual([false, true]);
  });

  it("leaves both drawers alone on mobile when the chat is in the main area", () => {
    Platform.isMobile = true;
    const m = setup(["Note"], "center");
    openResponseLink(m.app, "Note", false, m.inside);
    expect([m.rightSplit.collapsed, m.leftSplit.collapsed]).toEqual([false, false]);
  });

  it("keeps the drawer open on mobile when the link has no target", () => {
    Platform.isMobile = true;
    const m = setup([], "right");
    openResponseLink(m.app, "Gone", false, m.inside);
    expect(m.rightSplit.collapsed).toBe(false);
  });
});

class FakeEl {
  tag: string;
  parentElement: FakeEl | null = null;
  children: FakeEl[] = [];
  classes = new Set<string>();
  classList = {
    add: (...names: string[]) => {
      for (const n of names) this.classes.add(n);
    },
    contains: (name: string) => this.classes.has(name),
  };
  ownerDocument = {
    win: {
      createDiv: () => new FakeEl("div"),
    },
  };

  constructor(tag: string) {
    this.tag = tag.toLowerCase();
  }

  appendChild(child: FakeEl): FakeEl {
    if (child.parentElement) {
      const prev = child.parentElement.children;
      const idx = prev.indexOf(child);
      if (idx >= 0) prev.splice(idx, 1);
    }
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  insertBefore(node: FakeEl, ref: FakeEl): FakeEl {
    if (node.parentElement) {
      const prev = node.parentElement.children;
      const idx = prev.indexOf(node);
      if (idx >= 0) prev.splice(idx, 1);
    }
    const idx = this.children.indexOf(ref);
    node.parentElement = this;
    this.children.splice(idx >= 0 ? idx : this.children.length, 0, node);
    return node;
  }

  closest(selector: string): FakeEl | null {
    const want = selector.toLowerCase();
    let cur: FakeEl | null = this;
    while (cur) {
      if (cur.tag === want) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): FakeEl[] {
    const want = selector.toLowerCase();
    const out: FakeEl[] = [];
    const walk = (node: FakeEl) => {
      for (const child of node.children) {
        if (child.tag === want) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

describe("wrapMarkdownTables", () => {
  it("wraps top-level tables in place and preserves sibling order", () => {
    const root = new FakeEl("div");
    const before = root.appendChild(new FakeEl("p"));
    const table = root.appendChild(new FakeEl("table"));
    const after = root.appendChild(new FakeEl("p"));

    wrapMarkdownTables(root as unknown as ParentNode);

    expect(root.children.length).toBe(3);
    expect(root.children[0]).toBe(before);
    expect(root.children[2]).toBe(after);
    const wrap = root.children[1];
    expect(wrap.tag).toBe("div");
    expect(wrap.classList.contains("corvus-table-wrap")).toBe(true);
    expect(wrap.children).toEqual([table]);
  });

  it("is idempotent when called on already wrapped tables", () => {
    const root = new FakeEl("div");
    const table = root.appendChild(new FakeEl("table"));

    wrapMarkdownTables(root as unknown as ParentNode);
    wrapMarkdownTables(root as unknown as ParentNode);

    expect(root.children.length).toBe(1);
    expect(root.children[0].classList.contains("corvus-table-wrap")).toBe(true);
    expect(root.children[0].children).toEqual([table]);
  });

  it("skips nested tables inside cells while wrapping tables in blockquotes", () => {
    const root = new FakeEl("div");
    const outer = root.appendChild(new FakeEl("table"));
    const td = outer.appendChild(new FakeEl("td"));
    const inner = td.appendChild(new FakeEl("table"));
    const quote = root.appendChild(new FakeEl("blockquote"));
    const quotedTable = quote.appendChild(new FakeEl("table"));

    wrapMarkdownTables(root as unknown as ParentNode);

    expect(td.children).toEqual([inner]);
    expect(inner.parentElement).toBe(td);
    expect(quote.children.length).toBe(1);
    expect(quote.children[0].classList.contains("corvus-table-wrap")).toBe(true);
    expect(quote.children[0].children).toEqual([quotedTable]);
  });
});

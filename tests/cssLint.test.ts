import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const CSS_NO_COMMENTS = readFileSync(resolve(__dirname, "../styles/main.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  ""
);

describe("Obsidian CSS review linter", () => {
  it("uses no :has( or !important", () => {
    expect(CSS_NO_COMMENTS).not.toContain(":has(");
    expect(CSS_NO_COMMENTS).not.toContain("!important");
  });
});

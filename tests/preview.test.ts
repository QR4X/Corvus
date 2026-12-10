import { describe, expect, it, beforeEach } from "vitest";
import { kebabToPascal, resolveLucideIcon } from "../scripts/preview/icons";
import {
  Notice,
  Platform,
  previewNotices,
  setPreviewPlatform,
} from "../scripts/preview/obsidian-stub";
import {
  SCENARIOS,
  createPreviewSettings,
  isScenarioId,
} from "../scripts/preview/scenarios";
import { buildInteractiveSummary } from "../scripts/preview/agentApi";
import { DEFAULT_SETTINGS } from "../src/settings";

describe("preview icons", () => {
  it("converts kebab-case icon names to PascalCase", () => {
    expect(kebabToPascal("chevron-down")).toBe("ChevronDown");
    expect(kebabToPascal("star-off")).toBe("StarOff");
    expect(kebabToPascal("message-square")).toBe("MessageSquare");
  });

  it("resolves known lucide icons and returns null for unknown names", () => {
    expect(resolveLucideIcon("chevron-down")).not.toBeNull();
    expect(resolveLucideIcon("copy")).not.toBeNull();
    expect(resolveLucideIcon("does-not-exist-xyz")).toBeNull();
  });
});

describe("preview obsidian-stub", () => {
  beforeEach(() => {
    previewNotices.length = 0;
    setPreviewPlatform("mobile");
  });

  it("updates Platform.isMobile reactively across mobile and desktop", () => {
    expect(Platform.isMobile).toBe(true);
    setPreviewPlatform("desktop");
    expect(Platform.isMobile).toBe(false);
    setPreviewPlatform("mobile");
    expect(Platform.isMobile).toBe(true);
  });

  it("captures Notice messages in previewNotices", () => {
    new Notice("Saved note");
    expect(previewNotices).toHaveLength(1);
    expect(previewNotices[0].message).toBe("Saved note");
  });
});

describe("preview scenarios and settings", () => {
  it("exposes all expected scenario ids", () => {
    expect(SCENARIOS.map((s) => s.id)).toEqual([
      "dashboard",
      "empty",
      "thread",
      "settings",
      "confirm",
      "ask",
    ]);
    expect(isScenarioId("dashboard")).toBe(true);
    expect(isScenarioId("unknown")).toBe(false);
  });

  it("includes every DEFAULT_SETTINGS key in createPreviewSettings", () => {
    const settings = createPreviewSettings({ scenario: "dashboard" });
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      expect(settings).toHaveProperty(key);
    }
    expect(settings.startupChatMode).toBe("dashboard");
    expect(createPreviewSettings({ scenario: "empty", nokey: true }).openaiApiKey).toBe("");
  });
});

describe("preview agentApi interactive summary", () => {
  it("filters hidden items, normalizes labels, preserves checked state, and caps output", () => {
    const items = buildInteractiveSummary(
      [
        {
          tag: "BUTTON",
          role: "button",
          label: "  New   chat \n ",
          selector: "button.corvus-new",
          disabled: false,
          visible: true,
        },
        {
          tag: "BUTTON",
          role: "button",
          label: "Hidden",
          selector: "button.hidden",
          disabled: false,
          visible: false,
        },
        {
          tag: "DIV",
          role: "switch",
          label: "Enable voice",
          selector: "div.checkbox-container",
          disabled: false,
          checked: true,
          visible: true,
        },
      ],
      10
    );

    expect(items).toEqual([
      {
        tag: "button",
        role: "button",
        label: "New chat",
        selector: "button.corvus-new",
        disabled: false,
      },
      {
        tag: "div",
        role: "switch",
        label: "Enable voice",
        selector: "div.checkbox-container",
        disabled: false,
        checked: true,
      },
    ]);
  });

  it("respects maxItems cap", () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      tag: "BUTTON",
      role: "button",
      label: `Btn ${i}`,
      selector: `button#b${i}`,
      disabled: false,
      visible: true,
    }));
    expect(buildInteractiveSummary(many, 3)).toHaveLength(3);
  });
});

import { describe, expect, it } from "vitest";
import { buildGlobalShortcutBindings } from "./globalShortcuts";
import { DEFAULT_SETTINGS } from "./settings";

describe("buildGlobalShortcutBindings", () => {
  it("returns no bindings when global shortcuts are disabled", () => {
    expect(
      buildGlobalShortcutBindings({
        ...DEFAULT_SETTINGS.shortcuts,
        enabled: false,
      }),
    ).toEqual([]);
  });

  it("trims shortcuts and ignores empty or duplicate bindings", () => {
    const bindings = buildGlobalShortcutBindings({
      ...DEFAULT_SETTINGS.shortcuts,
      playPause: "  CommandOrControl+Alt+P  ",
      previous: "",
      next: "commandorcontrol+alt+p",
    });

    expect(bindings[0]).toEqual({
      shortcut: "CommandOrControl+Alt+P",
      action: "toggle",
    });
    expect(bindings.some((binding) => binding.action === "previous")).toBe(false);
    expect(bindings.some((binding) => binding.action === "next")).toBe(false);
  });
});

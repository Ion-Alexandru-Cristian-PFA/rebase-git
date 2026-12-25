import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

const pressed = {
  altKey: false,
  code: "",
  ctrlKey: false,
  key: "",
  metaKey: false,
  shiftKey: false,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe.each([
  {
    platform: "Linux x86_64",
    mod: { ctrlKey: true },
    other: { metaKey: true },
    labels: ["Ctrl+Shift+S", "Ctrl+Alt+1", "Ctrl+Enter", "Ctrl+`", "Space"],
  },
  {
    platform: "MacIntel",
    mod: { metaKey: true },
    other: { ctrlKey: true },
    labels: ["⇧⌘S", "⌥⌘1", "⌘↩", "⌃`", "Space"],
  },
])("keys on $platform", ({ platform, mod, other, labels }) => {
  beforeEach(() => vi.stubGlobal("navigator", { platform }));

  it("prints them the way the system does", async () => {
    const { keyLabel } = await import("#web/lib/keys.ts");

    expect(
      ["Mod+Shift+S", "Mod+Alt+1", "Mod+Enter", "Ctrl+Backquote", " "].map(
        keyLabel,
      ),
    ).toEqual(labels);
  });

  it("finds letters by what the layout types and digits by where they are", async () => {
    const { isPressed } = await import("#web/lib/keys.ts");
    const dvorak = { ...pressed, ...mod, key: "e", code: "KeyD" };
    const cyrillic = { ...pressed, ...mod, key: "у", code: "KeyE" };
    const azerty = { ...pressed, ...mod, altKey: true, key: "&" };

    expect(isPressed("Mod+E", dvorak)).toBe(true);
    expect(isPressed("Mod+D", dvorak)).toBe(false);
    expect(isPressed("Mod+E", cyrillic)).toBe(true);
    expect(isPressed("Mod+Alt+1", { ...azerty, code: "Digit1" })).toBe(true);
  });

  it("takes a digit without modifiers by what it types", async () => {
    const { isPressed } = await import("#web/lib/keys.ts");

    expect(isPressed("1", { ...pressed, key: "1", code: "Numpad1" })).toBe(
      true,
    );
    expect(
      isPressed("1", { ...pressed, key: "1", code: "Digit1", shiftKey: true }),
    ).toBe(true);
    expect(isPressed("1", { ...pressed, key: "&", code: "Digit1" })).toBe(
      false,
    );
  });

  it("wants exactly the modifiers it names", async () => {
    const { isPressed } = await import("#web/lib/keys.ts");
    const e = { ...pressed, key: "e", code: "KeyE" };

    expect(isPressed("Mod+E", { ...e, ...other })).toBe(false);
    expect(isPressed("Mod+E", { ...e, ...mod, shiftKey: true })).toBe(false);
    expect(isPressed("Mod+E", { ...e, ...mod, altKey: true })).toBe(false);
    expect(isPressed("Mod+E", e)).toBe(false);
  });
});

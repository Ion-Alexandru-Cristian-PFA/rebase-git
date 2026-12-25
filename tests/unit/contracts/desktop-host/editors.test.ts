import { expect, it } from "vite-plus/test";
import { editorLink } from "#contracts/desktop-host/editors.contract.ts";

it("links to Linux and Windows files whose names need escaping", () => {
  expect(editorLink("zed", "/work/a\\b.ts")).toBe("zed://file/work/a%5Cb.ts");
  expect(editorLink("vscode", "/work/my repo/é#1?.ts")).toBe(
    "vscode://file/work/my%20repo/%C3%A9%231%3F.ts",
  );
  expect(editorLink("cursor", "C:\\work\\a.ts")).toBe(
    "cursor://file/C:/work/a.ts",
  );
});

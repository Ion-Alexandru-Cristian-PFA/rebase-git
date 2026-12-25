import { expect, it } from "vite-plus/test";
import { buildChangeDiff } from "#server/repository/comparison/build-change-diff.ts";

it("keeps identical content at different paths out of the same diff cache entry", () => {
  const before = {
    content: Buffer.from("before\n"),
    bytes: 7,
    mode: "100644",
    identity: "before",
  };
  const after = {
    content: Buffer.from("after\n"),
    bytes: 6,
    mode: "100644",
    identity: "after",
  };
  const first = buildChangeDiff("first.ts", "base", before, after);
  const second = buildChangeDiff("second.ts", "base", before, after);
  const renamed = buildChangeDiff("first.ts", "base", before, after, {
    previousPath: "old.ts",
  });
  expect(first.patch).not.toBe(second.patch);
  expect(first.revision).not.toBe(second.revision);
  expect(first.revision).not.toBe(renamed.revision);
});

it("stops building a text patch that would block other requests", () => {
  const file = (prefix: string) => {
    const content = Buffer.from(
      Array.from({ length: 12_000 }, (_, line) => `${prefix}${line}\n`).join(
        "",
      ),
    );
    return {
      content,
      bytes: content.length,
      mode: "100644",
      identity: prefix,
    };
  };
  expect(
    buildChangeDiff("file.ts", "base", file("before"), file("after")),
  ).toMatchObject({ kind: "large", before: null, after: null, patch: "" });
});

it("sends only the patch of a large text file unless the whole file is asked for", () => {
  const file = (last: string) => {
    const content = Buffer.from(`${"line\n".repeat(40_000)}${last}\n`);
    return {
      content,
      bytes: content.length,
      mode: "100644",
      identity: last,
    };
  };
  const partial = buildChangeDiff(
    "file.ts",
    "base",
    file("before"),
    file("after"),
  );
  const whole = buildChangeDiff(
    "file.ts",
    "base",
    file("before"),
    file("after"),
    {
      whole: true,
    },
  );
  expect(partial).toMatchObject({ kind: "partial", before: null, after: null });
  expect(partial.patch).toContain("-before\n+after\n");
  expect(whole).toMatchObject({
    kind: "text",
    revision: partial.revision,
    patch: partial.patch,
  });
  expect(whole.after).toContain("after\n");
});

it.each([
  ["a committed", "a".repeat(40)],
  ["a working", "10:1:1:33188"],
])("changes the revision when %s large file is downloaded", (_, identity) => {
  const file = (largeFile: "missing" | "local") => ({
    content: null,
    bytes: 5_000_000,
    mode: "100644",
    identity,
    largeFile,
  });

  const before = buildChangeDiff(
    "asset.bin",
    "base",
    file("missing"),
    file("missing"),
  );
  const after = buildChangeDiff(
    "asset.bin",
    "base",
    file("missing"),
    file("local"),
  );

  expect(after.revision).not.toBe(before.revision);
});

const textFile = (text: string) => ({
  content: Buffer.from(text),
  bytes: text.length,
  mode: "100644",
  identity: text,
});

it("hides whitespace changes under a revision of its own", () => {
  const before = textFile("if (a) {\n  b();\n}\nend\n");
  const after = textFile("if (a) {\r\n\tb( );\r\n}\r\nEND\r\n");
  const shown = buildChangeDiff("a.ts", "base", before, after);
  const hidden = buildChangeDiff("a.ts", "base", before, after, {
    patch: shown.patch,
    ignoreWhitespace: true,
  });

  expect(hidden.patch.match(/^[+-](?![+-]).*$/gm)).toEqual(["-end", "+END"]);
  expect(hidden.revision).not.toBe(shown.revision);
  expect(hidden.lineEndings).toEqual({ before: "LF", after: "CRLF" });
});

it("says that a diff too long to send can still be shown", () => {
  const before = textFile("a\n".repeat(300_000));
  const after = textFile("b\n".repeat(300_000));
  const patch = "-a\n+b\n".repeat(300_000);
  const tooLong = buildChangeDiff("a.ts", "base", before, after, { patch });

  expect(tooLong).toMatchObject({ kind: "large", showable: true, patch: "" });
  expect(
    buildChangeDiff("a.ts", "base", before, after, { patch, whole: true }),
  ).toMatchObject({ kind: "text", patch });
});

it("names the declaration a hunk is in", () => {
  const body = "  a;\n".repeat(9);
  const before = `import a;\nfunction first() {\n${body}}\nclass Second {\n${body}}\n`;
  const { patch } = buildChangeDiff(
    "a.ts",
    "base",
    textFile(before),
    textFile(before.replaceAll(`${body}}`, `${body}  b;\n}`)),
  );

  expect(patch.match(/^@@.*$/gm)).toEqual([
    "@@ -9,6 +9,7 @@ function first() {",
    "@@ -20,4 +21,5 @@ class Second {",
  ]);
});

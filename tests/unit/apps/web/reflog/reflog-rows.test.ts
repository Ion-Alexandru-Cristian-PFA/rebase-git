import { expect, it } from "vite-plus/test";
import { reflogEntry } from "#tests-support/fixtures.ts";
import { reflogRows } from "#web/features/reflog/reflog-rows.ts";

it("keeps the id of every entry when a full reflog drops its oldest one", () => {
  const entry = (index: number, recordedAt = index) =>
    reflogEntry({ oid: String(index).repeat(40), recordedAt });
  const ids = (entries: Parameters<typeof reflogRows>[0]) =>
    reflogRows(entries, new Set()).map(({ id }) => id);
  const repeated = entry(2);

  const before = ids([entry(3), repeated, repeated, entry(1)]);
  const after = ids([entry(4), entry(3), repeated, repeated]);

  expect(new Set(before).size).toBe(4);
  expect(after.slice(1)).toEqual(before.slice(0, 3));
});

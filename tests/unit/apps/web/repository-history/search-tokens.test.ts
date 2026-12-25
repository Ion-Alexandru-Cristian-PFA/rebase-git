import { describe, expect, it } from "vite-plus/test";
import {
  parseSearchTokens,
  searchByField,
  withoutField,
} from "#web/features/repository-history/history-search.ts";

describe("history search text", () => {
  it("keeps a quoted author or branch together and ignores an empty field", () => {
    expect(
      parseSearchTokens('author:"Ada Hopper" ref:main pref:cache'),
    ).toEqual([
      { kind: "author", value: "ada hopper" },
      { kind: "ref", value: "main" },
      { kind: "any", value: "pref:cache" },
    ]);
    expect(parseSearchTokens('author:""')).toEqual([]);
    expect(parseSearchTokens("author:")).toEqual([]);
  });
  it("turns the typed text into a field, or adds one to it", () => {
    expect(searchByField("author", "Ada Hopper")).toBe('author:"Ada Hopper"');
    expect(searchByField("ref", 'author:"Ada Hopper"')).toBe(
      'author:"Ada Hopper" ref:""',
    );
    expect(searchByField("author", "author:ada")).toBe('author:"ada"');
    expect(searchByField("author", "pref: cache")).toBe('author:"pref: cache"');
    expect(searchByField("ref", "author:ada fix")).toBe(
      'author:ada fix ref:""',
    );
  });
  it("keeps only the value of a single field for searches without fields", () => {
    expect(withoutField('author:"Ada Hopper"')).toBe("Ada Hopper");
    expect(withoutField("ref:main")).toBe("main");
    expect(withoutField("author:ada fix")).toBe("author:ada fix");
    expect(withoutField("fix cache")).toBe("fix cache");
  });
});

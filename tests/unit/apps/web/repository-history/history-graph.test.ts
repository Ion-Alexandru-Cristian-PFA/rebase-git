import { describe, expect, it } from "vite-plus/test";
import {
  historyCommit as commit,
  historyGraph,
} from "#tests-support/history.ts";
import { HistoryGraph } from "#web/features/repository-history/history-graph.ts";

describe("history graph order", () => {
  it("keeps the newest rank of a commit added again with an older one", () => {
    const graph = new HistoryGraph();
    graph.add(commit("retried"), 1);
    graph.add(commit("older"), 2);
    graph.add(commit("retried"), 3);

    expect(graph.topology().oids).toEqual(["retried", "older"]);
  });

  it("merges commits added after a search into the newest-first order", () => {
    const graph = new HistoryGraph();
    graph.add(commit("a", [], 5), 5);
    graph.add(commit("b", [], 3), 6);
    graph.add(commit("c", [], 3), 7);
    graph.newest();
    graph.add(commit("d", [], 4), 1);
    graph.add(commit("e", [], 3), 2);
    graph.add(commit("f", [], 9), 3);

    expect(Array.from(graph.newest(), (id) => graph.oid(id))).toEqual([
      "f",
      "a",
      "d",
      "e",
      "b",
      "c",
    ]);
  });
});

describe("history graph relation", () => {
  const graph = historyGraph([
    commit("merged", ["main", "topic"]),
    commit("topic", ["side"]),
    commit("main", ["trunk"]),
    commit("side", ["base"]),
    commit("trunk", ["base"]),
    commit("base", ["root"]),
    commit("root"),
  ]);

  it("counts the commits only each side has", () => {
    expect(graph.relation("topic", "main")).toEqual({ ahead: 2, behind: 2 });
    expect(graph.relation("merged", "main")).toEqual({ ahead: 3, behind: 0 });
    expect(graph.relation("base", "merged")).toEqual({ ahead: 0, behind: 5 });
    expect(graph.relation("main", "main")).toEqual({ ahead: 0, behind: 0 });
  });

  it("gives no answer when history is missing or unknown", () => {
    expect(graph.relation("unknown", "main")).toBeUndefined();
    const shallow = historyGraph([
      commit("left", ["cut"]),
      commit("right", ["base"]),
      commit("base"),
    ]);
    expect(shallow.relation("left", "right")).toBeUndefined();
  });

  it("lists the commits a rebase moves onto another commit", () => {
    expect(graph.range("topic", "main")).toEqual({
      moving: ["topic", "side"],
      count: 2,
      based: false,
    });
    expect(graph.range("merged", "topic")).toEqual({
      moving: ["merged", "main", "trunk"],
      count: 3,
      based: true,
    });
    expect(graph.range("base", "merged")).toEqual({
      moving: [],
      count: 0,
      based: false,
    });
    expect(graph.range("main", "main")).toEqual({
      moving: [],
      count: 0,
      based: true,
    });
  });

  it("walks the whole history when a parent is stored before its child", () => {
    const graph = new HistoryGraph();
    graph.add(commit("base"), 0);
    graph.add(commit("head", ["base"]), 1);
    graph.add(commit("onto", ["base"]), 2);

    expect(graph.range("head", "onto")).toEqual({
      moving: ["head"],
      count: 1,
      based: false,
    });
    expect(graph.relation("head", "onto")).toBeUndefined();
  });
});

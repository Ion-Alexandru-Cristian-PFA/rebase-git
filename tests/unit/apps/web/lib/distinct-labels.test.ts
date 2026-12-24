import { expect, it } from "vite-plus/test";
import { distinctLabels } from "#web/lib/distinct-labels.ts";

it("adds the shortest parent path that tells same-named folders apart", () => {
  const labels = distinctLabels([
    { name: "shop", path: "/code/shop" },
    { name: "atlas", path: "/code/work/api/atlas" },
    { name: "atlas", path: "/code/home/api/atlas" },
    { name: "atlas", path: "C:\\code\\old\\atlas" },
  ]);

  expect([...labels.values()]).toEqual([
    "shop",
    "atlas (work/api)",
    "atlas (home/api)",
    "atlas (old)",
  ]);
});

import { cp, mkdir, rm } from "node:fs/promises";
import { build } from "esbuild";
import { buildNode, buildRuntime } from "#packaging/build-runtime.ts";

const outputDirectory = "src/apps/desktop/dist/package";
await buildRuntime(
  "src/apps/desktop/dist/runtime",
  process.env.TARGET_ARCH ?? process.arch,
);
await rm(outputDirectory, { force: true, recursive: true });
await mkdir(outputDirectory, { recursive: true });
await Promise.all([
  cp("src/apps/desktop/assets", `${outputDirectory}/assets`, {
    recursive: true,
  }),
  buildNode("src/apps/desktop/main.ts", `${outputDirectory}/main.js`),
  build({
    bundle: true,
    conditions: ["node", "import"],
    entryPoints: ["src/apps/desktop/preload.ts"],
    external: ["electron"],
    format: "cjs",
    minifySyntax: true,
    outfile: `${outputDirectory}/preload.cjs`,
    platform: "node",
    target: "node24",
  }),
]);

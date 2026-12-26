import { stat } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { resolve } from "node:path";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vite-plus";
import { BaseSequencer, type TestSpecification } from "vite-plus/test/node";

process.env.NODE_ENV = "production";

const launcher = process.ppid;
setInterval(() => {
  if (process.ppid !== launcher) process.exit(1);
}, 1_000).unref();

const maxWorkers = Math.max(1, Math.min(6, availableParallelism() - 1));

const conditionTimeout = { poll: { interval: 10, timeout: 10_000 } };

class BalancedSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]) {
    const { index, count } = this.ctx.config.shard ?? { index: 1, count: 1 };
    const sized = await Promise.all(
      files.map(async (file) => ({
        file,
        size: (await stat(file.moduleId)).size,
      })),
    );
    sized.sort(
      (left, right) =>
        right.size - left.size ||
        left.file.moduleId.localeCompare(right.file.moduleId),
    );
    const shards = Array.from({ length: count }, () => ({
      files: [] as TestSpecification[],
      size: 0,
    }));
    for (const { file, size } of sized) {
      const smallest = shards.reduce((left, right) =>
        right.size < left.size ? right : left,
      );
      smallest.files.push(file);
      smallest.size += size;
    }
    return shards[index - 1]?.files ?? [];
  }
}

const testProject = (
  name: "integration" | "unit",
  test: {
    env?: Record<string, string>;
    exclude?: string[];
    globalSetup?: string;
    expect?: typeof conditionTimeout;
    isolate?: boolean;
    pool?: "threads";
    hookTimeout?: number;
    testTimeout?: number;
    unstubEnvs?: boolean;
  } = {},
) => ({
  extends: true as const,
  test: {
    environment: "node" as const,
    ...test,
    include: [`tests/${name}/**/*.test.ts`],
    name,
  },
});

const browserProject = (
  name: "integration-browser" | "ui",
  include: string,
  test: {
    isolate?: boolean;
    setupFiles?: string[];
    testTimeout?: number;
  } = {},
) => ({
  extends: "./src/apps/web/vite.config.ts",
  optimizeDeps: {
    include: ["@orpc/client", "@orpc/client/websocket", "zod"],
  },
  test: {
    browser: {
      enabled: true,
      headless: true,
      instances: [{ browser: "chromium" as const }],
      locators: { exact: false },
      provider: playwright(
        name === "integration-browser"
          ? {
              launchOptions: {
                channel: "chromium",
                ignoreDefaultArgs: ["--disable-back-forward-cache"],
              },
            }
          : { contextOptions: { reducedMotion: "reduce" } },
      ),
      screenshotDirectory: "tests/.artifacts/vitest",
      viewport: { height: 720, width: 1280 },
    },
    expect: conditionTimeout,
    include: [include],
    name,
    ...test,
  },
});

export default defineConfig({
  test: {
    maxWorkers,
    sequence: { sequencer: BalancedSequencer },
    attachmentsDir: "tests/.artifacts/vitest",
    projects: [
      testProject("unit", {
        expect: conditionTimeout,
        isolate: false,
        pool: "threads",
        testTimeout: 30_000,
      }),
      testProject("integration", {
        env: {
          GIT_CONFIG_GLOBAL: resolve("tests/support/gitconfig"),
          GIT_CONFIG_NOSYSTEM: "1",
        },
        exclude: ["tests/integration/**/*.browser.test.ts"],
        globalSetup: "./tests/support/environment-server.ts",
        expect: conditionTimeout,
        hookTimeout: 30_000,
        testTimeout: 30_000,
        unstubEnvs: true,
      }),
      browserProject(
        "integration-browser",
        "tests/integration/**/*.browser.test.{ts,tsx}",
        { testTimeout: 30_000 },
      ),
      browserProject("ui", "tests/ui/**/*.test.tsx", {
        isolate: false,
        testTimeout: 30_000,
        setupFiles: ["./tests/ui/setup.ts"],
      }),
    ],
  },
});

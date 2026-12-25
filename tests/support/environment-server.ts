import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";

export const cliPath =
  process.env.REBASE_TEST_CLI ?? resolve("src/apps/server/cli.ts");

export function startEnvironmentServer(
  homeDirectory: string,
  arguments_: readonly string[] = [],
  environment: NodeJS.ProcessEnv = {},
) {
  const inheritedEnvironment = { ...process.env };
  if (environment.PATH !== undefined) {
    for (const name of Object.keys(inheritedEnvironment)) {
      if (name.toLowerCase() === "path") delete inheritedEnvironment[name];
    }
  }
  const child = spawn(process.execPath, [cliPath, ...arguments_], {
    env: {
      ...inheritedEnvironment,
      BROWSER: "none",
      HOME: homeDirectory,
      USERPROFILE: homeDirectory,
      ...environment,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  const waitFor = <T>(read: (output: string) => T | undefined) =>
    waitForOutput(
      child,
      () => read(stdout),
      () => stderr,
    );
  return {
    child,
    stderr: () => stderr,
    stdout: () => stdout,
    stop: async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    },
    waitFor,
    waitForPairingUrl: () =>
      waitFor((output) => output.match(/^Pairing URL: (http:\/\/\S+)$/m)?.[1]),
  };
}

function waitForOutput<T>(
  child: ChildProcessWithoutNullStreams,
  read: () => T | undefined,
  readError: () => string,
) {
  return new Promise<T>((resolveOutput, rejectOutput) => {
    const inspect = () => {
      const output = read();
      if (output !== undefined) {
        cleanup();
        resolveOutput(output);
      }
    };
    const exited = () => {
      cleanup();
      rejectOutput(
        new Error(`Server exited before it was ready. ${readError()}`),
      );
    };
    const cleanup = () => {
      child.stdout.off("data", inspect);
      child.off("exit", exited);
    };
    child.stdout.on("data", inspect);
    child.once("exit", exited);
    inspect();
  });
}

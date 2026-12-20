import { z } from "zod";
import { uninterruptible } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  decodeHostJson,
  hostCommandOutput,
  hostGet,
  hostJsonReader,
  unavailable,
} from "#server/features/source-control/git-host.ts";

export interface AzureDevOpsClient {
  readonly version: () => Promise<string | undefined>;
  readonly account: () => Promise<string | undefined>;
  readonly accessToken: () => Promise<string>;
  readonly get: (url: string, accessToken: string) => Promise<string>;
}

const azureDevOpsResource = "499b84ac-1321-427f-aa17-267ca6975798";
const tokenRenewalMargin = 300_000;
const decodeVersion = decodeHostJson(z.object({ "azure-cli": z.string() }));

export function createAzureDevOpsClient(): AzureDevOpsClient {
  const az = (args: readonly string[]) =>
    hostCommandOutput("az", args, { shim: true });
  let token: { readonly value: string; readonly renewAt: number } | undefined;
  let reading: Promise<string> | undefined;
  let observedAccount: string | undefined;
  let generation = 0;
  const forgetToken = () => {
    token = undefined;
    reading = undefined;
    generation += 1;
  };
  const readToken = async () => {
    const readFor = generation;
    const [value = "", expiresOn = ""] = (
      await az([
        "account",
        "get-access-token",
        "--resource",
        azureDevOpsResource,
        "--query",
        "[accessToken, expires_on]",
        "--output",
        "tsv",
      ])
    )
      .trim()
      .split(/\s+/);
    if (value === "") throw unavailable;
    if (readFor === generation)
      token = {
        value,
        renewAt: Number(expiresOn) * 1_000 - tokenRenewalMargin,
      };
    return value;
  };
  return {
    version: async () => {
      try {
        const version = decodeVersion(
          await az(["version", "--output", "json"]),
        );
        return `azure-cli ${version["azure-cli"]}`;
      } catch {
        return undefined;
      }
    },
    account: async () => {
      const signedIn = await az([
        "account",
        "show",
        "--query",
        "user.name",
        "--output",
        "tsv",
      ]).then(
        (output) => output.trim() || undefined,
        () => undefined,
      );
      if (signedIn === undefined || signedIn !== observedAccount) forgetToken();
      observedAccount = signedIn;
      return signedIn;
    },
    accessToken: () => {
      if (token !== undefined && Date.now() < token.renewAt)
        return Promise.resolve(token.value);
      if (reading !== undefined) return reading;
      const pending = uninterruptible(readToken).finally(() => {
        if (reading === pending) reading = undefined;
      });
      reading = pending;
      return pending;
    },
    get: async (url, accessToken) => {
      const { status, body } = await hostGet(url, {
        authorization: `Bearer ${accessToken}`,
      });
      if (status === 401 && token?.value === accessToken) token = undefined;
      if (status < 200 || status >= 300) throw unavailable;
      return body;
    },
  };
}

export function reader(client: AzureDevOpsClient, accessToken: string) {
  return hostJsonReader((url) => client.get(url, accessToken));
}

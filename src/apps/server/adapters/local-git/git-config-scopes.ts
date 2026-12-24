import {
  type GitCommandRunner,
  gitFailed,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";

export type ConfigScope = "--global" | "--local";

type ScopedValue = {
  readonly scope: string;
  readonly origin: string;
  readonly value: string;
};

export interface ConfigKeys<Key extends string> {
  readonly keys: readonly Key[];
  readonly type?: "bool";
}

export type ScopedConfig<Key extends string> = ReadonlyMap<
  Key,
  readonly ScopedValue[]
>;

const scopes: Readonly<Record<ConfigScope, readonly string[]>> = {
  "--global": ["system", "global"],
  "--local": ["local", "worktree"],
};

export async function readScopedConfig<Key extends string>(
  git: GitCommandRunner,
  directory: string,
  { keys, type }: ConfigKeys<Key>,
): Promise<ScopedConfig<Key>> {
  const names = new Map(keys.map((key) => [canonicalKey(key), key]));
  const output = await runRepositoryGit(
    git,
    directory,
    [
      "config",
      "-z",
      "--show-scope",
      "--show-origin",
      ...(type === undefined ? [] : [`--type=${type}`]),
      "--get-regexp",
      `^(${[...names.keys()].map(escapeRegex).join("|")})$`,
    ],
    { exitCodes: [0, 1] },
  );
  const values = new Map<Key, ScopedValue[]>(keys.map((key) => [key, []]));
  const parts = output.split("\0");
  for (let index = 0; index + 2 < parts.length; index += 3) {
    const entry = parts[index + 2] ?? "";
    const newline = entry.indexOf("\n");
    const key = names.get(newline < 0 ? entry : entry.slice(0, newline));
    if (key === undefined) continue;
    values.get(key)?.push({
      scope: parts[index] ?? "",
      origin: parts[index + 1] ?? "",
      value: newline < 0 ? "" : entry.slice(newline + 1),
    });
  }
  return values;
}

export function scopedValue<Key extends string>(
  values: ScopedConfig<Key>,
  scope: ConfigScope,
  key: Key,
) {
  return writtenValue(values, scope, key) || undefined;
}

export function writtenValue<Key extends string>(
  values: ScopedConfig<Key>,
  scope: ConfigScope,
  key: Key,
) {
  return winner(values, scope, key)?.value.trim();
}

export async function saveScopedConfig<Key extends string>(
  git: GitCommandRunner,
  directory: string,
  scope: ConfigScope,
  config: ConfigKeys<Key>,
  writes: Readonly<Partial<Record<Key, string | null>>>,
) {
  const written = config.keys.filter((key) => writes[key] !== undefined);
  for (const key of written) {
    const value = writes[key];
    if (value === null || value === undefined)
      await runRepositoryGit(
        git,
        directory,
        ["config", scope, "--unset-all", key],
        { exitCodes: [0, 5] },
      );
    else
      await runRepositoryGit(git, directory, [
        "config",
        scope,
        "--replace-all",
        key,
        value,
      ]);
  }
  const values = await readScopedConfig(git, directory, config);
  const key = written.find(
    (candidate) =>
      scopedValue(values, scope, candidate) !==
      (writes[candidate] ?? undefined),
  );
  const shadow = key && winner(values, scope, key);
  if (key !== undefined && shadow !== undefined)
    throw gitFailed(
      "Failed",
      `${shadow.origin.replace(/^file:/, "")} sets ${key}, so change it there.`,
    );
  return values;
}

function canonicalKey(key: string) {
  const section = key.indexOf(".");
  const name = key.lastIndexOf(".");
  return `${key.slice(0, section).toLowerCase()}${key.slice(section, name)}${key.slice(name).toLowerCase()}`;
}

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function winner<Key extends string>(
  values: ScopedConfig<Key>,
  scope: ConfigScope,
  key: Key,
) {
  return values
    .get(key)
    ?.filter((value) => scopes[scope].includes(value.scope))
    .at(-1);
}

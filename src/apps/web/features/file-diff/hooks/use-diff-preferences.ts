import { createStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

export interface DiffPreferences {
  readonly split: boolean;
  readonly wrap: boolean;
  readonly tree: boolean;
  readonly commitTree: boolean;
  readonly hideWhitespace: boolean;
}

export const defaultDiffPreferences: DiffPreferences = {
  split: false,
  wrap: true,
  tree: true,
  commitTree: false,
  hideWhitespace: false,
};

const preferencesStore = createStoredStore(
  "rebase:diff-preferences:v1",
  decodeDiffPreferences,
  { followOtherWindows: true },
);

export function useDiffPreferences() {
  return [useStore(preferencesStore), preferencesStore.set] as const;
}

function decodeDiffPreferences(saved: unknown): DiffPreferences {
  if (typeof saved !== "object" || saved === null)
    return defaultDiffPreferences;
  const read = (key: keyof DiffPreferences): boolean => {
    const stored: unknown = Reflect.get(saved, key);
    return typeof stored === "boolean" ? stored : defaultDiffPreferences[key];
  };
  return {
    split: read("split"),
    wrap: read("wrap"),
    tree: read("tree"),
    commitTree: read("commitTree"),
    hideWhitespace: read("hideWhitespace"),
  };
}

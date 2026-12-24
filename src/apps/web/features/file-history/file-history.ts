import { isObjectId } from "#contracts/git/git-values.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { usePanelFeature } from "#web/features/workspace-panel/api.ts";

export interface FileHistoryInput {
  readonly _tag: "FileHistory";
  readonly path: string;
  readonly from?: string;
}

export function isFileHistoryInput(input: unknown): input is FileHistoryInput {
  return (
    typeof input === "object" &&
    input !== null &&
    "_tag" in input &&
    input._tag === "FileHistory" &&
    "path" in input &&
    typeof input.path === "string" &&
    input.path !== "" &&
    (!("from" in input) || isObjectId(input.from))
  );
}

export function fileHistoryTab(input: unknown) {
  if (!isFileHistoryInput(input)) return undefined;
  return {
    key: input.path,
    names: pathNames(input.path, (name) => [`History: ${name}`]),
  };
}

export function pathNames(
  path: string,
  label: (name: string) => readonly [string, ...string[]],
): readonly [string, ...string[]] {
  const parts = path.split("/");
  const [first, ...longer] = parts.map((_, index) =>
    label(parts.slice(-index - 1).join("/")),
  );
  return [...(first ?? label(path)), ...longer.flat()];
}

export function useFileHistoryAction() {
  const dispatch = usePanelFeature()?.dispatch;
  return (paths: readonly string[], from?: string): readonly Action[] => {
    const [path] = paths;
    if (dispatch === undefined || path === undefined || paths.length !== 1)
      return [];
    return [
      {
        id: "file-history",
        label: "File history",
        enabled: true,
        run: () =>
          dispatch({
            type: "open",
            kind: "history",
            input: {
              _tag: "FileHistory",
              path,
              ...(from === undefined ? {} : { from }),
            },
          }),
      },
    ];
  };
}

import type { Action } from "#web/components/ui/action-menu.tsx";
import { pathNames } from "#web/features/file-history/file-history.ts";
import { usePanelFeature } from "#web/features/workspace-panel/api.ts";

export interface BlameInput {
  readonly _tag: "Blame";
  readonly path: string;
  readonly revision: string | null;
  readonly line?: number;
  readonly from?: BlameInput;
}

export function isBlameInput(input: unknown): input is BlameInput {
  return (
    typeof input === "object" &&
    input !== null &&
    "_tag" in input &&
    input._tag === "Blame" &&
    "path" in input &&
    typeof input.path === "string" &&
    input.path !== "" &&
    "revision" in input &&
    (input.revision === null || typeof input.revision === "string") &&
    (!("line" in input) || Number.isInteger(input.line)) &&
    (!("from" in input) || isBlameInput(input.from))
  );
}

export function blameTab(input: unknown) {
  if (!isBlameInput(input)) return undefined;
  let first = input;
  while (first.from !== undefined) first = first.from;
  const revision = input.revision?.slice(0, 8);
  return {
    key: `${first.revision ?? "working"}:${first.path}`,
    names: pathNames(input.path, (name) =>
      revision === undefined
        ? [`Blame: ${name}`]
        : [`Blame: ${name}`, `Blame: ${name} at ${revision}`],
    ),
  };
}

export function useBlameAction() {
  const dispatch = usePanelFeature()?.dispatch;
  return (
    paths: readonly string[],
    revision: string | null,
  ): readonly Action[] => {
    const [path] = paths;
    if (dispatch === undefined || path === undefined || paths.length !== 1)
      return [];
    return [
      {
        id: "blame",
        label: "Blame",
        enabled: true,
        run: () =>
          dispatch({
            type: "open",
            kind: "blame",
            input: { _tag: "Blame", path, revision },
          }),
      },
    ];
  };
}

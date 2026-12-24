import { createContext, useContext } from "react";
import type { RepositoryFilesystemHost } from "#contracts/desktop-host/desktop-host.contract.ts";
import { type Action, submenu } from "#web/components/ui/action-menu.tsx";
import { writeClipboardText } from "#web/features/clipboard/write-clipboard-text.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";

export const RepositoryFilesystem = createContext<
  RepositoryFilesystemHost | undefined
>(undefined);

export function usePathActions(worktreePath: string) {
  const host = useContext(RepositoryFilesystem);
  const errorToast = useErrorToast();
  return (paths: readonly string[], onDisk: boolean): readonly Action[] => {
    const [only] = paths;
    return [
      submenu({ id: "copy", label: "Copy", group: "edit" }, [
        {
          id: "copyPath",
          label: paths.length === 1 ? "Path" : "Paths",
          enabled: true,
          run: () =>
            void writeClipboardText(paths.join("\n")).catch(() =>
              errorToast.show("copyPath"),
            ),
        },
      ]),
      ...(host === undefined || only === undefined || paths.length > 1
        ? []
        : [
            {
              id: "showInFolder",
              label: "Show in folder",
              enabled: onDisk,
              group: "edit" as const,
              run: () =>
                void host
                  .revealRepository(`${worktreePath}/${only}`)
                  .catch(() => errorToast.show("showInFolder")),
            },
          ]),
    ];
  };
}

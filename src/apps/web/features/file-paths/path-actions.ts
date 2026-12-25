import { createContext, useContext } from "react";
import type { RepositoryFilesystemHost } from "#contracts/desktop-host/desktop-host.contract.ts";
import {
  editorLink,
  editors,
} from "#contracts/desktop-host/editors.contract.ts";
import { type Action, submenu } from "#web/components/ui/action-menu.tsx";
import { writeClipboardText } from "#web/features/clipboard/write-clipboard-text.ts";
import { filesAreLocal, useEditor } from "#web/features/file-paths/editor.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";

export const RepositoryFilesystem = createContext<
  RepositoryFilesystemHost | undefined
>(undefined);

export function usePathActions(worktreePath: string) {
  const host = useContext(RepositoryFilesystem);
  const errorToast = useErrorToast();
  const [editor] = useEditor();
  const inWsl =
    worktreePath.startsWith("/") && navigator.userAgent.includes("Windows");
  const editable = filesAreLocal() && !inWsl;
  return (paths: readonly string[], onDisk: boolean): readonly Action[] => {
    const [only] = paths;
    const openers: readonly Action[] =
      only === undefined || paths.length > 1
        ? []
        : [
            ...(!editable
              ? []
              : [
                  {
                    id: "openInEditor",
                    label: editors[editor],
                    enabled: onDisk,
                    group: "edit" as const,
                    run: () => {
                      const link = editorLink(
                        editor,
                        `${worktreePath}/${only}`,
                      );
                      if (host === undefined) window.location.assign(link);
                      else window.open(link);
                    },
                  },
                ]),
            ...(host === undefined
              ? []
              : [
                  {
                    id: "showInFolder",
                    label: "Folder",
                    enabled: onDisk,
                    group: "edit" as const,
                    run: () =>
                      void host
                        .revealRepository(`${worktreePath}/${only}`)
                        .catch(() => errorToast.show("showInFolder")),
                  },
                ]),
          ];
    const [opener] = openers;
    return [
      ...(opener === undefined
        ? []
        : openers.length === 1
          ? [{ ...opener, label: `Open in ${opener.label}` }]
          : [
              submenu(
                { id: "openIn", label: "Open in", group: "edit" },
                openers,
              ),
            ]),
      {
        id: "copyPath",
        label: paths.length === 1 ? "Copy path" : "Copy paths",
        enabled: true,
        group: "edit",
        run: () =>
          void writeClipboardText(paths.join("\n")).catch(() =>
            errorToast.show("copyPath"),
          ),
      },
    ];
  };
}

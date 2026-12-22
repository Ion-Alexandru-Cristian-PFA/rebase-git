import { contextBridge, ipcRenderer } from "electron";
import type {
  DesktopHostBridge,
  EnvironmentAccessPurpose,
} from "#contracts/desktop-host/desktop-host.contract.ts";
import type {
  DesktopUpdateSnapshot,
  DesktopUpdates,
  ReleaseChannel,
} from "#contracts/desktop-updates/desktop-updates.contract.ts";
import {
  applicationUpdaterIpc,
  desktopApplicationIpc,
  repositoryFilesystemIpc,
} from "#desktop/ipc-channels.ts";

const host = Object.freeze({
  getEnvironmentAccess: (purpose: EnvironmentAccessPurpose) =>
    ipcRenderer.invoke(desktopApplicationIpc.getEnvironmentAccess, purpose),
  revealRepository: (path: string) =>
    ipcRenderer.invoke(repositoryFilesystemIpc.revealRepository, path),
  updates: process.argv.includes("--rebase-app-updates")
    ? createDesktopUpdatesBridge()
    : undefined,
}) satisfies DesktopHostBridge;
contextBridge.exposeInMainWorld("rebaseHost", host);

function createDesktopUpdatesBridge(): DesktopUpdates {
  return Object.freeze({
    checkForUpdates: () => ipcRenderer.invoke(applicationUpdaterIpc.check),
    getSnapshot: () => ipcRenderer.invoke(applicationUpdaterIpc.snapshot),
    installUpdate: () => ipcRenderer.invoke(applicationUpdaterIpc.install),
    selectReleaseChannel: (channel: ReleaseChannel) =>
      ipcRenderer.invoke(applicationUpdaterIpc.selectReleaseChannel, channel),
    setCheckAutomatically: (enabled: boolean) =>
      ipcRenderer.invoke(applicationUpdaterIpc.setCheckAutomatically, enabled),
    subscribe: (listener: (snapshot: DesktopUpdateSnapshot) => void) => {
      const handleSnapshot = (
        _event: Electron.IpcRendererEvent,
        snapshot: DesktopUpdateSnapshot,
      ) => listener(snapshot);
      ipcRenderer.on(applicationUpdaterIpc.snapshotChanged, handleSnapshot);
      return () =>
        ipcRenderer.removeListener(
          applicationUpdaterIpc.snapshotChanged,
          handleSnapshot,
        );
    },
  });
}

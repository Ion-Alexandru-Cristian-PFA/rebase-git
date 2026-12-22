import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import type {
  DesktopEnvironmentAccess,
  EnvironmentAccessPurpose,
} from "#contracts/desktop-host/desktop-host.contract.ts";
import {
  type DesktopUpdateSnapshot,
  ReleaseChannel,
} from "#contracts/desktop-updates/desktop-updates.contract.ts";
import {
  connectDesktop,
  createAccessRenewal,
  type DesktopRenderer,
} from "#desktop/app/desktop-application.ts";
import { installDesktopRuntime } from "#desktop/app/desktop-runtime.ts";
import { createApplicationUpdateSettingsStore } from "#desktop/features/application-updates/application-update-settings-store.ts";
import {
  type ApplicationUpdater,
  createApplicationUpdater,
  updatesItself,
} from "#desktop/features/application-updates/application-updater.ts";
import { registerRepositoryFilesystemIpc } from "#desktop/features/repository-filesystem-ipc.ts";
import {
  applicationUpdaterIpc,
  desktopApplicationIpc,
} from "#desktop/ipc-channels.ts";
import {
  createTrustedIpcHandler,
  isExternalPullRequestLink,
  isTrustedRendererLocation,
  licenseSourceLinks,
  type TrustedIpcHandler,
} from "#desktop/platform/renderer-trust.ts";

const desktopIconPath = fileURLToPath(
  new URL("./assets/icon.png", import.meta.url),
);
const dockIconPath = fileURLToPath(
  new URL("./assets/icon-mac.png", import.meta.url),
);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => app.exit(0));
}

if (app.requestSingleInstanceLock()) void start().catch(reportStartupFailure);
else app.quit();

async function start() {
  await app.whenReady();
  app.dock?.setIcon(dockIconPath);
  const appUpdates = updatesItself({
    appImage: process.env.APPIMAGE,
    appImageMount: realDirectory(process.env.APPDIR),
    executable: process.execPath,
    packaged: app.isPackaged,
    platform: process.platform,
  });
  const runtime = app.isPackaged
    ? join(process.resourcesPath, "runtime")
    : fileURLToPath(new URL("../runtime", import.meta.url));
  const launch = app.isPackaged
    ? await installDesktopRuntime(homedir(), runtime, app.getVersion())
    : { command: "node", arguments: [join(runtime, "runtime.js")] };
  const renderer = resolveRenderer(process.argv, runtime, app.isPackaged);
  const trusted = createTrustedIpcHandler(renderer);
  let applicationUpdater: Promise<ApplicationUpdater> | undefined;
  const updater = () => (applicationUpdater ??= createUpdater());
  if (appUpdates) registerApplicationUpdaterIpc(updater, trusted);
  registerRepositoryFilesystemIpc(trusted);
  let connecting: Promise<DesktopEnvironmentAccess> | undefined;
  const connect = () =>
    (connecting ??= connectDesktop(launch).finally(() => {
      connecting = undefined;
    }));
  const activate = () => openWindow(connect, renderer, trusted, appUpdates);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0)
      void activate().catch(reportStartupFailure);
  });
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window === undefined) void activate().catch(reportStartupFailure);
    else {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  await activate();
  if (appUpdates) void (await updater()).start();
}

function realDirectory(path: string | undefined) {
  if (path === undefined) return undefined;
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

async function createUpdater() {
  const updateSettings = createApplicationUpdateSettingsStore(
    join(app.getPath("userData"), "update-settings.json"),
  );
  const [{ default: electronUpdater }, settings] = await Promise.all([
    import("electron-updater"),
    updateSettings.read(),
  ]);
  const updater = createApplicationUpdater(electronUpdater.autoUpdater, {
    saveSettings: updateSettings.write,
    settings,
  });
  updater.subscribe(sendSnapshot);
  return updater;
}

async function openWindow(
  connect: () => Promise<DesktopEnvironmentAccess>,
  renderer: DesktopRenderer,
  trusted: TrustedIpcHandler,
  appUpdates: boolean,
) {
  let access = connect();
  const renew = createAccessRenewal(connect);
  const window = new BrowserWindow({
    backgroundColor: "#000000",
    height: 800,
    icon: desktopIconPath,
    show: false,
    webPreferences: {
      additionalArguments: appUpdates ? ["--rebase-app-updates"] : [],
      contextIsolation: true,
      nodeIntegration: false,
      preload: fileURLToPath(new URL("./preload.cjs", import.meta.url)),
      sandbox: true,
    },
    width: 1200,
  });

  window.webContents.ipc.handle(
    desktopApplicationIpc.getEnvironmentAccess,
    trusted(async (_event, purpose: EnvironmentAccessPurpose) => {
      const renewed = await renew(await access, purpose);
      access = Promise.resolve(renewed);
      return renewed;
    }),
  );
  preventUntrustedNavigation(window, renderer);
  let licenseLinks: Promise<ReadonlySet<string>> | undefined;
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalPullRequestLink(url)) void shell.openExternal(url);
    else {
      licenseLinks ??= licenseSourceLinks(renderer);
      void licenseLinks.then((links) => {
        if (links.has(url)) void shell.openExternal(url);
      });
    }
    return { action: "deny" };
  });
  window.once("ready-to-show", () => window.show());

  try {
    await Promise.all([
      access,
      renderer.type === "url"
        ? window.loadURL(renderer.url)
        : window.loadFile(renderer.path),
    ]);
  } catch (error) {
    if (!window.isDestroyed()) window.destroy();
    throw error;
  }
}

function preventUntrustedNavigation(
  window: BrowserWindow,
  renderer: DesktopRenderer,
) {
  const guardNavigation = (event: Electron.Event, target: string) => {
    if (!isTrustedRendererLocation(renderer, target)) event.preventDefault();
  };
  window.webContents.on("will-navigate", guardNavigation);
  window.webContents.on("will-redirect", guardNavigation);
}

function resolveRenderer(
  arguments_: readonly string[],
  runtime: string,
  packaged: boolean,
): DesktopRenderer {
  const rendererUrl = arguments_
    .find((argument) => argument.startsWith("--renderer-url="))
    ?.slice("--renderer-url=".length);

  if (rendererUrl !== undefined && !packaged) {
    return { type: "url", url: new URL(rendererUrl).href };
  }

  return {
    type: "file",
    path: join(runtime, "web", "index.html"),
  };
}

function reportStartupFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
  dialog.showErrorBox("Rebase could not start", message);
  app.quit();
}

function registerApplicationUpdaterIpc(
  updater: () => Promise<ApplicationUpdater>,
  trusted: TrustedIpcHandler,
) {
  ipcMain.handle(
    applicationUpdaterIpc.snapshot,
    trusted(async () => (await updater()).getSnapshot()),
  );
  ipcMain.handle(
    applicationUpdaterIpc.check,
    trusted(async () => (await updater()).checkForUpdates()),
  );
  ipcMain.handle(
    applicationUpdaterIpc.install,
    trusted(async () => {
      const ready = await updater();
      const startsBeforeQuit =
        process.platform === "linux" &&
        ready.getSnapshot().status._tag === "Ready";
      if (startsBeforeQuit) app.releaseSingleInstanceLock();
      try {
        ready.installUpdate();
      } finally {
        if (startsBeforeQuit && ready.getSnapshot().status._tag === "Error")
          app.requestSingleInstanceLock();
      }
    }),
  );
  ipcMain.handle(
    applicationUpdaterIpc.selectReleaseChannel,
    trusted(async (_event, value: unknown) =>
      (await updater()).selectReleaseChannel(ReleaseChannel.parse(value)),
    ),
  );
  ipcMain.handle(
    applicationUpdaterIpc.setCheckAutomatically,
    trusted(async (_event, value: unknown) => {
      if (typeof value !== "boolean") {
        throw new TypeError("checkAutomatically must be a boolean.");
      }
      return (await updater()).setCheckAutomatically(value);
    }),
  );
}

function sendSnapshot(snapshot: DesktopUpdateSnapshot) {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(applicationUpdaterIpc.snapshotChanged, snapshot);
  }
}

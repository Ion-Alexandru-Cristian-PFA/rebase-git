import type { DesktopUpdates } from "#contracts/desktop-updates/desktop-updates.contract.ts";

export interface RepositoryFilesystemHost {
  revealRepository(path: string): Promise<void>;
}

export interface DesktopEnvironmentAccess {
  readonly origin: string;
  readonly credential: string;
}

export interface DesktopHostBridge extends RepositoryFilesystemHost {
  getEnvironmentAccess(): Promise<DesktopEnvironmentAccess>;
  readonly updates: DesktopUpdates | undefined;
}

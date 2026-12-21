import type { DesktopUpdates } from "#contracts/desktop-updates/desktop-updates.contract.ts";

export interface RepositoryFilesystemHost {
  revealRepository(path: string): Promise<void>;
}

export interface DesktopEnvironmentAccess {
  readonly origin: string;
  readonly credential: string;
}

export type EnvironmentAccessPurpose = "open" | "reconnect";

export interface DesktopHostBridge extends RepositoryFilesystemHost {
  getEnvironmentAccess(
    purpose: EnvironmentAccessPurpose,
  ): Promise<DesktopEnvironmentAccess>;
  readonly updates: DesktopUpdates | undefined;
}

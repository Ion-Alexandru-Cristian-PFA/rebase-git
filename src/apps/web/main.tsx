import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  createBrowserLocalEnvironmentSession,
  readDesktopHostBridge,
} from "#web/app/environment/browser-local-environment-session.ts";
import { ApplicationShell } from "#web/app/shell/application-shell.tsx";
import { loadScreensAhead } from "#web/components/ui/lazy-content.tsx";
import { RepositoryFilesystem } from "#web/features/file-paths/path-actions.ts";
import { connectRepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import { startTheme } from "#web/features/theme/theme.ts";
import {
  commitInspectionPanel,
  workingChangesPanel,
} from "#web/features/workspace-panel/workspace-panel-definitions.ts";
import { createEnvironmentInvalidation } from "#web/platform/query/environment-invalidation.ts";
import { createEnvironmentQueryClient } from "#web/platform/query/environment-query.ts";
import {
  createEnvironmentQueryPersistence,
  removeExpiredQueries,
} from "#web/platform/query/environment-query-persistence.ts";
import "#web/styles.css";

const rootElement = document.getElementById("root");

if (!(rootElement instanceof HTMLElement)) {
  throw new Error('The web application requires an element with id "root".');
}

startTheme();

const productVersion = import.meta.env.REBASE_PRODUCT_VERSION;
const desktopHost = readDesktopHostBridge();
const queryClient = createEnvironmentQueryClient();
const session = createBrowserLocalEnvironmentSession(desktopHost, {
  onConnect: connectRepositoryHistory,
  invalidation: createEnvironmentInvalidation(queryClient),
});
session.start();
const queryPersistence = createEnvironmentQueryPersistence();

createRoot(rootElement).render(
  <StrictMode>
    <PersistQueryClientProvider
      client={queryClient}
      onSuccess={() => void removeExpiredQueries().catch(() => undefined)}
      persistOptions={queryPersistence}
    >
      <RepositoryFilesystem value={desktopHost}>
        <ApplicationShell
          desktopUpdates={desktopHost?.updates}
          productVersion={productVersion}
          repositoryFilesystem={desktopHost}
          session={session}
        />
      </RepositoryFilesystem>
    </PersistQueryClientProvider>
  </StrictMode>,
);

commitInspectionPanel.Content.loadAhead();
workingChangesPanel.Content.loadAhead();
void loadScreensAhead();

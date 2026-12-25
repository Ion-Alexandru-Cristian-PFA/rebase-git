import { expect, type Page } from "@playwright/test";

export async function openRepository(page: Page, name: string) {
  await page.getByRole("button", { name: "Open a folder" }).click();
  const picker = page.getByRole("dialog", { name: "Open a folder" });
  await picker
    .getByRole("button", { name: new RegExp(`^${name} Repository`) })
    .click();
  await picker
    .getByRole("button", { name: `Open ${name}`, exact: true })
    .click();
  await expect(picker).not.toBeVisible();
}

export async function closeProject(page: Page, name: string) {
  await page
    .getByRole("navigation", { name: "Projects" })
    .getByRole("button", { name, exact: true })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Close", exact: true }).click();
}

export async function hasCompletedHistory(page: Page) {
  return page.evaluate(
    () =>
      new Promise<boolean>((resolve, reject) => {
        const request = indexedDB.open("rebase-repository-history");
        let createdDatabase = false;
        request.onupgradeneeded = () => {
          createdDatabase = true;
          request.transaction?.abort();
        };
        request.onerror = () => {
          if (createdDatabase) {
            resolve(false);
            return;
          }
          reject(request.error);
        };
        request.onsuccess = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains("repositories")) {
            database.close();
            resolve(false);
            return;
          }
          const transaction = database.transaction("repositories", "readonly");
          const repositories = transaction.objectStore("repositories").getAll();
          repositories.onerror = () => {
            database.close();
            reject(repositories.error);
          };
          repositories.onsuccess = () => {
            database.close();
            resolve(
              repositories.result.some(
                (repository: { tips?: unknown }) =>
                  repository.tips !== undefined,
              ),
            );
          };
        };
      }),
  );
}

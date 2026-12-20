import { createStore, keys } from "idb-keyval";
import { expect, it } from "vite-plus/test";
import { AuthorAvatarsApi } from "#contracts/author-avatars/author-avatars.contract.ts";
import type { RouteInput } from "#contracts/environment-connection/environment-route.contract.ts";
import { fakeRequests, respond } from "#tests-support/fake-requests.ts";
import { repositoryScope } from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { AuthorAvatar } from "#web/features/author-avatars/author-avatar.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const pixel =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

it("shows the remembered avatar after a reload without asking the server", async () => {
  const environmentId = crypto.randomUUID();
  const first = await renderAvatar(environmentId);
  await expect.poll(() => document.querySelector("img")?.src).toBe(pixel);
  const remembered = createStore("rebase-environment-query", "queries");
  await expect
    .poll(async () =>
      (await keys(remembered)).some((key) =>
        String(key).includes(environmentId),
      ),
    )
    .toBe(true);
  await first.screen.unmount();

  const reloaded = await renderAvatar(environmentId);

  await expect.poll(() => document.querySelector("img")?.src).toBe(pixel);
  expect(reloaded.asked).toEqual([]);
});

async function renderAvatar(environmentId: string) {
  const asked: RouteInput<typeof AuthorAvatarsApi.read>[] = [];
  const screen = await render(
    <RepositoryScopeProvider scope={repositoryScope()}>
      <AuthorAvatar
        author={{ name: "Alexandru Ion", email: "alex@example.test" }}
      />
    </RepositoryScopeProvider>,
    {
      environment: {
        environmentId,
        requests: fakeRequests(
          respond(AuthorAvatarsApi.read, (input) => {
            asked.push(input);
            return pixel;
          }),
        ),
      },
    },
  );
  return { asked, screen };
}

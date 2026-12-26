import { createHash } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { AuthorAvatarsApi } from "#contracts/author-avatars/author-avatars.contract.ts";
import type { AvatarImages } from "#server/features/author-avatars/author-avatars.ts";
import type { GitHostClients } from "#server/features/source-control/source-control.ts";
import { createRepository, git } from "#tests-support/git.ts";
import { fakeAvatarImages } from "#tests-support/git-hosts/avatar-images.ts";
import { fakeAzureDevOps } from "#tests-support/git-hosts/azure-devops.ts";
import { fakeBitbucket } from "#tests-support/git-hosts/bitbucket.ts";
import { fakeGitHub } from "#tests-support/git-hosts/github.ts";
import { openTestEnvironment } from "#tests-support/server.ts";

const author = "rebase@example.test";
const image = "data:image/png;base64,iVBORw0KGgo=";
const gravatar = `https://gravatar.com/avatar/${createHash("sha256").update(author).digest("hex")}?s=40&d=404`;

async function avatarsFixture(
  origin: string,
  gitHosts: Partial<GitHostClients>,
  avatarImages: AvatarImages,
  { pushed = true } = {},
) {
  const walks: string[] = [];
  const environment = await openTestEnvironment({
    gitHosts,
    avatarImages,
    git: (runner) => ({
      ...runner,
      stream: async function* (command) {
        let output = "";
        for await (const chunk of runner.stream(command)) {
          output += chunk;
          yield chunk;
        }
        if (command.arguments[0] === "log") walks.push(output);
      },
    }),
  });
  const repositoryPath = join(environment.home, "repository");
  await createRepository(repositoryPath);
  await git(repositoryPath, "remote", "add", "origin", origin);
  if (pushed)
    await git(repositoryPath, "update-ref", "refs/remotes/origin/main", "HEAD");
  const repositoryId = (await environment.remember(repositoryPath)).id;
  const service = environment.routes(AuthorAvatarsApi);
  return {
    repositoryPath,
    walks,
    push: async (name: string) => {
      await git(
        repositoryPath,
        "commit",
        "--allow-empty",
        `--author=${name} <${name}@example.test>`,
        "-m",
        name,
      );
      await git(
        repositoryPath,
        "update-ref",
        "refs/remotes/origin/main",
        "HEAD",
      );
      return git(repositoryPath, "rev-parse", "HEAD");
    },
    commit: await git(repositoryPath, "rev-parse", "HEAD"),
    read: (email = "Rebase@Example.test") =>
      service.read({ repositoryId, email }),
  };
}

describe("author avatars", () => {
  it("reads a private GitHub author's avatar through gh once and then from the cache", async () => {
    const url = "https://avatars.githubusercontent.com/u/7?s=40";
    const { github, requests } = fakeGitHub(
      {},
      { avatar: { email: author, url } },
    );
    const { avatarImages, downloads } = fakeAvatarImages({ [url]: image });
    const f = await avatarsFixture(
      "git@github.com:octo/private.git",
      { github },
      avatarImages,
    );

    await expect(f.read()).resolves.toBe(image);
    await expect(f.read()).resolves.toBe(image);

    expect(requests).toEqual([
      { owner: "octo", name: "private", oid: f.commit },
    ]);
    expect(downloads).toEqual([{ url }]);
  });

  it("asks the host about each author's latest pushed commit when looked up together", async () => {
    const { github, requests } = fakeGitHub({});
    const f = await avatarsFixture(
      "git@github.com:octo/private.git",
      { github },
      fakeAvatarImages({}).avatarImages,
    );
    const grace = await f.push("grace");

    await Promise.all([f.read(), f.read("grace@example.test")]);

    expect(requests).toEqual(
      expect.arrayContaining([
        { owner: "octo", name: "private", oid: f.commit },
        { owner: "octo", name: "private", oid: grace },
      ]),
    );
    expect(requests).toHaveLength(2);
  });

  it("walks the pushed history once and then only the commits pushed since", async () => {
    const { github, requests } = fakeGitHub({});
    const f = await avatarsFixture(
      "git@github.com:octo/private.git",
      { github },
      fakeAvatarImages({}).avatarImages,
    );
    const ada = await f.push("ada");

    await f.read("nobody@example.test");
    await f.read("someone@example.test");
    await f.read("ada@example.test");
    const grace = await f.push("grace");
    await f.read("grace@example.test");
    await f.read();

    expect(f.walks).toEqual([
      `${ada} ada@example.test\n${f.commit} ${author}\n`,
      `${grace} grace@example.test\n`,
    ]);
    expect(requests.map(({ oid }) => oid)).toEqual([ada, grace, f.commit]);
  });

  it("does not reach unpushed commits through local replacements", async () => {
    const { github, requests } = fakeGitHub({});
    const f = await avatarsFixture(
      "git@github.com:octo/private.git",
      { github },
      fakeAvatarImages({}).avatarImages,
    );
    const pushed = f.commit;
    await f.push("secret");
    await git(
      f.repositoryPath,
      "update-ref",
      "refs/remotes/origin/main",
      pushed,
    );
    await git(f.repositoryPath, "checkout", "--orphan", "other");
    const root = await f.push("other");
    await git(f.repositoryPath, "replace", "--graft", root, "main");

    await f.read("secret@example.test");

    expect(requests).toEqual([]);
  });

  it("downloads an Azure DevOps avatar with the signed-in account", async () => {
    const url = "https://dev.azure.com/org/_apis/GraphProfile/MemberAvatars/a";
    const { azureDevOps } = fakeAzureDevOps(
      {},
      { commitAuthor: { email: author, imageUrl: url } },
    );
    const { avatarImages, downloads } = fakeAvatarImages({ [url]: image });
    const f = await avatarsFixture(
      "https://dev.azure.com/org/project/_git/private",
      { azureDevOps },
      avatarImages,
    );

    await expect(f.read()).resolves.toBe(image);
    expect(downloads).toEqual([{ url, authorization: "Bearer token" }]);
  });

  it("falls back to Gravatar and remembers an author the host has no avatar for", async () => {
    const { avatarImages, downloads } = fakeAvatarImages({});
    const f = await avatarsFixture(
      "git@github.com:octo/private.git",
      { github: fakeGitHub({}).github },
      avatarImages,
    );

    await expect(f.read()).resolves.toBeNull();
    await expect(f.read()).resolves.toBeNull();
    expect(downloads).toEqual([{ url: gravatar }]);
  });

  it("does not ask the host about unpushed commits or remember the Gravatar answer", async () => {
    const { github, requests } = fakeGitHub({});
    const { avatarImages, downloads } = fakeAvatarImages({ [gravatar]: image });
    const f = await avatarsFixture(
      "git@github.com:octo/private.git",
      { github },
      avatarImages,
      { pushed: false },
    );

    await expect(f.read()).resolves.toBe(image);
    await expect(f.read()).resolves.toBe(image);
    expect(requests).toEqual([]);
    expect(downloads).toEqual([{ url: gravatar }, { url: gravatar }]);
  });

  it("uses Gravatar without remembering it while Bitbucket has no token", async () => {
    const { bitbucket, requests } = fakeBitbucket();
    const { avatarImages, downloads } = fakeAvatarImages({ [gravatar]: image });
    const f = await avatarsFixture(
      "git@bitbucket.org:team/private.git",
      { bitbucket },
      avatarImages,
    );

    await expect(f.read()).resolves.toBe(image);
    await expect(f.read()).resolves.toBe(image);
    expect(requests).toEqual([]);
    expect(downloads).toEqual([{ url: gravatar }, { url: gravatar }]);
  });

  it("asks the host again after it could not answer", async () => {
    const { github, requests } = fakeGitHub(null);
    const f = await avatarsFixture(
      "git@github.com:octo/private.git",
      { github },
      fakeAvatarImages({}).avatarImages,
    );

    await expect(f.read()).rejects.toEqual({
      _tag: "AuthorAvatarUnavailable",
    });
    await expect(f.read()).rejects.toEqual({
      _tag: "AuthorAvatarUnavailable",
    });
    expect(requests).toHaveLength(2);
  });
});

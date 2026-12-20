import { describe, expect, it } from "vite-plus/test";
import { fakeBitbucket } from "#tests-support/git-hosts/bitbucket.ts";
import { pullRequestsFixture } from "#tests-support/git-hosts/pull-requests-fixture.ts";

describe("Bitbucket pull requests", () => {
  it("finds pull requests and build checks on the Bitbucket repository with the saved token", async () => {
    const { bitbucket, requests } = fakeBitbucket({
      "remote-topic": [
        { id: 7, state: "MERGED" },
        { id: 9, draft: true, checks: ["SUCCESSFUL", "INPROGRESS"] },
        { id: 8, fork: true },
      ],
      main: [{ id: 3, checks: ["FAILED"] }],
    });
    const f = await pullRequestsFixture(
      {
        origin: "git@bitbucket.org:Acme/rebase.git",
        other: "https://octo@bitbucket.org/acme/other.git",
      },
      { bitbucket },
    );
    await f.track("topic", "origin", "remote-topic");
    await f.track("main", "origin", "main");
    await f.track("elsewhere", "other", "elsewhere");
    await f.sourceControl.saveBitbucketToken({
      _tag: "AccessToken",
      token: "access-token",
    });

    const url = (id: number) =>
      `https://bitbucket.org/Acme/rebase/pull-requests/${id}`;
    await expect(f.list()).resolves.toEqual([
      {
        branch: "main",
        pullRequests: [
          {
            kind: "PullRequest",
            number: 3,
            url: url(3),
            title: "Pull request 3",
            state: "Open",
            checks: "Failing",
          },
        ],
      },
      {
        branch: "topic",
        pullRequests: [
          {
            kind: "PullRequest",
            number: 9,
            url: url(9),
            title: "Pull request 9",
            state: "Draft",
            checks: "Pending",
          },
          {
            kind: "PullRequest",
            number: 7,
            url: url(7),
            title: "Pull request 7",
            state: "Merged",
          },
        ],
      },
    ]);
    expect(new Set(requests.map(({ authorization }) => authorization))).toEqual(
      new Set(["Bearer access-token"]),
    );
    expect(requests.filter(({ url }) => url.includes("acme/other"))).toEqual(
      [],
    );
  });

  it("asks for several branches at once and asks each branch alone when a busy branch fills the page", async () => {
    const { bitbucket, requests } = fakeBitbucket({
      "remote-topic": Array.from({ length: 20 }, (_, index) => ({
        id: 100 + index,
        state: "MERGED" as const,
      })),
      quiet: [{ id: 3, state: "MERGED" }],
    });
    const f = await pullRequestsFixture(
      { origin: "git@bitbucket.org:Acme/rebase.git" },
      { bitbucket },
    );
    await f.track("topic", "origin", "remote-topic");
    await f.track("mirrored", "origin", "quiet");
    await f.sourceControl.saveBitbucketToken({
      _tag: "AccessToken",
      token: "access-token",
    });

    const listed = await f.list();

    expect(
      listed.map(({ branch, pullRequests }) => [branch, pullRequests.length]),
    ).toEqual([
      ["mirrored", 1],
      ["topic", 10],
    ]);
    expect(
      requests
        .map(({ url }) => new URL(url))
        .filter(({ pathname }) => pathname.endsWith("/pullrequests"))
        .map(({ searchParams }) => [
          searchParams.get("pagelen"),
          searchParams.get("fields")?.includes("values.source.branch.name"),
        ]),
    ).toEqual([
      ["20", true],
      ["10", true],
      ["10", true],
    ]);
  });

  it("asks Bitbucket nothing until a token is saved", async () => {
    const { bitbucket, requests } = fakeBitbucket({ main: [{ id: 1 }] });
    const f = await pullRequestsFixture(
      { origin: "https://bitbucket.org/acme/rebase.git" },
      { bitbucket },
    );
    await f.track("main", "origin", "main");

    await expect(f.listed()).resolves.toEqual({
      kind: "PullRequest",
      branches: [],
    });
    await expect(f.find(1)).resolves.toEqual({
      kind: "PullRequest",
      pullRequest: null,
    });
    expect(requests).toEqual([]);
  });

  it("finds a pull request by number", async () => {
    const { bitbucket } = fakeBitbucket({
      elsewhere: [{ id: 12, checks: ["SUCCESSFUL"] }],
    });
    const f = await pullRequestsFixture(
      { origin: "git@ssh.bitbucket.org:acme/rebase.git" },
      { bitbucket },
    );
    await f.sourceControl.saveBitbucketToken({
      _tag: "AccessToken",
      token: "access-token",
    });

    await expect(f.find(12)).resolves.toEqual({
      kind: "PullRequest",
      pullRequest: {
        kind: "PullRequest",
        number: 12,
        url: "https://bitbucket.org/acme/rebase/pull-requests/12",
        title: "Pull request 12",
        state: "Open",
        checks: "Passing",
      },
    });
    await expect(f.find(13)).resolves.toEqual({
      kind: "PullRequest",
      pullRequest: null,
    });
  });
});

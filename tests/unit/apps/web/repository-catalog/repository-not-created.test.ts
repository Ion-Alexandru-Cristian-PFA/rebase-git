import { describe, expect, it } from "vite-plus/test";
import type { RepositoryNotCreated } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { notCreatedMessage } from "#web/features/repository-catalog/repository-not-created.ts";

describe("clone failures", () => {
  it.each([
    [
      "fatal: unable to access 'https://nope.example/a.git/': Could not resolve host: nope.example",
      "Couldn't find nope.example.",
    ],
    [
      "ssh: Could not resolve hostname nope.example: Name or service not known\nfatal: Could not read from remote repository.",
      "Couldn't find nope.example.",
    ],
    [
      "fatal: unable to access 'https://git.example/a.git/': Failed to connect to git.example port 443 after 3 ms: Could not connect to server",
      "Couldn't reach git.example.",
    ],
    [
      "git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.",
      "The server refused your SSH key.",
    ],
    [
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
      "The server needs you to sign in.",
    ],
    [
      "remote: Repository not found.\nfatal: repository 'https://github.com/octo/gone.git/' not found",
      "No repository at this address, or you can't access it.",
    ],
  ])("says plainly what %j means above Git's own words", (detail, summary) => {
    const message = failed(`Cloning into '/tmp/a'...\n${detail}`);

    expect(message?.split("\n")[0]).toBe(summary);
    expect(message).not.toContain("Cloning into");
  });

  it("keeps Git's own words for a failure it does not know", () => {
    expect(failed("fatal: early EOF")).toContain("arly EOF");
  });
});

function failed(detail: string) {
  const failure: RepositoryNotCreated = {
    _tag: "RepositoryNotCreated",
    reason: "GitFailed",
    detail,
  };
  return notCreatedMessage({ _tag: "Rejected", failure });
}

import type { IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vite-plus/test";
import { editorLink } from "#contracts/desktop-host/editors.contract.ts";
import { setupLinks } from "#contracts/source-control/source-control.contract.ts";
import {
  createTrustedIpcHandler,
  isExternalLink,
} from "#desktop/platform/renderer-trust.ts";

const { fromWebContents } = vi.hoisted(() => ({ fromWebContents: vi.fn() }));

vi.mock("electron", () => ({ BrowserWindow: { fromWebContents } }));

const rendererUrl = "file:///app/web/index.html";

describe("trusted IPC handler", () => {
  const trusted = createTrustedIpcHandler({
    type: "file",
    path: "/app/web/index.html",
  });
  const handler = trusted((_event, value: string) => `handled ${value}`);

  it("runs the handler for the main frame of a live window at the renderer location", () => {
    fromWebContents.mockReturnValue({ isDestroyed: () => false });

    expect(handler(invokeEvent(rendererUrl), "x")).toBe("handled x");
  });

  it("rejects a frame that is not the sender's main frame", () => {
    fromWebContents.mockReturnValue({ isDestroyed: () => false });

    expect(() =>
      handler(invokeEvent(rendererUrl, { url: rendererUrl }), "x"),
    ).toThrow("main Rebase window");
  });

  it("rejects a main frame that left the renderer location", () => {
    fromWebContents.mockReturnValue({ isDestroyed: () => false });

    expect(() => handler(invokeEvent("https://evil.example/"), "x")).toThrow(
      "main Rebase window",
    );
  });
});

describe("external links", () => {
  it("opens only https GitHub, Azure DevOps, Bitbucket, GitLab and Forgejo pull request links in the system browser", () => {
    expect(isExternalLink("https://github.com/octo/rebase/pull/7")).toBe(true);
    expect(isExternalLink("http://github.com/octo/rebase/pull/7")).toBe(false);
    expect(isExternalLink("https://github.com.evil.example/")).toBe(false);
    expect(
      isExternalLink(
        "https://dev.azure.com/acme/rebase/_git/rebase/pullrequest/7",
      ),
    ).toBe(true);
    expect(
      isExternalLink("https://bitbucket.org/acme/rebase/pull-requests/7"),
    ).toBe(true);
    expect(
      isExternalLink(
        "https://git.example.com/group/sub/rebase/-/merge_requests/7",
      ),
    ).toBe(true);
    expect(isExternalLink("https://codeberg.org/forge/rebase/pulls/7")).toBe(
      true,
    );
    expect(isExternalLink("https://git.example.com/group/rebase")).toBe(false);
    expect(isExternalLink("file:///etc/passwd")).toBe(false);
  });

  it("opens a file in a known editor and nothing else the editor can do", () => {
    expect(isExternalLink(editorLink("vscode", "/work/a b/c#1?.ts"))).toBe(
      true,
    );
    expect(isExternalLink("vscode://ms-python.python/run")).toBe(false);
    expect(isExternalLink("ssh://file/work/a.ts")).toBe(false);
  });

  it("opens every setup link of the settings as the browser writes it", () => {
    for (const link of Object.values(setupLinks)) {
      expect(new URL(link).href).toBe(link);
      expect(isExternalLink(link)).toBe(true);
    }
  });
});

function invokeEvent(url: string, senderFrame?: { readonly url: string }) {
  const mainFrame = { url };
  return {
    sender: { mainFrame },
    senderFrame: senderFrame ?? mainFrame,
  } as unknown as IpcMainInvokeEvent;
}

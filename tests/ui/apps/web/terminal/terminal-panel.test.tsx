import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import {
  type Terminal,
  TerminalsApi,
} from "#contracts/terminal/terminal.contract.ts";
import {
  type FakeRoute,
  fakeRequests,
  respond,
  unanswered,
} from "#tests-support/fake-requests.ts";
import {
  mainPath,
  repositoryScope,
  topicPath,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import { fakeTerminalServer } from "#tests-support/terminals.ts";
import {
  TerminalSplit,
  TerminalToggle,
} from "#web/features/terminal/terminal-panel.tsx";
import { useTerminals } from "#web/features/terminal/use-terminals.ts";
import {
  type RepositoryScope,
  RepositoryScopeProvider,
} from "#web/platform/query/repository-scope.tsx";

const environmentId = "00000000-0000-4000-8000-000000000100";
const scope = repositoryScope();
const restored = { id: "00000000-0000-4000-8000-000000000042", number: 1 };

afterEach(() => {
  vi.restoreAllMocks();
});

function Workspace({ scope }: { readonly scope: RepositoryScope }) {
  const terminals = useTerminals(environmentId, scope);
  return (
    <div className="flex h-[600px] w-[900px] flex-col">
      <TerminalSplit terminals={terminals}>
        <button type="button">Graph</button>
      </TerminalSplit>
      <TerminalToggle terminals={terminals} />
      <output aria-label="Shells">{terminals.terminals.length}</output>
    </div>
  );
}

async function renderTerminals(
  restored: readonly Terminal[] = [],
  ...routes: readonly FakeRoute[]
) {
  localStorage.clear();
  const server = fakeTerminalServer();
  server.terminals.push(...restored);
  const changes = testChanges();
  const tree = (scope: RepositoryScope) => (
    <RepositoryScopeProvider scope={scope}>
      <Workspace scope={scope} />
    </RepositoryScopeProvider>
  );
  const screen = await render(tree(scope), {
    queryClient: changes.queryClient,
    environment: {
      environmentId,
      requests: fakeRequests(...routes, ...server.routes),
      subscribe: server.subscribe,
    },
  });
  return {
    screen,
    server,
    changes,
    switchWorktree: (worktreePath: string) =>
      screen.rerender(tree({ ...scope, worktreePath })),
  };
}

describe("terminal panel", () => {
  it("opens a shell from the terminal button and sends keystrokes in order, one write at a time", async () => {
    const { screen, server } = await renderTerminals();

    await screen.getByRole("button", { name: "Show terminal" }).click();
    await expect
      .element(screen.getByRole("textbox", { name: "Terminal input" }))
      .toHaveFocus();
    const id = server.terminals[0]?.id ?? "";
    await expect.poll(() => server.attached(id)).toBe(true);
    server.emit(id, "repo \ue0a0 main \u{f02a2} ");
    await expect.element(screen.getByText(/repo .* main/)).toBeInTheDocument();

    const release = server.holdWrites();
    await userEvent.keyboard("ls");
    await expect.poll(() => server.writes.length).toBe(1);
    await userEvent.keyboard(" -la{Enter}");
    release();

    await expect
      .poll(() => server.writes.map(({ data }) => data))
      .toEqual(["l", "s -la\r"]);
    await expect
      .poll(() =>
        [...document.fonts].some(
          (face) =>
            face.family.replaceAll('"', "") === "Symbols Nerd Font Mono" &&
            face.status === "loaded",
        ),
      )
      .toBe(true);
  });

  it("answers the shell's queries but not the ones replayed to a new view", async () => {
    const { screen, server } = await renderTerminals([restored]);
    await screen.getByRole("button", { name: "Show terminal" }).click();
    await expect.poll(() => server.attached(restored.id)).toBe(true);

    server.emit(restored.id, "\u001b[6n", true);
    server.emit(restored.id, "ready\u001b[6n");

    await expect
      .poll(() => server.writes)
      .toEqual([{ id: restored.id, data: "\u001b[1;6R" }]);
  });

  it("opens one shell however often it is asked while the server is busy", async () => {
    const { screen, server } = await renderTerminals();
    const release = server.holdOpens();
    const show = screen.getByRole("button", { name: "Show terminal" });
    await expect
      .element(screen.getByLabelText("Shells"))
      .toHaveTextContent("0");

    await userEvent.keyboard("{Control>}``{/Control}");
    await expect.element(show).toBeDisabled();
    release();

    await expect
      .element(screen.getByRole("textbox", { name: "Terminal input" }))
      .toHaveFocus();
    expect(server.terminals).toHaveLength(1);
  });

  it("shows the running shell when the first read of the terminals failed", async () => {
    let failing = true;
    const { screen, server } = await renderTerminals(
      [restored],
      respond(TerminalsApi.list, () => {
        if (failing) throw unanswered;
        return { terminals: [restored] };
      }),
    );
    const show = screen.getByRole("button", { name: "Show terminal" });
    await show.click();
    await expect
      .element(screen.getByText("Couldn't open a terminal"))
      .toBeVisible();

    failing = false;
    await show.click();
    await expect
      .element(screen.getByRole("textbox", { name: "Terminal input" }))
      .toHaveFocus();
    expect(server.terminals).toEqual([restored]);
  });

  it("leaves the focus alone when a worktree with an open terminal is shown again", async () => {
    const { screen, server, switchWorktree } = await renderTerminals([
      restored,
    ]);
    const graph = screen.getByRole("button", { name: "Graph" });
    await screen.getByRole("button", { name: "Show terminal" }).click();
    await expect
      .element(screen.getByRole("textbox", { name: "Terminal input" }))
      .toHaveFocus();
    await expect.poll(() => server.sizes.length).toBeGreaterThan(0);
    await switchWorktree(topicPath);
    await graph.click();

    const sized = server.sizes.length;
    await switchWorktree(mainPath);
    await expect.poll(() => server.sizes.length).toBeGreaterThan(sized);
    await expect.element(graph).toHaveFocus();
  });

  it("copies the selection with Ctrl+Shift+C", async () => {
    const copied = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue();
    const { screen, server } = await renderTerminals([restored]);
    await screen.getByRole("button", { name: "Show terminal" }).click();
    await expect.poll(() => server.attached(restored.id)).toBe(true);
    server.emit(restored.id, "deployment");
    await screen.getByText("deployment").dblClick({ force: true });
    await userEvent.keyboard("{Control>}{Shift>}C{/Shift}{/Control}");

    await expect.poll(() => copied.mock.calls).toEqual([["deployment"]]);
    expect(server.writes).toEqual([]);
  });

  it("says when a terminal could not be closed", async () => {
    const { screen } = await renderTerminals(
      [restored],
      respond(TerminalsApi.close, () => {
        throw unanswered;
      }),
    );
    await screen.getByRole("button", { name: "Show terminal" }).click();
    await screen.getByRole("button", { name: "Close Terminal 1" }).click();
    await expect
      .element(screen.getByText("Couldn't close the terminal"))
      .toBeVisible();
  });

  it("asks before closing a terminal that runs a command", async () => {
    const { screen, server } = await renderTerminals([restored]);
    server.running.set(restored.id, "sleep");
    await screen.getByRole("button", { name: "Show terminal" }).click();
    const close = screen.getByRole("button", { name: "Close Terminal 1" });
    const question = screen.getByRole("alertdialog", {
      name: "sleep is still running. Close anyway?",
    });

    await close.click();
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect.element(question).not.toBeInTheDocument();
    expect(server.terminals).toEqual([restored]);

    await close.click();
    await question.getByRole("button", { name: "Close terminal" }).click();
    await expect
      .element(screen.getByLabelText("Shells"))
      .toHaveTextContent("0");
    await expect.element(question).not.toBeInTheDocument();
  });

  it("names terminals after their folders, with the parent when two match", async () => {
    const { screen } = await renderTerminals([
      { ...restored, folder: "/repo/cart/src" },
      {
        id: "00000000-0000-4000-8000-000000000043",
        number: 2,
        folder: "/repo/checkout/src",
      },
    ]);
    await screen.getByRole("button", { name: "Show terminal" }).click();

    await expect
      .element(screen.getByRole("tab", { name: "Terminal 1" }))
      .toHaveTextContent("1 src (cart)");
    await screen
      .getByRole("button", { name: "Collapse terminal list" })
      .click();
    await expect
      .element(screen.getByRole("tab", { name: "Terminal 2 src (checkout)" }))
      .toBeVisible();
  });

  it("leaves a restored shell unloaded until the terminal is shown", async () => {
    const { screen, server } = await renderTerminals([restored]);

    await expect
      .element(screen.getByLabelText("Shells"))
      .toHaveTextContent("1");
    expect(screen.container.querySelector(".xterm")).toBeNull();
    await screen.getByRole("button", { name: "Show terminal" }).click();

    await expect.poll(() => server.attached(restored.id)).toBe(true);
    expect(server.terminals).toEqual([restored]);
  });

  it("lists terminals from the second one on, switches, collapses to the rail and closes them", async () => {
    const { screen } = await renderTerminals();
    const list = screen.getByRole("tablist", { name: "Terminals" });

    await screen.getByRole("button", { name: "Show terminal" }).click();
    await expect
      .element(screen.getByRole("button", { name: "Close Terminal 1" }))
      .toBeVisible();
    await expect.element(list).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "New terminal" }).click();
    await expect
      .element(screen.getByRole("tab", { name: "Terminal 2" }))
      .toHaveAttribute("aria-selected", "true");

    await screen
      .getByRole("button", { name: "Collapse terminal list" })
      .click();
    await screen.getByRole("tab", { name: "Terminal 1" }).click();
    await expect
      .element(screen.getByRole("tab", { name: "Terminal 1" }))
      .toHaveTextContent("1");
    await expect
      .element(screen.getByRole("tab", { name: "Terminal 1" }))
      .toHaveAttribute("aria-selected", "true");

    await screen.getByRole("button", { name: "Expand terminal list" }).click();
    await screen.getByRole("button", { name: "Close Terminal 2" }).click();
    await expect.element(list).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("textbox", { name: "Terminal input" }))
      .toHaveFocus();
  });

  it("tabs past the hidden terminal and resumes typing in the same shell", async () => {
    const { screen, server } = await renderTerminals();
    const show = screen.getByRole("button", { name: "Show terminal" });
    const input = screen.getByRole("textbox", { name: "Terminal input" });

    await show.click();
    await expect.element(input).toHaveFocus();
    const id = server.terminals[0]?.id;
    await userEvent.keyboard("{Control>}`{/Control}");
    await expect.element(show).toHaveFocus();

    await screen.getByRole("button", { name: "Graph" }).click();
    await userEvent.tab();
    await expect.element(show).toHaveFocus();
    await userEvent.keyboard("hidden");

    await show.click();
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("x");
    await expect.poll(() => server.writes).toEqual([{ id, data: "x" }]);
  });

  it("returns focus to where it was when its key hides the terminal", async () => {
    const { screen } = await renderTerminals([restored]);
    const graph = screen.getByRole("button", { name: "Graph" });
    await graph.click();

    await userEvent.keyboard("{Control>}`{/Control}");
    await expect
      .element(screen.getByRole("textbox", { name: "Terminal input" }))
      .toHaveFocus();
    await userEvent.keyboard("{Control>}`{/Control}");

    await expect.element(graph).toHaveFocus();
  });

  it("returns focus to the toggle when the separator collapses the terminal", async () => {
    const { screen } = await renderTerminals();
    const show = screen.getByRole("button", { name: "Show terminal" });

    await show.click();
    await screen.getByRole("separator", { name: "Resize terminal" }).click();
    await userEvent.keyboard("{End}");
    await expect.element(show).toHaveFocus();
  });

  it("zooms only the terminal text with Ctrl+=, Ctrl+- and Ctrl+0", async () => {
    const { screen, server } = await renderTerminals();
    await screen.getByRole("button", { name: "Show terminal" }).click();
    await expect.poll(() => server.sizes.length).toBeGreaterThan(0);
    const columns = () => server.sizes.at(-1)?.cols ?? 0;
    const initial = columns();

    await userEvent.keyboard("{Control>}={/Control}");
    await expect.poll(columns).toBeLessThan(initial);
    const zoomedIn = columns();
    await userEvent.keyboard("{Control>}-{/Control}");
    await expect.poll(columns).toBe(initial);
    await userEvent.keyboard("{Control>}={/Control}");
    await expect.poll(columns).toBe(zoomedIn);
    await userEvent.keyboard("{Control>}0{/Control}");
    await expect.poll(columns).toBe(initial);

    expect(server.writes).toEqual([]);
  });

  it("does not offer a new shell while the server is offline", async () => {
    localStorage.clear();
    const server = fakeTerminalServer();
    const screen = await render(
      <RepositoryScopeProvider scope={scope}>
        <Workspace scope={scope} />
      </RepositoryScopeProvider>,
      {
        environment: {
          environmentId,
          connected: false,
          requests: fakeRequests(...server.routes),
          subscribe: server.subscribe,
        },
      },
    );

    await expect
      .element(screen.getByRole("button", { name: "Show terminal" }))
      .toBeDisabled();
    await userEvent.keyboard("{Control>}`{/Control}");
    await expect
      .element(screen.getByText("Couldn't open a terminal"))
      .not.toBeInTheDocument();
  });

  it("hides the panel when the last shell exits", async () => {
    const { screen, server, changes } = await renderTerminals();

    await screen.getByRole("button", { name: "Show terminal" }).click();
    await expect
      .element(screen.getByRole("textbox", { name: "Terminal input" }))
      .toHaveFocus();
    server.exit(server.terminals[0]?.id ?? "");
    changes.publish([scope.repositoryId], "Terminals");

    await expect
      .element(screen.getByRole("button", { name: "Show terminal" }))
      .toHaveAttribute("aria-expanded", "false");
  });
});

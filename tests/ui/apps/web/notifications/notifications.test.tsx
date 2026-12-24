import { type ReactNode, useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import {
  type RepositoryRejected,
  repositoryRejected,
} from "#contracts/git/git-failures.contract.ts";
import { rejected } from "#tests-support/fake-requests.ts";
import { repositoryRefs, repositoryScope } from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import type { OpenNotified } from "#web/features/notifications/notification-stack.tsx";
import {
  NotificationsProvider,
  useErrorToast,
  useOffersThatStillApply,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import {
  ConfirmNotice,
  PersistentNotification,
} from "#web/features/notifications/persistent-notification.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("notifications", () => {
  it("shows a fixed title over a scrolling body and closes from its button", async () => {
    const branch = `feature/${"a".repeat(4_000)}`;
    await render(<Failure body={branch} />);

    await page.getByRole("button", { name: "Fail" }).click();
    const body = page.getByText(branch);
    await expect
      .element(page.getByText("Couldn't push", { exact: true }))
      .toBeVisible();
    const element = body.element();
    expect(element.scrollHeight).toBeGreaterThan(element.clientHeight);
    expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth);

    await page.getByRole("button", { name: "Dismiss notification" }).click();
    await expect.element(body).not.toBeInTheDocument();
  });

  it("fades a plain success and keeps a failure until the same action succeeds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await render(
      <>
        <Failure body="origin/main rejected the push." />
        <Undoable undo={vi.fn<() => void>()} />
      </>,
    );
    await page.getByRole("button", { name: "Fail" }).click();
    await page.getByRole("button", { name: "Delete" }).click();
    const failure = page.getByText("origin/main rejected the push.");
    const success = page.getByText("Deleted feature/login");
    await expect.element(failure).toBeVisible();
    await expect.element(success).toBeVisible();

    vi.advanceTimersByTime(8_000);
    await expect.element(success).not.toBeInTheDocument();
    await expect.element(failure).toBeVisible();

    await page.getByRole("button", { name: "Succeed" }).click();
    await expect.element(failure).not.toBeInTheDocument();
  });

  it("keeps the Undo of lost work until it no longer applies", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await render(
      <RepositoryScopeProvider scope={repositoryScope()}>
        <Deletion />
      </RepositoryScopeProvider>,
    );
    await page.getByRole("button", { name: "Delete" }).click();
    const undo = page.getByRole("button", { name: "Undo" });
    await expect.element(undo).toBeVisible();

    vi.advanceTimersByTime(60_000);
    await expect.element(undo).toBeVisible();
    await page.getByRole("button", { name: "Take the name" }).click();
    await expect.element(undo).not.toBeInTheDocument();
  });

  it("shows three notices with failures first and brings up the next one", async () => {
    await render(
      <>
        <Undoable undo={vi.fn<() => void>()} />
        <Steps />
        <PersistentNotification>
          <p>Rebase in progress</p>
        </PersistentNotification>
      </>,
    );
    const next = page.getByRole("button", { name: "Next step" });
    for (let step = 0; step < 3; step += 1) await next.click();
    await page.getByRole("button", { name: "Delete" }).click();
    const success = page.getByText("Deleted feature/login");

    await expect.element(page.getByText("Step 1")).toBeVisible();
    await expect.element(page.getByText("Step 3")).toBeVisible();
    await expect.element(success).not.toBeVisible();
    await page
      .getByRole("button", { name: "Dismiss notification" })
      .first()
      .click();
    await expect.element(success).toBeVisible();
    await expect.element(page.getByText("Rebase in progress")).toBeVisible();
  });

  it("turns a progress notification into its result in place", async () => {
    await render(<Push />);

    await page.getByRole("button", { name: "Start" }).click();
    await expect
      .element(page.getByText("Pushing to origin/main"))
      .toBeVisible();
    await page.getByRole("button", { name: "Finish" }).click();

    await expect.element(page.getByText("Pushed to origin/main")).toBeVisible();
    await expect
      .element(page.getByText("Pushing to origin/main"))
      .not.toBeInTheDocument();
    expect(
      page.getByRole("button", { name: "Dismiss notification" }).elements(),
    ).toHaveLength(1);
  });

  it("shows a confirmed action working in its button", async () => {
    await render(<Confirmed />);
    const confirmation = page.getByRole("alertdialog", {
      name: "Delete feature/login?",
    });
    await expect
      .element(confirmation.getByRole("button", { name: "Cancel" }))
      .toHaveFocus();

    await confirmation.getByRole("button", { name: "Delete" }).click();
    const working = confirmation.getByRole("button", { name: "Deleting" });
    await expect.element(working).toHaveFocus();
    await expect.element(working).toHaveAttribute("aria-disabled", "true");
    await expect
      .element(confirmation.getByRole("button", { name: "Cancel" }))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(confirmation).toBeVisible();

    await page.getByRole("button", { name: "Finish" }).click();
    await expect.element(confirmation).not.toBeInTheDocument();
  });

  it("fills the progress ring before the title moves on", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    await render(<Pull />);
    await page.getByRole("button", { name: "Start" }).click();
    await page.getByRole("button", { name: "Advance" }).click();
    await expect
      .element(page.getByRole("progressbar", { name: "Fetching" }))
      .toHaveAttribute("aria-valuenow", "40");
    const ringWhenPulled = Promise.withResolvers<number>();
    const observer = new MutationObserver(() => {
      if (document.querySelector("h2")?.textContent !== "Pulled") return;
      const arc = document.querySelector("svg g circle:nth-of-type(2)");
      if (arc !== null)
        ringWhenPulled.resolve(
          parseFloat(getComputedStyle(arc).strokeDashoffset),
        );
    });
    observer.observe(document.body, {
      childList: true,
      characterData: true,
      subtree: true,
    });

    await page.getByRole("button", { name: "Finish" }).click();

    await expect
      .element(page.getByText("Pulled", { exact: true }))
      .toBeVisible();
    observer.disconnect();
    expect(await ringWhenPulled.promise).toBe(0);
  });

  it("brings a repeated action to the front of the stack", async () => {
    await render(<Steps />);
    const next = page.getByRole("button", { name: "Next step" });
    const stack = page.getByRole("region", { name: "Notifications" });

    for (let step = 0; step < 5; step += 1) await next.click();

    await expect.element(page.getByText("Step 5")).toBeInTheDocument();
    await expect.element(page.getByText("Step 1")).not.toBeInTheDocument();
    expect(stack.element().textContent).toMatch(/^Couldn't pushStep 5/);
  });

  it("puts the action at the bottom right, reachable by keyboard, and closes the toast when used", async () => {
    const undo = vi.fn<() => void>();
    await render(<Undoable undo={undo} />);

    await page.getByRole("button", { name: "Delete" }).click();
    const title = page.getByText("Deleted feature/login", { exact: true });
    const action = page.getByRole("button", { name: "Undo" });
    await expect.element(action).toBeVisible();
    const text = title.element().getBoundingClientRect();
    const button = action.element().getBoundingClientRect();
    const dismiss = page
      .getByRole("button", { name: "Dismiss notification" })
      .element()
      .getBoundingClientRect();
    expect(button.top).toBeGreaterThanOrEqual(text.bottom);
    expect(button.right).toBe(dismiss.right);

    await userEvent.keyboard("{F6}");
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    await expect.element(action).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    expect(undo).toHaveBeenCalledOnce();
    await expect.element(title).not.toBeInTheDocument();
  });

  it("centers the icon, title and dismiss button of a title-only toast", async () => {
    await render(<Push />);

    await page.getByRole("button", { name: "Finish" }).click();

    const title = page.getByText("Pushed to origin/main", { exact: true });
    await expect.element(title).toBeVisible();
    const dismiss = page.getByRole("button", { name: "Dismiss notification" });
    const card = page.getByRole("dialog", { name: "Pushed to origin/main" });
    const icon = card.element().querySelector("svg");
    const middle = (element: Element | null | undefined) => {
      const box = element?.getBoundingClientRect();
      return box === undefined ? Number.NaN : box.top + box.height / 2;
    };
    expect(
      [title.element(), dismiss.element(), icon, card.element()].map(middle),
    ).toEqual(Array(4).fill(middle(title.element())));
  });

  it("names the repository a notification came from and opens it", async () => {
    const openRepository = vi.fn<OpenNotified>();
    await render(
      <>
        <RepositoryScopeProvider
          scope={repositoryScope({ repositoryId: "api" })}
        >
          <Failure />
        </RepositoryScopeProvider>
        <RepositoryScopeProvider
          scope={repositoryScope({ repositoryId: "closed" })}
        >
          <Diverged />
        </RepositoryScopeProvider>
      </>,
      {
        notifications: {
          currentRepositoryId: "web",
          openRepository,
          repositories: [
            { id: "api", name: "api-server" },
            { id: "web", name: "web-app" },
          ],
        },
      },
    );

    await page.getByRole("button", { name: "Fail" }).click();
    await expect.element(page.getByText("api-server")).toBeVisible();
    expect(
      page
        .getByRole("region", { name: "Notifications" })
        .getByRole("button")
        .elements()
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Dismiss notification", "Open api-server"]);
    await page.getByRole("button", { name: "Open api-server" }).click();

    expect(openRepository).toHaveBeenCalledWith("api", undefined);

    await page.getByRole("button", { name: "Diverge" }).click();
    await expect.element(page.getByText("main has diverged")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Rebase" }))
      .not.toBeInTheDocument();
  });

  it("answers a question only in the worktree it is about and opens that worktree", async () => {
    const openRepository = vi.fn<OpenNotified>();
    const notified = (currentWorktreePath: string) =>
      render(
        <RepositoryScopeProvider
          scope={repositoryScope({
            repositoryId: "api",
            worktreePath: "/code/api-login",
          })}
        >
          <Diverged />
        </RepositoryScopeProvider>,
        {
          notifications: {
            currentRepositoryId: "api",
            currentWorktreePath,
            openRepository,
            repositories: [{ id: "api", name: "api-server" }],
          },
        },
      );
    const answer = page.getByRole("button", { name: "Rebase" });
    const elsewhere = await notified("/code/api");
    await page.getByRole("button", { name: "Diverge" }).click();
    await page.getByRole("button", { name: "Open api-login" }).click();
    expect(openRepository).toHaveBeenCalledWith("api", "/code/api-login");
    await expect.element(answer).not.toBeInTheDocument();
    await elsewhere.unmount();

    await notified("/code/api-login");
    await page.getByRole("button", { name: "Diverge" }).click();
    await expect.element(answer).toBeVisible();
  });

  it("drops the offers of a project when it closes and keeps those of the others", async () => {
    const undo = vi.fn();
    let close = () => {};
    const Projects = ({ children }: { readonly children: ReactNode }) => {
      const [open, setOpen] = useState(["api", "web"]);
      close = () => setOpen(["web"]);
      return (
        <NotificationsProvider
          currentRepositoryId="web"
          currentWorktreePath={undefined}
          openGitSettings={() => {}}
          openRepository={() => {}}
          repositories={open.map((id) => ({ id, name: `${id}-project` }))}
        >
          {children}
        </NotificationsProvider>
      );
    };
    await render(
      <Projects>
        {["api", "web"].map((repositoryId) => (
          <RepositoryScopeProvider
            key={repositoryId}
            scope={repositoryScope({ repositoryId })}
          >
            <Undoable undo={undo} />
          </RepositoryScopeProvider>
        ))}
      </Projects>,
    );
    const offers = page.getByRole("button", { name: "Undo" });
    for (const button of page.getByRole("button", { name: "Delete" }).all())
      await button.click();
    await expect.poll(() => offers.all().length).toBe(2);

    close();

    await expect.poll(() => offers.all().length).toBe(1);
    await expect.element(page.getByText("api-project")).not.toBeInTheDocument();
    await page.getByRole("button", { name: "Delete" }).first().click();
    await expect.poll(() => offers.all().length).toBe(1);
  });

  it.each([
    ["IdentityMissing", undefined],
    ["IdentityBlank", "api"],
  ] as const)("opens the settings that fix %s", async (reason, settingsOf) => {
    const openGitSettings = vi.fn();
    await render(
      <RepositoryScopeProvider scope={repositoryScope({ repositoryId: "api" })}>
        <FailedCommit reason={reason} />
      </RepositoryScopeProvider>,
      { notifications: { openGitSettings } },
    );

    await page.getByRole("button", { name: "Commit" }).click();
    await page.getByRole("button", { name: "Open settings" }).click();

    expect(openGitSettings).toHaveBeenCalledExactlyOnceWith(settingsOf);
  });

  it("sends a system notification with the first line of a result that arrives in the background", async () => {
    const shown =
      vi.fn<(title: string, options: NotificationOptions) => void>();
    vi.stubGlobal(
      "Notification",
      class {
        static readonly permission = "granted";
        onclick: (() => void) | null = null;
        constructor(title: string, options: NotificationOptions) {
          shown(title, options);
        }
        close() {}
      },
    );
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    await render(
      <RepositoryScopeProvider scope={repositoryScope({ repositoryId: "api" })}>
        <Failure
          body={"origin/main rejected the push.\n\nremote: protected branch"}
        />
      </RepositoryScopeProvider>,
      {
        notifications: {
          currentRepositoryId: "web",
          repositories: [{ id: "api", name: "api-server" }],
        },
      },
    );

    await page.getByRole("button", { name: "Fail" }).click();

    await expect
      .poll(() => shown.mock.calls)
      .toEqual([
        [
          "Couldn't push",
          {
            body: "api-server\norigin/main rejected the push.",
            tag: "api/push",
          },
        ],
      ]);
  });
});

function Failure({ body }: { readonly body?: string }) {
  const errorToast = useErrorToast();
  return (
    <>
      <button type="button" onClick={() => errorToast.show("push", body)}>
        Fail
      </button>
      <button
        type="button"
        onClick={() => errorToast.failure("push", { _tag: "Ok" })}
      >
        Succeed
      </button>
    </>
  );
}

function Deletion() {
  const statusToast = useStatusToast();
  const [taken, setTaken] = useState(false);
  useOffersThatStillApply({
    refs: repositoryRefs(),
    worktreePath: taken ? "/taken" : undefined,
    stashes: undefined,
  });
  return (
    <>
      <button
        type="button"
        onClick={() =>
          statusToast.undoable("deleteBranch", "Deleted feature/login", {
            run: () => undefined,
            applies: ({ worktreePath }) => worktreePath === undefined,
          })
        }
      >
        Delete
      </button>
      <button type="button" onClick={() => setTaken(true)}>
        Take the name
      </button>
    </>
  );
}

function Steps() {
  const errorToast = useErrorToast();
  const steps = useRef(0);
  const actions = ["push", "pull", "fetch", "merge"] as const;
  return (
    <button
      type="button"
      onClick={() => {
        const action = actions[steps.current] ?? "push";
        steps.current += 1;
        errorToast.show(action, `Step ${steps.current}`);
      }}
    >
      Next step
    </button>
  );
}

function Push() {
  const statusToast = useStatusToast();
  return (
    <>
      <button
        type="button"
        onClick={() => statusToast.progress("push", "Pushing to origin/main")}
      >
        Start
      </button>
      <button
        type="button"
        onClick={() => statusToast.success("push", "Pushed to origin/main")}
      >
        Finish
      </button>
    </>
  );
}

function Pull() {
  const statusToast = useStatusToast();
  return (
    <>
      <button
        type="button"
        onClick={() => statusToast.progress("pull", "Fetching", { percent: 0 })}
      >
        Start
      </button>
      <button type="button" onClick={() => statusToast.advance("pull", 40)}>
        Advance
      </button>
      <button
        type="button"
        onClick={() => statusToast.success("pull", "Pulled")}
      >
        Finish
      </button>
    </>
  );
}

function Confirmed() {
  const statusToast = useStatusToast();
  const [phase, setPhase] = useState<"asking" | "deleting" | "done">("asking");
  return (
    <>
      {phase === "done" ? null : (
        <ConfirmNotice
          action="Delete"
          busy={phase === "deleting" ? "Deleting" : undefined}
          onCancel={() => setPhase("done")}
          onConfirm={() => setPhase("deleting")}
          title="Delete feature/login?"
        />
      )}
      <button
        type="button"
        onClick={() => {
          statusToast.success("deleteBranch", "Deleted feature/login");
          setPhase("done");
        }}
      >
        Finish
      </button>
    </>
  );
}

function Diverged() {
  const statusToast = useStatusToast();
  return (
    <button
      type="button"
      onClick={() =>
        statusToast.choose(
          "pull",
          "main has diverged",
          [{ label: "Rebase", run: () => undefined }],
          () => true,
        )
      }
    >
      Diverge
    </button>
  );
}

function Undoable({ undo }: { readonly undo: () => void }) {
  const statusToast = useStatusToast();
  return (
    <button
      type="button"
      onClick={() =>
        statusToast.success("deleteBranch", "Deleted feature/login", undo)
      }
    >
      Delete
    </button>
  );
}

function FailedCommit({
  reason,
}: {
  readonly reason: RepositoryRejected["reason"];
}) {
  const errorToast = useErrorToast();
  return (
    <button
      type="button"
      onClick={() =>
        errorToast.failure(
          "commit",
          rejected(repositoryRejected(reason, "No identity.")),
        )
      }
    >
      Commit
    </button>
  );
}

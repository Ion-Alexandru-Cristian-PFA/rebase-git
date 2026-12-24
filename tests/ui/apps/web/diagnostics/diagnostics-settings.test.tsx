import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import {
  DiagnosticsApi,
  type DiagnosticsEvent,
} from "#contracts/diagnostics/diagnostics.contract.ts";
import { RepositoryCatalogApi } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import {
  fakeRequests,
  fakeSubscription,
  respond,
  unanswered,
} from "#tests-support/fake-requests.ts";
import {
  catalogEntry,
  diagnosticsError,
  diagnosticsProcess,
  diagnosticsSample,
  repositoryId,
} from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { DiagnosticsSettings } from "#web/features/diagnostics/diagnostics-settings.tsx";
import type { EnvironmentSubscriptions } from "#web/platform/query/environment-context.tsx";

const catalog = respond(RepositoryCatalogApi.list, async () => ({
  repositories: [catalogEntry({ name: "linux", color: "amber" })],
}));

function renderDiagnostics(events: readonly DiagnosticsEvent[]) {
  const stopped: unknown[] = [];
  const watched: unknown[] = [];
  const { subscribe, inputs: periods } = fakeSubscription(
    DiagnosticsApi.watch,
    events,
  );
  const rendered = render(<DiagnosticsSettings productVersion="0.0.7" />, {
    environment: {
      subscribe,
      requests: fakeRequests(
        catalog,
        respond(DiagnosticsApi.stop, async (input) => {
          stopped.push(input);
          return {};
        }),
        respond(DiagnosticsApi.watchAgain, async (input) => {
          watched.push(input);
          return {};
        }),
      ),
    },
  });
  return { rendered, periods, stopped, watched };
}

describe("diagnostics settings", () => {
  it("shows the process tree, stops a Git run and collapses a parent", async () => {
    const { stopped, periods } = renderDiagnostics([
      diagnosticsSample({
        processes: [
          diagnosticsProcess(),
          diagnosticsProcess({
            pid: 51877,
            parentPid: 4120,
            kind: "Git",
            name: "git",
            command: "git fetch --prune",
            repositoryId,
            stoppable: true,
            cpu: 41,
          }),
        ],
      }),
    ]);

    await expect.element(page.getByText("Rebase server")).toBeVisible();
    await expect.element(page.getByText("Busiest: git · 41%")).toBeVisible();
    await page.getByRole("button", { name: "Stop git fetch --prune" }).click();
    await expect.poll(() => stopped).toEqual([{ pid: 51877 }]);

    await page.getByRole("button", { name: "Collapse Rebase server" }).click();

    await expect
      .element(page.getByText("git fetch --prune"))
      .not.toBeInTheDocument();
    await page.getByRole("radio", { name: "1h" }).click();
    await expect
      .poll(() => periods)
      .toEqual([{ period: "15m" }, { period: "1h" }]);
  });

  it("shows no figures the missing process monitor would have measured", async () => {
    renderDiagnostics([
      diagnosticsSample({
        monitor: {
          _tag: "Unavailable",
          detail: "The process monitor isn't included in this build.",
        },
        processes: [],
        footprint: {
          ...diagnosticsSample().footprint,
          cpu: null,
          memory: null,
          cpuPeak: null,
          memoryPeak: null,
          processes: null,
        },
        timeline: { ...diagnosticsSample().timeline, cpu: [null, null] },
      }),
    ]);

    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("The process monitor isn't included in this build.");
    await expect
      .element(page.getByRole("region", { name: "Footprint" }))
      .toMatchTextContent(/Processor—Memory—Processes—Git runs/);
    await expect
      .element(page.getByRole("region", { name: "Timeline" }))
      .toMatchTextContent(/Processor—Git runs/);
  });

  it("says when a process could not be stopped or a watcher not restarted", async () => {
    const { subscribe } = fakeSubscription(DiagnosticsApi.watch, [
      diagnosticsSample({
        processes: [diagnosticsProcess({ command: "git gc", stoppable: true })],
        watchers: [{ repositoryId, failure: "ENOSPC" }],
      }),
    ]);
    const fail = async () => {
      throw unanswered;
    };
    await render(<DiagnosticsSettings productVersion="0.0.7" />, {
      environment: {
        subscribe,
        requests: fakeRequests(
          catalog,
          respond(DiagnosticsApi.stop, fail),
          respond(DiagnosticsApi.watchAgain, fail),
        ),
      },
    });

    await page.getByRole("button", { name: "Watch again" }).click();
    await expect
      .element(page.getByText("Couldn't watch the project again"))
      .toBeVisible();
    await page.getByRole("button", { name: /^Stop / }).click();
    await expect
      .element(page.getByText("Couldn't stop the process"))
      .toBeVisible();
  });

  it("says when the live figures stop and starts them again", async () => {
    const live = fakeSubscription(DiagnosticsApi.watch, [diagnosticsSample()]);
    const subscribe = vi
      .fn<EnvironmentSubscriptions>(live.subscribe)
      .mockRejectedValueOnce(unanswered);
    await render(<DiagnosticsSettings productVersion="0.0.7" />, {
      environment: { subscribe, requests: fakeRequests(catalog) },
    });

    const alert = page.getByRole("alert");
    await expect
      .element(alert)
      .toHaveTextContent("Rebase stopped responding. Retry");
    await alert.getByRole("button", { name: "Retry" }).click();

    await expect
      .element(page.getByRole("button", { name: "Copy report" }))
      .toBeVisible();
    await expect.element(alert).not.toBeInTheDocument();
  });

  it("lists hidden errors, restarts a stopped watcher and copies a report", async () => {
    const write = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue(undefined);
    const { watched } = renderDiagnostics([
      {
        _tag: "Errors",
        errors: [
          diagnosticsError(),
          diagnosticsError({
            kind: "Git",
            title: "git fetch exited with 128",
            where: "fatal: Could not resolve host: github.com",
            detail: "fatal: Could not resolve host: github.com",
            repositoryId,
            count: 3,
          }),
        ],
      },
      diagnosticsSample({
        watchers: [
          {
            repositoryId,
            failure: "ENOSPC: System limit for number of file watchers reached",
          },
        ],
      }),
    ]);

    await page
      .getByRole("button", {
        name: /^Show details for TypeError: Cannot read properties of undefined/,
      })
      .click();
    await expect.element(page.getByText(/at readStashEntry/)).toBeVisible();
    await page.getByRole("radio", { name: "Most frequent" }).click();
    await expect
      .poll(() =>
        page
          .getByRole("button", { name: /details for / })
          .elements()
          .map((button) => button.getAttribute("aria-label")),
      )
      .toEqual([
        "Show details for fatal: Could not resolve host: github.com, linux · git fetch exited with 128",
        expect.stringMatching(/^Hide details for TypeError: /),
      ]);
    await page.getByRole("button", { name: "Watch again" }).click();
    await expect.poll(() => watched).toEqual([{ repositoryId }]);

    await page.getByRole("button", { name: "Copy report" }).click();

    await expect
      .element(page.getByRole("button", { name: "Copied" }))
      .toBeVisible();
    expect(write.mock.calls[0]?.[0]).toContain("- Rebase 0.0.7 on Linux x64");
    expect(write.mock.calls[0]?.[0]).toContain(
      "#### Git: git fetch exited with 128 (×3)",
    );
  });
});

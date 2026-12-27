import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import type {
  DesktopUpdateSnapshot,
  DesktopUpdates,
} from "#contracts/desktop-updates/desktop-updates.contract.ts";
import { TerminalsApi } from "#contracts/terminal/terminal.contract.ts";
import {
  cliUpdate,
  fakeRequests,
  respond,
} from "#tests-support/fake-requests.ts";
import { desktopUpdates } from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { SettingsPanel } from "#web/features/settings/settings-panel.tsx";
import type { SettingsSectionId } from "#web/features/settings/settings-section-id.ts";

describe("settings panel", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows only the version in the browser and navigates settings", async () => {
    const closeSettings = vi.fn();
    await renderSettings(closeSettings);

    const settings = page.getByRole("navigation", { name: "Settings" });
    await expect
      .element(page.getByRole("heading", { level: 1, name: "General" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("heading", { level: 3, name: "Version" }))
      .toBeVisible();
    await expect.element(page.getByText("0.0.2-test")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Check for updates" }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole("combobox", { name: "Release channel" }))
      .not.toBeInTheDocument();

    await settings.getByRole("button", { name: "History storage" }).click();
    await expect
      .element(page.getByRole("heading", { level: 1, name: "History storage" }))
      .toBeVisible();
    await settings
      .getByRole("button", { name: "General", exact: true })
      .click();
    await expect
      .element(page.getByRole("heading", { level: 1, name: "General" }))
      .toBeVisible();

    await settings.getByRole("button", { name: "Back" }).click();
    expect(closeSettings).toHaveBeenCalledOnce();
  });

  it("copies the terminal command when the server runs in a terminal", async () => {
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await renderSettings(vi.fn(), undefined, "0.0.3");

    await expect.element(page.getByText("0.0.3 available")).toBeVisible();
    await page.getByRole("button", { name: "Copy rebase update" }).click();
    expect(copy).toHaveBeenCalledWith("rebase update");
  });

  it("opens licenses under General and returns to the row that opened them", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json([]));
    await renderSettings(vi.fn());
    const settings = page.getByRole("navigation", { name: "Settings" });
    await expect
      .element(settings.getByRole("button", { name: "Licenses" }))
      .not.toBeInTheDocument();

    await page.getByRole("button", { name: "Open source licenses" }).click();

    await expect
      .element(page.getByRole("heading", { level: 1, name: "Licenses" }))
      .toBeVisible();
    await expect
      .element(settings.getByRole("button", { name: "General", exact: true }))
      .toHaveAttribute("aria-current", "page");

    await settings
      .getByRole("button", { name: "General", exact: true })
      .click();

    await expect
      .element(page.getByRole("button", { name: "Open source licenses" }))
      .toHaveFocus();
  });

  it("lists the shortcuts", async () => {
    await renderSettings(vi.fn());
    await page.getByRole("button", { name: "Shortcuts" }).click();
    await expect.element(page.getByText("Search history")).toBeVisible();
    await expect.element(page.getByText("Stage or unstage")).toBeVisible();
    await expect.element(page.getByText("Switch branch")).toBeVisible();
  });

  it("shows a failed update check as a notification and keeps the update state", async () => {
    await renderSettings(
      vi.fn(),
      desktopUpdates({
        checkForUpdates: async () => {
          throw new Error("net::ERR_INTERNET_DISCONNECTED");
        },
      }),
    );

    await page.getByRole("button", { name: "Check for updates" }).click();

    await expect
      .element(page.getByText("Couldn't check for updates"))
      .toBeVisible();
    expect(
      page.getByText("net::ERR_INTERNET_DISCONNECTED").elements(),
    ).toHaveLength(0);
  });

  it("keeps a downloaded update ready until the user confirms a restart", async () => {
    const installUpdate = vi.fn(async () => {});
    let publish: (snapshot: DesktopUpdateSnapshot) => void = () => {};
    await renderSettings(
      vi.fn(),
      desktopUpdates({
        installUpdate,
        subscribe: (listener) => {
          publish = listener;
          return () => {};
        },
      }),
    );
    await expect
      .element(page.getByRole("button", { name: "Check for updates" }))
      .toBeEnabled();
    const update = page.getByRole("button", { name: "Update and restart…" });
    expect(update.elements()).toHaveLength(0);
    await expect
      .element(page.getByRole("switch", { name: "Check automatically" }))
      .toBeVisible();

    publish({
      settings: { checkAutomatically: true, releaseChannel: "stable" },
      status: { _tag: "Ready", version: "0.0.3" },
    });

    await expect.element(page.getByText("0.0.3 available")).toBeVisible();
    await update.click();
    const dialog = page.getByRole("dialog", { name: "Update Rebase" });
    await expect.element(dialog).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(update).toHaveFocus();
    expect(installUpdate).not.toHaveBeenCalled();

    await update.click();
    await dialog.getByRole("button", { name: "Update and restart" }).click();
    expect(installUpdate).toHaveBeenCalledOnce();

    publish({
      settings: { checkAutomatically: true, releaseChannel: "stable" },
      status: { _tag: "Error", message: "The installer is damaged." },
    });
    await expect
      .element(page.getByText("Couldn't install the update"))
      .toBeVisible();
  });

  it("switches between light, dark and the system theme", async () => {
    await renderSettings(vi.fn());
    const theme = page.getByRole("combobox", { name: "Theme" });
    const root = document.documentElement;
    await expect.element(theme).toHaveTextContent("System");

    await theme.click();
    await page.getByRole("option", { name: "Dark" }).click();
    await expect.poll(() => root.classList.contains("dark")).toBe(true);

    await theme.click();
    await page.getByRole("option", { name: "Light" }).click();
    await expect.poll(() => root.classList.contains("dark")).toBe(false);

    await theme.click();
    await page.getByRole("option", { name: "System" }).click();
    await expect
      .poll(() => root.classList.contains("dark"))
      .toBe(matchMedia("(prefers-color-scheme: dark)").matches);
  });

  it("keeps settings content inside a narrow viewport", async () => {
    await page.viewport(640, 720);
    const version = "0.0.3-nightly.20261213.220";
    await renderSettings(vi.fn(), undefined, version);
    const badge = page.getByText(`${version} available`);
    await expect.element(badge).toBeVisible();
    expect(badge.element().scrollHeight).toBe(badge.element().clientHeight);

    const content = page
      .getByRole("main", { name: "Settings content" })
      .element();

    expect(content.scrollWidth).toBe(content.clientWidth);
  });
});

async function renderSettings(
  closeSettings: () => void,
  updates?: DesktopUpdates,
  availableVersion?: string,
) {
  return render(
    <ControlledSettings closeSettings={closeSettings} updates={updates} />,
    {
      environment: {
        requests: fakeRequests(
          cliUpdate(availableVersion),
          respond(TerminalsApi.busy, () => false),
        ),
      },
    },
  );
}

function ControlledSettings({
  closeSettings,
  updates,
}: {
  readonly closeSettings: () => void;
  readonly updates: DesktopUpdates | undefined;
}) {
  const [section, setSection] = useState<SettingsSectionId>("general");
  return (
    <SettingsPanel
      closeSettings={closeSettings}
      desktopUpdates={updates}
      productVersion="0.0.2-test"
      section={section}
      selectSection={setSection}
    />
  );
}

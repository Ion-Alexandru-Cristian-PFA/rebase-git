import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { reconnecting, render } from "#tests-support/render.tsx";
import { SettingsScreen } from "#web/app/shell/settings-screen.tsx";

function UnloadedSettings(): never {
  throw new Error("Failed to fetch dynamically imported module");
}

it("closes settings that can't load offline and offers a reload once connected", async () => {
  const close = vi.fn();
  const screen = (
    <SettingsScreen close={close}>{() => <UnloadedSettings />}</SettingsScreen>
  );

  await render(screen, { environment: reconnecting });
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Settings can't load while Rebase is offline.");
  await userEvent.keyboard("{Enter}");
  expect(close).toHaveBeenCalledOnce();

  await render(screen);
  await expect
    .element(page.getByRole("button", { name: "Reload" }))
    .toHaveFocus();
});

import { useRef, useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "#tests-support/render.tsx";
import { DiffDisplayControls } from "#web/features/file-diff/diff-display-controls.tsx";
import {
  defaultDiffPreferences,
  useDiffPreferences,
} from "#web/features/file-diff/hooks/use-diff-preferences.ts";

function Controls({ width }: { readonly width: number }) {
  const region = useRef<HTMLElement>(null);
  const [preferences, setPreferences] = useState(defaultDiffPreferences);
  return (
    <section ref={region} style={{ width }}>
      <DiffDisplayControls
        expanded={false}
        preferences={preferences}
        onPreferences={setPreferences}
        region={region}
      />
    </section>
  );
}

it("shows a display option in the toolbar only while it is on", async () => {
  // Arrange
  const screen = await render(<Controls width={400} />);
  const shown = screen.getByRole("button", { name: "Ignore whitespace" });
  await expect.element(shown).not.toBeInTheDocument();

  // Act
  await screen.getByRole("button", { name: "View options" }).click();
  await page
    .getByRole("menuitemcheckbox", { name: "Ignore whitespace" })
    .click();
  await userEvent.keyboard("{Escape}");

  // Assert
  await expect.element(shown).toHaveAttribute("aria-pressed", "true");
  await shown.click();
  await expect.element(shown).not.toBeInTheDocument();
});

it("shares a changed preference with every open panel", async () => {
  function Panel({ name }: { readonly name: string }) {
    const [preferences, choose] = useDiffPreferences();
    return (
      <button
        aria-pressed={preferences.split}
        onClick={() => choose({ ...preferences, split: !preferences.split })}
        type="button"
      >
        {name}
      </button>
    );
  }
  const screen = await render(
    <>
      <Panel name="Details" />
      <Panel name="Changes" />
    </>,
  );

  await screen.getByRole("button", { name: "Details" }).click();

  await expect
    .element(screen.getByRole("button", { name: "Changes" }))
    .toHaveAttribute("aria-pressed", "true");
});

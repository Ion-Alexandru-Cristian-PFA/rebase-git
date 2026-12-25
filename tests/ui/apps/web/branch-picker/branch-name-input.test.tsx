import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "#tests-support/render.tsx";
import { BranchNameInput } from "#web/features/branch-picker/branch-name-input.tsx";

it("picks the highlighted branch after a refresh moved it and nothing once it is gone", async () => {
  const picked: string[] = [];
  await render(<Field picked={picked} />);
  const input = page.getByRole("combobox", { name: "Branch" });
  await input.click();
  await userEvent.keyboard("{ArrowDown}");
  await expect
    .element(page.getByRole("option", { name: "beta" }))
    .toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Add alpha" }).click();
  await input.click();
  await expect
    .element(page.getByRole("option", { name: "beta" }))
    .toHaveAttribute("aria-selected", "true");

  await page.getByRole("button", { name: "Only alpha" }).click();
  await input.click();
  await userEvent.keyboard("{Enter}");
  expect(picked).toEqual([]);

  await page.getByRole("button", { name: "Add alpha" }).click();
  await input.click();
  await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
  expect(picked).toEqual(["beta"]);
});

function Field({ picked }: { readonly picked: string[] }) {
  const [names, setNames] = useState(["beta"]);
  return (
    <>
      <BranchNameInput
        aria-label="Branch"
        choices={names.map((name) => ({
          id: name,
          target: { _tag: "LocalBranch", name },
          tip: undefined,
        }))}
        onKeyDown={(event) => {
          if (event.key === "Enter") picked.push("submitted");
        }}
        onPick={({ id }) => picked.push(id)}
        onValueChange={() => undefined}
        value=""
      />
      <button type="button" onClick={() => setNames(["alpha", "beta"])}>
        Add alpha
      </button>
      <button type="button" onClick={() => setNames(["alpha"])}>
        Only alpha
      </button>
    </>
  );
}

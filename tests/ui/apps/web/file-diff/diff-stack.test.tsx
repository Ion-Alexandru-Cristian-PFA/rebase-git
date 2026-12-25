import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "#tests-support/render.tsx";
import { diffReveals } from "#web/features/file-diff/diff-reveal.ts";
import { DiffStack } from "#web/features/file-diff/diff-stack.tsx";

const files = Array.from({ length: 30 }, (_, index) => ({
  key: `file-${index}`,
  path: `src/file-${index}.ts`,
  lines: { added: 4, removed: 0 },
}));

const stack = page.getByRole("region", { name: "Diffs" });
const file = (index: number) =>
  page.getByRole("article", { name: `src/file-${index}.ts`, exact: true });

describe("diff stack", () => {
  it("brings the chosen file to the top and keeps it there while files above it load", async () => {
    const { top } = await renderStack();
    await expect.poll(() => top(0)).toBe(0);
    await userEvent.wheel(stack, { delta: { y: 100 } });

    await page.getByRole("button", { name: "Open file 20" }).click();

    await expect.element(file(20)).toHaveAttribute("aria-current", "true");
    await expect.element(file(19).getByText("Loaded")).toBeInTheDocument();
    await expect.poll(() => top(20)).toBe(0);
    await expect.element(file(5).getByText("Loaded")).not.toBeInTheDocument();
  });

  it("marks the file that is read while scrolling", async () => {
    await renderStack();
    await userEvent.wheel(stack, { delta: { y: 1000 } });

    await expect.element(file(0)).not.toHaveAttribute("aria-current");
    await expect.element(file(0).getByText("Loaded")).toBeInTheDocument();
    await expect
      .element(page.getByRole("status"))
      .not.toMatchTextContent("file-0");
  });

  it("marks a file that is clicked without moving it", async () => {
    const { top } = await renderStack();
    await expect.element(file(1).getByText("Loaded")).toBeVisible();
    const before = top(1);

    await file(1)
      .getByText("Loaded")
      .click({ position: { x: 5, y: 5 } });

    await expect.element(file(1)).toHaveAttribute("aria-current", "true");
    expect(top(1)).toBe(before);
  });
});

describe("diff stack reading position", () => {
  it("marks the last file at the end of the scroll", async () => {
    await renderStack();
    await page.getByRole("button", { name: "Open file 27" }).click();
    await expect.element(file(29).getByText("Loaded")).toBeInTheDocument();

    await userEvent.wheel(stack, { delta: { y: 5000 } });

    await expect.element(file(29)).toHaveAttribute("aria-current", "true");
  });

  it("returns to the top of the marked file when it is chosen again", async () => {
    const { top } = await renderStack();
    await page.getByRole("button", { name: "Open file 20" }).click();
    await expect.poll(() => top(20)).toBe(0);
    await userEvent.wheel(stack, { delta: { y: 100 } });
    await expect.poll(() => top(20)).toBe(-100);

    await page.getByRole("button", { name: "Open file 20" }).click();

    await expect.poll(() => top(20)).toBe(0);
  });
});

describe("diff stack keyboard", () => {
  it("shows a scrolled-away button again before it is pressed", async () => {
    await renderStack();
    const press = file(0).getByRole("button", { name: "Stage" });
    (press.element() as HTMLElement).focus();
    await userEvent.wheel(stack, { delta: { y: 700 } });
    await expect.element(press).not.toBeInViewport();

    await userEvent.keyboard(" ");
    await expect.element(press).toBeInViewport();
    await expect
      .element(page.getByText("Staged file-0"))
      .not.toBeInTheDocument();

    await userEvent.keyboard(" ");
    await expect.element(page.getByText("Staged file-0")).toBeVisible();
  });

  it("shows a button under the file's header again before it is pressed", async () => {
    await renderStack();
    const press = file(0).getByRole("button", { name: "Stage" });
    (press.element() as HTMLElement).focus();
    await userEvent.wheel(stack, { delta: { y: 100 } });
    await expect
      .poll(
        () =>
          press.element().getBoundingClientRect().top -
          stack.element().getBoundingClientRect().top,
      )
      .toBeLessThan(10);

    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByText("Staged file-0"))
      .not.toBeInTheDocument();

    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Staged file-0")).toBeVisible();
  });

  it("knows which file is at the top while another one is marked", async () => {
    await renderStack();
    await file(1)
      .getByText("Loaded")
      .click({ position: { x: 5, y: 5 } });

    await expect.element(file(1)).toHaveAttribute("aria-current", "true");
    await expect.element(file(0).getByText("At the top")).toBeVisible();
    await expect
      .element(file(1).getByText("At the top"))
      .not.toBeInTheDocument();
  });
});

async function renderStack() {
  await render(<Files />);
  const top = (index: number) =>
    Math.round(
      file(index).element().getBoundingClientRect().top -
        stack.element().getBoundingClientRect().top,
    );
  return { top };
}

function Files() {
  const [active, setActive] = useState("file-0");
  const [staged, setStaged] = useState<string>();
  return (
    <div style={{ height: 400, width: 600 }}>
      {[20, 27].map((index) => (
        <button
          key={index}
          type="button"
          onClick={() => {
            setActive(`file-${index}`);
            diffReveals.emit(`file-${index}`);
          }}
        >
          Open file {index}
        </button>
      ))}
      <p role="status">{active}</p>
      {staged === undefined ? null : <p>Staged {staged}</p>}
      <DiffStack
        label="Diffs"
        files={files}
        active={active}
        onActive={({ key }) => setActive(key)}
      >
        {({ key }, { top }) => (
          <div style={{ height: 260 }}>
            <div
              data-diff-header
              style={{ height: 40, position: "sticky", top: 0 }}
            >
              <p>Loaded</p>
              {top ? <p>At the top</p> : null}
            </div>
            <fieldset style={{ marginTop: 60 }}>
              <button type="button" onClick={() => setStaged(key)}>
                Stage
              </button>
            </fieldset>
          </div>
        )}
      </DiffStack>
    </div>
  );
}

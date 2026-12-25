import { expect, it } from "vite-plus/test";
import { render } from "#tests-support/render.tsx";
import {
  FilePath,
  FlatFileName,
} from "#web/features/file-diff/file-row-name.tsx";

const path = "src/apps/server/adapters/environment-http-handler.ts";
const cut = () => document.querySelector("[data-cut]");
const shownIn = (box: Element) => {
  const { top, bottom } = box.getBoundingClientRect();
  return [...box.querySelectorAll("span")]
    .filter((part) => part.childElementCount === 0)
    .filter((part) => {
      const middle = part.getBoundingClientRect();
      return middle.top >= top && middle.bottom <= bottom;
    })
    .map((part) => part.textContent);
};

it("marks a folder as cut only when part of it does not fit", async () => {
  const at = (width: number) => (
    <div style={{ width, display: "flex" }}>
      <FlatFileName path={path} className="" />
    </div>
  );
  const screen = await render(at(400));
  await expect.element(screen.getByText("adapters")).toBeVisible();
  await expect.poll(cut).toBeNull();
  await screen.rerender(at(130));
  await expect.poll(cut).not.toBeNull();
});

it("gives up whole outer folders before any of the file name", async () => {
  const screen = await render(
    <div data-testid="path" style={{ width: 220 }}>
      <FilePath path={path} />
    </div>,
  );
  await expect.poll(cut).not.toBeNull();
  const shown = shownIn(
    screen.getByTestId("path").element().firstElementChild as Element,
  );
  expect(shown.join("")).toBe("environment-http-handler.ts");
});

import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { render } from "#tests-support/render.tsx";
import { ageLabel, useNow } from "#web/lib/age-label.ts";

afterEach(() => {
  vi.useRealTimers();
});

it("keeps a shown age current while nothing else changes", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  const seconds = Date.now() / 1_000 - 120;
  const Age = () => ageLabel(seconds, useNow());
  const screen = await render(<Age />);
  const before = screen.container.textContent;

  flushSync(() => vi.advanceTimersByTime(3 * 60_000));

  expect(before).toMatch(/^[12] min ago$/);
  expect(screen.container.textContent).toMatch(/^[45] min ago$/);
});

import { expect, it } from "vite-plus/test";
import { createStoredStore } from "#web/platform/store/stored-store.ts";

it("reads what another window saved even when nothing on the page is subscribed", () => {
  const key = crypto.randomUUID();
  const store = createStoredStore(key, (saved) => saved ?? "empty", {
    followOtherWindows: true,
  });
  store.set("mine");

  localStorage.setItem(key, JSON.stringify("theirs"));

  expect(store.getSnapshot()).toBe("theirs");
});

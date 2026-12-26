import { afterEach, beforeAll } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { cleanUpRendered } from "#tests-support/render.tsx";
import "#web/styles.css";

const address = window.location.href;

beforeAll(() => page.viewport(1280, 720));

afterEach(async () => {
  await cleanUpRendered();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", address);
});

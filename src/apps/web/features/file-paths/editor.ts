import {
  type Editor,
  editors,
} from "#contracts/desktop-host/editors.contract.ts";
import { createStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

const editorStore = createStoredStore(
  "rebase:editor:v1",
  (saved): Editor =>
    typeof saved === "string" && isEditor(saved) ? saved : "vscode",
  { followOtherWindows: true },
);

export function useEditor() {
  return [useStore(editorStore), editorStore.set] as const;
}

export function filesAreLocal() {
  return ["", "localhost", "127.0.0.1", "[::1]"].includes(
    window.location.hostname,
  );
}

function isEditor(value: string): value is Editor {
  return Object.hasOwn(editors, value);
}

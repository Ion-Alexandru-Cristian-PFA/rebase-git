export const editors = {
  vscode: "VS Code",
  cursor: "Cursor",
  windsurf: "Windsurf",
  zed: "Zed",
} as const;

export type Editor = keyof typeof editors;

export function editorLink(editor: Editor, path: string) {
  const windows = /^([a-z]:|\\)\\/i.test(path);
  const encoded = encodeURI(
    windows ? path.replaceAll("\\", "/") : path,
  ).replace(/[?#]/g, encodeURIComponent);
  return `${editor}://file/${encoded.replace(/^\//, "")}`;
}

export function isEditorLink(target: string) {
  return Object.keys(editors).some((editor) =>
    target.startsWith(`${editor}://file/`),
  );
}

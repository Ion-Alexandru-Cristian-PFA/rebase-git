export const editors = {
  vscode: "VS Code",
  cursor: "Cursor",
  windsurf: "Windsurf",
  zed: "Zed",
} as const;

export type Editor = keyof typeof editors;

export function editorLink(editor: Editor, path: string) {
  const encoded = encodeURI(path.replaceAll("\\", "/")).replace(
    /[?#]/g,
    encodeURIComponent,
  );
  return `${editor}://file/${encoded.replace(/^\//, "")}`;
}

export function isEditorLink(target: string) {
  return Object.keys(editors).some((editor) =>
    target.startsWith(`${editor}://file/`),
  );
}

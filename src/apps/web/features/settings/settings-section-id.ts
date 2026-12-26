export type SettingsSectionId =
  | "general"
  | "source-control"
  | "history-storage"
  | "shortcuts"
  | "experimental"
  | "licenses"
  | "diagnostics";

export const settingsParents: Partial<
  Record<SettingsSectionId, SettingsSectionId>
> = {
  licenses: "general",
  diagnostics: "general",
};

import { useFittedPanel } from "#web/lib/use-fitted-panel.ts";

const share = 0.26;

export const fileListShare = `${share * 100}%`;

export function useFileListWidth(enabled = true) {
  return useFittedPanel(
    (group) => Math.min(20, Math.max(14, share * group)),
    enabled,
  );
}

import { useEffect, useState } from "react";

export function focusWasLost() {
  const focused = document.activeElement;
  return (
    focused === null ||
    focused === document.body ||
    focused.closest('[role="menu"]') !== null ||
    !focused.checkVisibility()
  );
}

export function useLostFocus(busy: boolean) {
  const [candidates, setCandidates] = useState<readonly string[]>([]);
  useEffect(() => {
    if (busy || candidates.length === 0) return;
    for (const id of candidates)
      if (focusWasLost()) document.getElementById(id)?.focus();
    setCandidates([]);
  }, [busy, candidates]);
  return setCandidates;
}

import { defaultRangeExtractor, type Range } from "@tanstack/react-virtual";

export function pinnedRange(range: Range, pinned: readonly number[]) {
  return [
    ...new Set([
      ...pinned.filter((index) => index >= 0 && index < range.count),
      ...defaultRangeExtractor(range),
    ]),
  ].sort((left, right) => left - right);
}

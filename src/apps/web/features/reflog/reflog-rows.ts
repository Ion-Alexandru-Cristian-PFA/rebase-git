import type { ReflogEntry } from "#contracts/repository-reflog/repository-reflog.contract.ts";

const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});
const yearDayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});
const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
});

export interface ReflogRow {
  readonly id: string;
  readonly oid: string;
  readonly previousOid?: string;
  readonly action: string;
  readonly description: string;
  readonly subject: string;
  readonly range: string;
  readonly recordedAt: number;
  readonly orphaned: boolean;
  readonly nested: boolean;
  readonly group?: { readonly expanded: boolean };
}

export function reflogRows(
  entries: readonly ReflogEntry[],
  expanded: ReadonlySet<string>,
): ReflogRow[] {
  const seen = new Map<string, number>();
  return entries.flatMap((entry) => {
    const recorded = `${entry.recordedAt}-${entry.previousOid}-${entry.oid}`;
    const repeats = seen.get(recorded) ?? 0;
    seen.set(recorded, repeats + 1);
    const id = `${recorded}-${repeats}`;
    const open = expanded.has(id);
    const previousOid =
      entry.action === "commit" || entry.action === "switch"
        ? null
        : entry.previousOid;
    const row: ReflogRow = {
      id,
      oid: entry.oid,
      ...(previousOid === null ? {} : { previousOid }),
      action: entry.action,
      description: entry.description,
      subject: entry.subject,
      range:
        previousOid === null
          ? short(entry.oid)
          : `${short(previousOid)} → ${short(entry.oid)}`,
      recordedAt: entry.recordedAt,
      orphaned: entry.orphaned,
      nested: false,
      ...(entry.steps.length === 0 ? {} : { group: { expanded: open } }),
    };
    if (!open) return [row];
    return [
      row,
      ...entry.steps.map(
        (step, stepIndex): ReflogRow => ({
          id: `${id}.${stepIndex}`,
          oid: step.oid,
          action: step.label,
          description: step.description,
          subject: step.description,
          range: short(step.oid),
          recordedAt: entry.recordedAt,
          orphaned: false,
          nested: true,
        }),
      ),
    ];
  });
}

export function short(oid: string) {
  return oid.slice(0, 8);
}

export function dayHeadings(rows: readonly ReflogRow[], now: number) {
  const today = new Date(now);
  let day: string | undefined;
  return rows.map((row) => {
    if (row.nested) return undefined;
    const date = new Date(row.recordedAt * 1_000);
    const rowDay = date.toDateString();
    if (rowDay === day) return undefined;
    day = rowDay;
    return dayLabel(date, today);
  });
}

function dayLabel(date: Date, today: Date) {
  if (date.toDateString() === today.toDateString()) return "Today";
  return (
    date.getFullYear() === today.getFullYear() ? dayFormat : yearDayFormat
  ).format(date);
}

export function timeLabel(seconds: number) {
  return timeFormat.format(seconds * 1_000);
}

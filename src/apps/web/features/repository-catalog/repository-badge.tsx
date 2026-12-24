import type { JSX } from "react";
import type { RepositoryColor } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { cn } from "#web/lib/utils.ts";

export const repositoryColors: Record<RepositoryColor, string> = {
  amber: "var(--lane-7)",
  blue: "var(--lane-0)",
  cyan: "var(--lane-5)",
  green: "var(--lane-1)",
  lime: "var(--lane-4)",
  orange: "var(--lane-3)",
  red: "var(--lane-6)",
  violet: "var(--lane-2)",
};

export function RepositoryBadge({
  className,
  color,
  name,
}: {
  readonly className: string;
  readonly color: RepositoryColor;
  readonly name: string;
}): JSX.Element {
  const tint = repositoryColors[color];
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center font-semibold",
        className,
      )}
      style={{
        backgroundColor: `color-mix(in oklab, ${tint} 22%, transparent)`,
        color: `color-mix(in oklab, ${tint} 80%, var(--foreground))`,
      }}
    >
      {repositoryInitials(name)}
    </span>
  );
}

export function RepositoryLabel({ label }: { readonly label: string }) {
  const [name = "", parent] = label.split(" (");
  return (
    <span className="flex min-w-0">
      <span className="truncate">{name}</span>
      {parent === undefined ? null : (
        <span className="max-w-3/5 shrink-0 truncate whitespace-pre opacity-60">
          {` (${parent}`}
        </span>
      )}
    </span>
  );
}

export function repositoryInitials(label: string): string {
  const [name = "", parent] = label.split(" (");
  const parts = parent === undefined ? name.split(/[-_\s]+/) : [name, parent];
  return parts
    .map((part) => part[0])
    .filter((character): character is string => character !== undefined)
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

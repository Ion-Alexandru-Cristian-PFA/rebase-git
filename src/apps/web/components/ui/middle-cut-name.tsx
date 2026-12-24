import { cn } from "#web/lib/utils.ts";

const keptEnd = 10;

export function MiddleCutName({
  name,
  className,
}: {
  readonly name: string;
  readonly className?: string | undefined;
}) {
  const letters = [...name];
  return (
    <span className="flex min-w-0 whitespace-pre">
      <span className={cn("truncate", className)}>
        {letters.slice(0, -keptEnd).join("")}
      </span>
      <span className={cn("shrink-0", className)}>
        {letters.slice(-keptEnd).join("")}
      </span>
    </span>
  );
}

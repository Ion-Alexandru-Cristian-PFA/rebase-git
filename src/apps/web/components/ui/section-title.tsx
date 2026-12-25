export function SectionTitle({
  title,
  count,
  empty = false,
}: {
  readonly title: string;
  readonly count?: string | undefined;
  readonly empty?: boolean;
}) {
  return (
    <span className="flex min-w-0 items-baseline gap-2 whitespace-pre">
      <span
        className={`truncate font-semibold ${empty ? "" : "text-sidebar-accent-foreground"}`}
      >
        {title}
      </span>
      {count === undefined ? null : (
        <span className="shrink-0 text-meta text-muted-foreground tabular-nums">
          {count}
        </span>
      )}
    </span>
  );
}

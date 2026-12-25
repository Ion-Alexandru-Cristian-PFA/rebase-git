import { cn } from "#web/lib/utils.ts";

export function MiddleCutName({
  name,
  className,
}: {
  readonly name: string;
  readonly className?: string | undefined;
}) {
  const letters = [...name];
  const keptEnd = endLength(letters);
  return (
    <span className="flex min-w-0 whitespace-pre">
      <span className={cn("overflow-hidden text-ellipsis", className)}>
        {letters.slice(0, -keptEnd).join("")}
      </span>
      <span
        className={cn(
          "max-w-full shrink-0 overflow-hidden text-ellipsis",
          className,
        )}
      >
        {letters.slice(-keptEnd).join("")}
      </span>
    </span>
  );
}

export function NamePhrase({
  phrase,
  name,
}: {
  readonly phrase: string;
  readonly name: string;
}) {
  const at = phrase.indexOf(name);
  return (
    <>
      <span className="sr-only">{phrase}</span>
      <span aria-hidden="true" className="flex min-w-0 whitespace-pre">
        <span className="shrink-0">{phrase.slice(0, at)}</span>
        <MiddleCutName name={name} />
        <span className="shrink-0">{phrase.slice(at + name.length)}</span>
      </span>
    </>
  );
}

function endLength(letters: readonly string[]) {
  const from = Math.max(letters.length - 14, 0);
  const boundary = letters
    .slice(from, -7)
    .findIndex((letter) => "-_./ ".includes(letter));
  return boundary < 0 ? 10 : letters.length - from - boundary;
}

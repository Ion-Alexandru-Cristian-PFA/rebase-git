import { IconDownload, IconLink, IconSearch } from "@tabler/icons-react";
import type { JSX, KeyboardEvent, RefObject } from "react";
import { FilterInput } from "#web/components/ui/input.tsx";

const purposes = {
  search: {
    Icon: IconSearch,
    placeholder: "Project name, path or Git URL",
  },
  paste: { Icon: IconLink, placeholder: "Path or Git URL" },
  clone: { Icon: IconDownload, placeholder: "Git URL to clone" },
};

export function OpenProjectSearch({
  activeDescendant,
  inputRef,
  onChange,
  onKeyDown,
  purpose,
  query,
}: {
  readonly activeDescendant: string | undefined;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onChange: (query: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  readonly purpose: keyof typeof purposes;
  readonly query: string;
}): JSX.Element {
  const { Icon, placeholder } = purposes[purpose];
  return (
    <div className="sticky top-0 z-10 bg-repository pt-1 pb-3">
      <div className="relative min-w-0">
        <Icon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <FilterInput
          aria-activedescendant={activeDescendant}
          aria-controls="open-project-results"
          aria-label="Search repositories"
          autoComplete="off"
          autoFocus
          className="h-8 pl-9 sm:h-8"
          onChange={(event) => onChange(event.target.value)}
          onClear={() => onChange("")}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          ref={inputRef}
          type="search"
          value={query}
        />
      </div>
    </div>
  );
}

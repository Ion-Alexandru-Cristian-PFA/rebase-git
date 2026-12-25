import { Input as InputPrimitive } from "@base-ui/react/input";
import { IconSearch, IconX } from "@tabler/icons-react";
import type * as React from "react";
import { Button } from "#web/components/ui/button.tsx";
import { cn } from "#web/lib/utils.ts";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "h-8.5 w-full min-w-0 rounded-control border border-field-border bg-field px-[calc(--spacing(3)-1px)] py-0.5 text-body transition-colors outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:font-medium file:text-foreground placeholder:text-placeholder focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-40 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 sm:h-8 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
}

function FilterInput({
  onClear,
  onKeyDown,
  value,
  ...props
}: Omit<React.ComponentProps<typeof Input>, "value"> & {
  readonly value: string;
  readonly onClear: (() => void) | undefined;
}) {
  return (
    <Input
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          value !== "" &&
          onClear !== undefined &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          event.stopPropagation();
          onClear();
        } else onKeyDown?.(event);
      }}
      value={value}
      {...props}
    />
  );
}

function SearchInput({
  className,
  count,
  onClear,
  ...props
}: Omit<React.ComponentProps<typeof FilterInput>, "onClear"> & {
  readonly count?: string;
  readonly onClear?: () => void;
}) {
  const clearable = onClear !== undefined && props.value !== "";
  return (
    <div className={cn("relative min-w-0", className)}>
      <IconSearch
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-1.5 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
      <FilterInput
        {...props}
        className={cn("h-7 pl-[25px] sm:h-7", clearable && "pr-7")}
        onClear={onClear}
        style={
          count ? { paddingRight: `calc(${count.length}ch + 1rem)` } : undefined
        }
      />
      {count === undefined ? null : <SearchCount count={count} />}
      {clearable ? (
        <Button
          aria-label="Clear filter"
          className="absolute top-1/2 right-0.5 -translate-y-1/2 text-muted-foreground active:not-aria-[haspopup]:-translate-y-1/2"
          onClick={({ currentTarget }) => {
            onClear();
            currentTarget.parentElement?.querySelector("input")?.focus();
          }}
          size="icon-xs"
          type="button"
          variant="ghost"
        >
          <IconX aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}

function SearchCount({ count }: { readonly count: string }) {
  const [at, total] = count.split("/");
  return (
    <span
      className="absolute inset-y-0 right-2 flex items-center text-meta text-muted-foreground tabular-nums"
      role="status"
    >
      {total === undefined ? (
        count
      ) : (
        <>
          <span className="font-medium text-foreground">{at}</span>/{total}
        </>
      )}
    </span>
  );
}

export { FilterInput, Input, SearchInput };

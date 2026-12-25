import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import { type ReactNode, type Ref, useId } from "react";
import { Button } from "#web/components/ui/button.tsx";

export function SettingsPage({
  title,
  headingRef,
  children,
}: {
  readonly title: ReactNode;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly children: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-[46rem] space-y-8 px-4 pt-10 pb-16 sm:px-8 sm:pt-12">
      <h1
        className="text-title leading-tight font-semibold tracking-[-.018em] wrap-anywhere outline-none"
        ref={headingRef}
        tabIndex={headingRef === undefined ? undefined : -1}
      >
        {title}
      </h1>
      {children}
    </div>
  );
}

export function SettingsSection({
  title,
  action,
  children,
}: {
  readonly title?: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title} className="space-y-2.5">
      {title === undefined ? null : (
        <div className="flex min-h-7 items-center justify-between gap-4">
          <h2 className="text-body font-semibold text-muted-foreground">
            {title}
          </h2>
          {action}
        </div>
      )}
      <div className="rounded-surface border bg-card [&>*+*]:border-t">
        {children}
      </div>
    </section>
  );
}

export interface SettingsRowDetails {
  readonly label: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly content: ReactNode;
}

export function SettingsRow({
  title,
  icon,
  value,
  badge,
  description,
  descriptionId,
  liveDescription = false,
  details,
  children,
}: {
  readonly title: string;
  readonly icon?: ReactNode;
  readonly value?: string;
  readonly badge?: string;
  readonly description?: ReactNode;
  readonly descriptionId?: string;
  readonly liveDescription?: boolean;
  readonly details?: SettingsRowDetails;
  readonly children?: ReactNode;
}) {
  const detailsId = useId();
  return (
    <div className="space-y-4 px-3 py-1 sm:px-4">
      <div className="relative flex min-h-8 flex-col justify-center gap-3 sm:flex-row sm:items-center sm:justify-between [&_:is(a,button,input):not([role=switch],[role=combobox],[data-row-control])]:relative [&_:is(a,button,input):not([role=switch],[role=combobox],[data-row-control])]:z-1 [&_:is([role=switch],[role=combobox],[data-row-control])]:after:absolute [&_:is([role=switch],[role=combobox],[data-row-control])]:after:-inset-x-3 [&_:is([role=switch],[role=combobox],[data-row-control])]:after:-inset-y-1 sm:[&_:is([role=switch],[role=combobox],[data-row-control])]:after:-inset-x-4">
        {icon === undefined ? null : (
          <span className="inline-flex size-5 shrink-0 items-center justify-center max-sm:hidden">
            {icon}
          </span>
        )}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="text-body wrap-anywhere font-medium text-foreground">
              {title}
            </h3>
            {value === undefined ? null : (
              <code className="wrap-anywhere text-meta text-muted-foreground">
                {value}
              </code>
            )}
            {badge === undefined ? null : (
              <span className="text-meta font-medium wrap-anywhere text-warning">
                {badge}
              </span>
            )}
          </div>
          {description === undefined ? null : (
            <div
              aria-atomic={liveDescription || undefined}
              aria-live={liveDescription ? "polite" : undefined}
              className="text-meta leading-normal wrap-anywhere text-muted-foreground"
              id={descriptionId}
            >
              {description}
            </div>
          )}
        </div>
        {children === undefined && details === undefined ? null : (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {details === undefined ? null : (
              <Button
                aria-controls={detailsId}
                aria-expanded={details.open}
                aria-label={details.label}
                data-row-control={children === undefined || undefined}
                className="text-muted-foreground aria-expanded:bg-transparent aria-expanded:text-muted-foreground"
                onClick={() => details.onOpenChange(!details.open)}
                size="icon-xs"
                variant="ghost"
              >
                <IconChevronDown
                  aria-hidden="true"
                  className={`size-3.5 ${details.open ? "rotate-180" : ""}`}
                />
              </Button>
            )}
            {children}
          </div>
        )}
      </div>
      {details?.open ? <div id={detailsId}>{details.content}</div> : null}
    </div>
  );
}

export function SettingsLink({
  id,
  title,
  onOpen,
}: {
  readonly id: string;
  readonly title: string;
  readonly onOpen: () => void;
}) {
  return (
    <button
      className="flex min-h-10 w-full cursor-default items-center justify-between gap-3 px-3 py-2 text-left text-body font-medium text-foreground outline-none last:rounded-b-surface hover:bg-accent focus-ring sm:px-4"
      id={id}
      onClick={onOpen}
      type="button"
    >
      {title}
      <IconChevronRight
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
    </button>
  );
}

export function SettingsField({
  id,
  label,
  error,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly error?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <label className="text-body font-medium" htmlFor={id}>
        {label}
      </label>
      {children}
      {error === undefined ? null : (
        <p className="text-meta text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function WebLink({ url }: { readonly url: string }) {
  return (
    <a
      className="rounded-control text-foreground/90 underline underline-offset-[3px] outline-none hover:text-foreground focus-ring"
      href={url}
      rel="noreferrer noopener"
      target="_blank"
    >
      {url.replace(/^https:\/\/|\/$/gu, "")}
    </a>
  );
}

import { IconCircleFilled } from "@tabler/icons-react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useId,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "#web/components/ui/button.tsx";
import { useConfirmation } from "#web/components/ui/confirmation.tsx";
import { NoticeCard } from "#web/features/notifications/notice-card.tsx";
import { usePanelFeature } from "#web/features/workspace-panel/api.ts";
import { cn } from "#web/lib/utils.ts";

export const PersistentNotificationOutlet = createContext<HTMLElement | null>(
  null,
);

export function PersistentNotification({
  children,
  className = "elevation-menu",
}: {
  readonly children: ReactNode;
  readonly className?: string;
}) {
  const outlet = useContext(PersistentNotificationOutlet);
  return outlet === null
    ? null
    : createPortal(
        <div
          data-notification
          className={cn("pointer-events-auto empty:hidden", className)}
        >
          {children}
        </div>,
        outlet,
      );
}

type ConfirmNoticeProps = {
  readonly title: string;
  readonly target?: string | undefined;
  readonly targetIsCommit?: boolean;
  readonly summary?: string | undefined;
  readonly children?: ReactNode;
  readonly action: string;
  readonly busy?: string | undefined;
  readonly disabled?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly onStop?: () => void;
};

export function ConfirmNotice(props: ConfirmNoticeProps) {
  if (usePanelFeature()?.active === false) return null;
  return (
    <PersistentNotification className="elevation-dialog">
      <ConfirmCard {...props} />
    </PersistentNotification>
  );
}

export function LostFiles({
  paths,
  count,
}: {
  readonly paths: readonly string[];
  readonly count: number;
}) {
  return (
    <LossList label="Files" className="wrap-anywhere">
      {paths.map((path) => {
        const nameAt = path.lastIndexOf("/", path.length - 2) + 1;
        return (
          <li key={path}>
            {path.slice(0, nameAt)}
            <span className="text-foreground">{path.slice(nameAt)}</span>
          </li>
        );
      })}
      {count > paths.length ? (
        <li>and {(count - paths.length).toLocaleString()} more</li>
      ) : null}
    </LossList>
  );
}

export function LossList({
  label,
  className,
  children,
}: {
  readonly label: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const [scrolls, setScrolls] = useState(false);
  const watch = useCallback((list: HTMLUListElement | null) => {
    if (list === null) return;
    const observer = new ResizeObserver(() =>
      setScrolls(list.scrollHeight > list.clientHeight),
    );
    observer.observe(list);
    return () => observer.disconnect();
  }, []);
  return (
    <ul
      ref={watch}
      aria-label={label}
      className={cn(
        "mt-1 max-h-40 overflow-y-auto rounded-control outline-none focus-visible:ring-1 focus-visible:ring-primary",
        className,
      )}
      tabIndex={scrolls ? 0 : undefined}
    >
      {children}
    </ul>
  );
}

function ConfirmCard({
  title,
  target = "",
  targetIsCommit = false,
  summary,
  children,
  action,
  busy,
  disabled = false,
  onConfirm,
  onCancel,
  onStop,
}: ConfirmNoticeProps) {
  const running = busy !== undefined;
  const targetAt = title.lastIndexOf(target);
  const summaryId = useId();
  const { root, cancel, onKeyDown } = useConfirmation(
    running ? onStop : onCancel,
  );
  return (
    <section
      ref={root}
      aria-busy={running}
      aria-describedby={summary === undefined ? undefined : summaryId}
      aria-label={title}
      className="px-3 py-2.5"
      onKeyDown={onKeyDown}
      role="alertdialog"
    >
      <NoticeCard
        heading={
          <p
            className={cn(
              "cap-centered text-control wrap-anywhere",
              target === "" && "font-medium",
            )}
          >
            {title.slice(0, targetAt)}
            {target === "" ? null : (
              <strong
                className={cn("font-semibold", targetIsCommit && "font-mono")}
              >
                {target}
              </strong>
            )}
            {title.slice(targetAt + target.length)}
          </p>
        }
        body={
          summary === undefined &&
          (children === undefined || children === null) ? null : (
            <div className="mt-1 text-body text-muted-foreground">
              {summary === undefined ? null : (
                <p className="font-medium text-foreground" id={summaryId}>
                  {summary}
                </p>
              )}
              {children}
            </div>
          )
        }
        actions={
          <>
            {running && onStop === undefined ? null : (
              <Button
                ref={cancel}
                className="focus:ring-1 focus:ring-primary"
                onClick={running ? onStop : onCancel}
                size="sm"
                variant="ghost"
              >
                Cancel
              </Button>
            )}
            <Button
              disabled={running || disabled}
              focusableWhenDisabled={running}
              onClick={onConfirm}
              size="sm"
              variant="danger"
            >
              {running ? (
                <>
                  <IconCircleFilled
                    aria-hidden="true"
                    className="size-2 text-warning"
                  />
                  {busy}
                </>
              ) : (
                action
              )}
            </Button>
          </>
        }
      />
    </section>
  );
}

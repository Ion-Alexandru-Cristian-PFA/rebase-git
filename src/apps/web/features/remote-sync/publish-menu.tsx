import { IconCloudUp } from "@tabler/icons-react";
import type { ReactElement } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#web/components/ui/dropdown-menu.tsx";
import {
  type PushTarget,
  publishLabel,
} from "#web/features/remote-sync/push-target.ts";

export function PublishMenu({
  choices,
  onPublish,
  trigger,
}: {
  readonly choices: readonly PushTarget[];
  readonly onPublish: (target: PushTarget) => void;
  readonly trigger: ReactElement;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent className="max-h-(--available-height) w-fit min-w-52 max-w-[min(22rem,90vw)] overflow-y-auto">
        <PublishItems choices={choices} onPublish={onPublish} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function PublishItems({
  choices,
  onPublish,
}: {
  readonly choices: readonly PushTarget[];
  readonly onPublish: ((target: PushTarget) => void) | undefined;
}) {
  return choices.map((choice) => (
    <DropdownMenuItem
      key={publishLabel(choice)}
      className="h-auto min-h-8 py-1 wrap-anywhere"
      disabled={onPublish === undefined}
      onClick={() => onPublish?.(choice)}
    >
      <IconCloudUp aria-hidden="true" />
      {publishLabel(choice)}
    </DropdownMenuItem>
  ));
}

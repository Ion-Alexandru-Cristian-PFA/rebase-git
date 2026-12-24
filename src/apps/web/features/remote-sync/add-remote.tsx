import { IconCloudPlus } from "@tabler/icons-react";
import {
  type FormEvent,
  type ReactElement,
  type ReactNode,
  useId,
  useState,
} from "react";
import { RemoteUrl } from "#contracts/git/git-values.contract.ts";
import { RepositoryPushApi } from "#contracts/repository-push/repository-push.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Input } from "#web/components/ui/input.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#web/components/ui/popover.tsx";
import { SettingsField } from "#web/components/ui/settings-layout.tsx";
import { pushFailureMessages } from "#web/features/remote-sync/push-target.ts";
import { describeFailure } from "#web/platform/query/request-failure.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

export function AddRemote({
  trigger,
  keys,
}: {
  readonly trigger: ReactElement;
  readonly keys?: ReactNode;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const add = useCommand(RepositoryPushApi.addRemote);
  const url = RemoteUrl.safeParse(text.trim());
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (url.success && add.canRun && !add.running)
      void add.run({ url: url.data });
  };
  return (
    <Popover
      onOpenChange={(open) => {
        if (!open && add.running) add.cancel();
      }}
    >
      <PopoverTrigger disabled={!add.canRun} render={trigger}>
        <IconCloudPlus aria-hidden="true" />
        Add remote
        {keys}
      </PopoverTrigger>
      <PopoverContent aria-label="Add remote" align="start">
        <form className="grid gap-3" onSubmit={submit}>
          <SettingsField id={`${id}-url`} label="Repository URL">
            <Input
              aria-describedby={`${id}-problem`}
              autoComplete="off"
              id={`${id}-url`}
              onChange={(event) => {
                setText(event.target.value);
                add.reset();
              }}
              readOnly={add.running}
              spellCheck={false}
              value={text}
            />
          </SettingsField>
          <div className="flex items-start gap-3">
            <p
              aria-live="polite"
              className="min-w-0 flex-1 text-meta wrap-anywhere text-destructive"
              id={`${id}-problem`}
            >
              {add.failure === undefined || add.failure._tag === "Cancelled"
                ? null
                : describeFailure(add.failure, pushFailureMessages(""))}
            </p>
            <Button
              className="shrink-0"
              disabled={!url.success || !add.canRun || add.running}
              focusableWhenDisabled
              size="xs"
              type="submit"
            >
              {add.running ? "Checking…" : "Add"}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

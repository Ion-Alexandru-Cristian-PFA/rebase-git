import { useId } from "react";
import {
  type RepositoryFetchSetting,
  RepositoryPullApi,
} from "#contracts/repository-pull/repository-pull.contract.ts";
import { Input } from "#web/components/ui/input.tsx";
import { SettingsRow } from "#web/components/ui/settings-layout.tsx";
import { SettingsSelect } from "#web/components/ui/settings-select.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useSettingDraft } from "#web/features/settings/setting-rows.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { describeFailure } from "#web/platform/query/request-failure.ts";
import { answer, useCommand } from "#web/platform/query/use-command.ts";

const inheritedSetting: RepositoryFetchSetting = { _tag: "Inherit" };

export function RepositoryFetchSettings({
  repositoryId,
  canConfigure,
}: {
  readonly repositoryId: string;
  readonly canConfigure: boolean;
}) {
  const id = useId();
  const target = { repositoryId };
  const status = useEnvironmentQuery(RepositoryPullApi.fetchStatus, target, {
    changes: "refs",
  });
  const configure = useCommand(RepositoryPullApi.configureFetch, {
    answers: (value) => [answer(RepositoryPullApi.fetchStatus, target, value)],
  });
  const errorToast = useErrorToast();
  const setting =
    (configure.running ? configure.input?.setting : status.data?.setting) ??
    inheritedSetting;
  const defaultSeconds = status.data?.defaultIntervalSeconds ?? 300;
  const seconds =
    setting._tag === "Interval" ? setting.seconds : defaultSeconds;
  const connected = configure.canRun && canConfigure;
  const disabled = !connected || status.data === undefined;
  const save = async (next: RepositoryFetchSetting) => {
    const result = await configure.run({ repositoryId, setting: next });
    errorToast.failure("saveFetchSettings", result);
    return result;
  };
  const interval = useSettingDraft({
    value: String(seconds),
    problem: (text) =>
      /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 86_400
        ? undefined
        : "Enter a whole number from 1 to 86,400.",
    save: (text) => save({ _tag: "Interval", seconds: Number(text) }),
  });
  const problem = !connected
    ? "Reconnect to change fetch settings."
    : status.error !== null
      ? describeFailure(status.error)
      : undefined;
  return (
    <SettingsRow
      title="Automatic fetch"
      description={
        interval.error === undefined ? (
          problem
        ) : (
          <span
            className="block text-destructive"
            id={`${id}-error`}
            role="alert"
          >
            {interval.error}
          </span>
        )
      }
    >
      <SettingsSelect
        label="Automatic fetch"
        disabled={disabled}
        options={[
          {
            label: `Default (${formatFetchInterval(defaultSeconds)})`,
            value: "Inherit",
          },
          { label: "Off", value: "Disabled" },
          { label: "Custom interval", value: "Interval" },
        ]}
        value={setting._tag}
        onValueChange={(mode) => {
          interval.reset();
          void save(
            mode === "Interval" ? { _tag: mode, seconds } : { _tag: mode },
          );
        }}
      />
      {setting._tag === "Interval" ? (
        <>
          <Input
            {...interval.inputProps}
            aria-describedby={
              interval.error === undefined ? undefined : `${id}-error`
            }
            aria-label="Interval in seconds"
            className="w-24"
            disabled={disabled}
            max={86_400}
            min={1}
            step={1}
            type="number"
          />
          <span className="text-control text-muted-foreground">seconds</span>
        </>
      ) : null}
    </SettingsRow>
  );
}

export function formatFetchInterval(seconds: number) {
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  }
  return `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
}

import { skipToken } from "@tanstack/react-query";
import { useId } from "react";
import {
  BranchSettlingApi,
  type BranchSettings as Settings,
} from "#contracts/branch-settling/branch-settling.contract.ts";
import { Input } from "#web/components/ui/input.tsx";
import {
  SettingsRow,
  SettingsSection,
} from "#web/components/ui/settings-layout.tsx";
import { Switch } from "#web/components/ui/switch.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useSettingDraft } from "#web/features/settings/setting-rows.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { describeFailure } from "#web/platform/query/request-failure.ts";
import { answer, useCommand } from "#web/platform/query/use-command.ts";

const suggestedDays = 3;
const noSettings: Settings = { autoSettle: true, deleteSettledAfter: 0 };

function SettleDetail() {
  const scope = useRepositoryScope();
  const settings = useEnvironmentQuery(
    BranchSettlingApi.settings,
    scope === undefined
      ? skipToken
      : { repositoryId: scope.repositoryId, worktreePath: scope.worktreePath },
    { changes: "refs" },
  );
  const days = settings.data?.deleteSettledAfter;
  if (days === undefined || days === 0) return null;
  return `May remove branches and worktrees after ${days} ${days === 1 ? "day" : "days"}`;
}

export const settleDetail = <SettleDetail />;

export function BranchSettings({
  repositoryId,
  path,
  canConfigure,
}: {
  readonly repositoryId: string;
  readonly path: string;
  readonly canConfigure: boolean;
}) {
  const target = { repositoryId, worktreePath: path };
  const settings = useEnvironmentQuery(BranchSettlingApi.settings, target, {
    changes: "refs",
  });
  const save = useCommand(BranchSettlingApi.saveSettings, {
    target,
    answers: (value) => [answer(BranchSettlingApi.settings, target, value)],
  });
  const errorToast = useErrorToast();
  const descriptionId = useId();
  const { autoSettle, deleteSettledAfter }: Settings =
    (save.running ? save.input : settings.data) ?? noSettings;
  const disabled = settings.data === undefined || !canConfigure || !save.canRun;
  const apply = async (next: Partial<Settings>) => {
    const result = await save.run({ autoSettle, deleteSettledAfter, ...next });
    errorToast.failure("saveBranchSettings", result);
    return result;
  };
  return (
    <SettingsSection title="Branches">
      <SettingsRow
        title="Settle merged branches"
        description={
          settings.error === null
            ? "Move a branch to Settled once its pull request merges."
            : describeFailure(settings.error)
        }
        descriptionId={descriptionId}
      >
        <Switch
          aria-describedby={descriptionId}
          aria-label="Settle merged branches"
          checked={autoSettle}
          disabled={disabled}
          onCheckedChange={(next) => void apply({ autoSettle: next })}
        />
      </SettingsRow>
      <SettledDeletionRow
        days={deleteSettledAfter}
        disabled={disabled}
        save={(days) => apply({ deleteSettledAfter: days })}
      />
    </SettingsSection>
  );
}

function SettledDeletionRow({
  days,
  disabled,
  save,
}: {
  readonly days: number;
  readonly disabled: boolean;
  readonly save: (days: number) => Promise<{ readonly _tag: string }>;
}) {
  const id = useId();
  const enabled = days > 0;
  const field = useSettingDraft({
    value: String(enabled ? days : suggestedDays),
    problem: (text) =>
      /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 365
        ? undefined
        : "Enter a whole number from 1 to 365.",
    save: (text) => save(Number(text)),
  });
  return (
    <SettingsRow
      title="Delete settled branches"
      description={
        <>
          <span id={`${id}-description`}>
            Their worktrees go too. Locked worktrees, ignored files, uncommitted
            changes and commits found on no other branch are kept.
          </span>
          {field.error === undefined ? null : (
            <span
              className="block text-destructive"
              id={`${id}-error`}
              role="alert"
            >
              {field.error}
            </span>
          )}
        </>
      }
    >
      <span className="text-control text-muted-foreground">After</span>
      <Input
        {...field.inputProps}
        aria-describedby={field.error === undefined ? undefined : `${id}-error`}
        aria-label="Days before deleting settled branches"
        className="w-14 text-center"
        disabled={disabled || !enabled}
        max={365}
        min={1}
        step={1}
        type="number"
      />
      <span className="text-control text-muted-foreground">days</span>
      <Switch
        aria-describedby={`${id}-description`}
        aria-label="Delete settled branches"
        checked={enabled}
        disabled={disabled}
        onCheckedChange={(on) => {
          field.reset();
          void save(on ? suggestedDays : 0);
        }}
      />
    </SettingsRow>
  );
}

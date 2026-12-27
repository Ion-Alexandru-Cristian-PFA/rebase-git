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
import {
  RepositorySettingSelect,
  useSettingDraft,
} from "#web/features/settings/setting-rows.tsx";
import { RepositoryWorktreeLocationRow } from "#web/features/worktrees/worktree-location-row.tsx";
import {
  newBranchWorktreeSetting,
  switchToNewBranchSetting,
} from "#web/features/worktrees/worktree-settings.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { describeFailure } from "#web/platform/query/request-failure.ts";
import { answer, useCommand } from "#web/platform/query/use-command.ts";

const suggestedDays = 3;
const noSettings: Settings = { autoSettle: true, deleteSettledAfter: 0 };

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
      <RepositorySettingSelect
        repositoryId={repositoryId}
        setting={newBranchWorktreeSetting}
      />
      <RepositorySettingSelect
        repositoryId={repositoryId}
        setting={switchToNewBranchSetting}
      />
      <RepositoryWorktreeLocationRow
        repositoryId={repositoryId}
        worktreePath={path}
      />
      <SettingsRow
        title="Settle merged branches"
        {...(settings.error === null
          ? {}
          : { description: describeFailure(settings.error), descriptionId })}
      >
        <Switch
          aria-describedby={settings.error === null ? undefined : descriptionId}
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
        : "1 to 365",
    save: (text) => save(Number(text)),
  });
  return (
    <SettingsRow
      title="Delete settled branches and worktrees"
      description={
        field.error === undefined ? undefined : (
          <span
            className="block text-destructive"
            id={`${id}-error`}
            role="alert"
          >
            {field.error}
          </span>
        )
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
        aria-label="Delete settled branches and worktrees"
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

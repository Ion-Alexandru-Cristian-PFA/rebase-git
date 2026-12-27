import { useState } from "react";
import {
  type DesktopUpdateSnapshot,
  type DesktopUpdates,
  type ReleaseChannel,
  releaseChannels as releaseChannelValues,
} from "#contracts/desktop-updates/desktop-updates.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { SettingsRow } from "#web/components/ui/settings-layout.tsx";
import { SettingsSelect } from "#web/components/ui/settings-select.tsx";
import { Switch } from "#web/components/ui/switch.tsx";
import {
  type ErrorAction,
  useErrorToast,
} from "#web/features/notifications/notifications.tsx";
import { VersionNumber } from "#web/features/settings/setting-rows.tsx";
import { RebaseUpdateAction } from "#web/features/updates/update-dialog.tsx";
import { useRebaseUpdate } from "#web/features/updates/use-rebase-update.ts";

const releaseChannelLabels: Record<ReleaseChannel, string> = {
  nightly: "Nightly",
  stable: "Stable",
};
const releaseChannels = releaseChannelValues.map((value) => ({
  label: releaseChannelLabels[value],
  value,
}));

const unavailableSnapshot: DesktopUpdateSnapshot = {
  settings: {
    checkAutomatically: false,
    releaseChannel: "stable",
  },
  status: { _tag: "Unavailable" },
};

export function DesktopUpdateRows({
  desktopUpdates,
  productVersion,
}: {
  readonly desktopUpdates: DesktopUpdates;
  readonly productVersion: string;
}) {
  const update = useRebaseUpdate(desktopUpdates, productVersion);
  const { snapshot: updateSnapshot, loadError: updateLoadError } =
    update.desktop;
  const snapshot = updateSnapshot ?? unavailableSnapshot;
  const errorToast = useErrorToast();
  const [settingsPending, setSettingsPending] = useState(false);
  const desktopReady =
    updateSnapshot !== undefined && updateLoadError === undefined;
  const checking =
    snapshot.status._tag === "Checking" ||
    snapshot.status._tag === "Downloading";
  const channelLocked = checking || snapshot.status._tag === "Ready";
  const canCheck =
    desktopReady &&
    !settingsPending &&
    (snapshot.status._tag === "Idle" ||
      snapshot.status._tag === "UpToDate" ||
      snapshot.status._tag === "Error");

  const changeSetting = async (action: () => Promise<void>) => {
    setSettingsPending(true);
    try {
      await action();
    } catch {
      errorToast.show("saveUpdateSettings");
    }
    setSettingsPending(false);
  };

  const runAction = async (
    action: () => Promise<void>,
    failure: ErrorAction,
  ) => {
    try {
      await action();
    } catch {
      errorToast.show(failure);
    }
  };

  return (
    <>
      <SettingsRow
        description={updateDescription(snapshot, desktopReady, updateLoadError)}
        descriptionId="updates-description"
        liveDescription
        title="Version"
      >
        <VersionNumber version={productVersion} />
        {snapshot.status._tag === "Ready" ? (
          <RebaseUpdateAction update={update} />
        ) : (
          <Button
            aria-describedby="updates-description"
            disabled={!canCheck}
            onClick={() => {
              void runAction(
                () => desktopUpdates.checkForUpdates(),
                "checkUpdates",
              );
            }}
            size="sm"
            variant="outline"
          >
            {checkButtonLabel(snapshot)}
          </Button>
        )}
      </SettingsRow>
      <SettingsRow title="Release channel">
        <SettingsSelect
          disabled={!desktopReady || settingsPending || channelLocked}
          label="Release channel"
          onValueChange={(value) => {
            void changeSetting(() =>
              desktopUpdates.selectReleaseChannel(value),
            );
          }}
          options={releaseChannels}
          value={snapshot.settings.releaseChannel}
        />
      </SettingsRow>
      <SettingsRow title="Check automatically">
        <Switch
          aria-label="Check automatically"
          checked={snapshot.settings.checkAutomatically}
          disabled={!desktopReady || settingsPending}
          onCheckedChange={(checked) => {
            void changeSetting(() =>
              desktopUpdates.setCheckAutomatically(checked),
            );
          }}
        />
      </SettingsRow>
    </>
  );
}

function checkButtonLabel(snapshot: DesktopUpdateSnapshot) {
  if (snapshot.status._tag === "Checking") return "Checking…";
  if (snapshot.status._tag === "Downloading") {
    return `Downloading ${snapshot.status.percent}%`;
  }
  if (snapshot.status._tag === "UpToDate" || snapshot.status._tag === "Error") {
    return "Check again";
  }
  return "Check for updates";
}

function updateDescription(
  snapshot: DesktopUpdateSnapshot,
  desktopReady: boolean,
  loadError: string | undefined,
) {
  if (loadError !== undefined) return loadError;
  if (!desktopReady) return "";

  switch (snapshot.status._tag) {
    case "Ready":
      return `${snapshot.status.version} available`;
    case "Downloading":
      return `Version ${snapshot.status.version}`;
    case "UpToDate":
      return "Up to date";
    case "Error":
      return snapshot.status.message;
    case "Unavailable":
      return "Updates unavailable";
    case "Checking":
    case "Idle":
      return "";
  }
}

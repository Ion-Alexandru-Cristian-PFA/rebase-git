import { useState } from "react";
import {
  type PushRejected,
  RepositoryPushApi,
  type TagsPushed,
  type TagsUnpublished,
} from "#contracts/repository-push/repository-push.contract.ts";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { ConfirmNotice } from "#web/features/notifications/persistent-notification.tsx";
import type { TagPushHandler } from "#web/features/refs/ref-actions.ts";
import { gitMessage, rejection } from "#web/platform/query/request-failure.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

interface UnpublishedTags extends TagsUnpublished {
  readonly tags: readonly string[];
  readonly remote: string;
}

export function useTagPush() {
  const command = useCommand(RepositoryPushApi.pushTags);
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const [asking, setAsking] = useState<UnpublishedTags>();
  const run = async (
    tags: readonly string[],
    remote: string,
    confirmation?: string,
  ) => {
    if (command.running) return;
    setAsking(undefined);
    statusToast.progress("pushTags", `Pushing ${tagList(tags)} to ${remote}`);
    const result = await command.run({
      remote,
      tags,
      ...(confirmation === undefined ? {} : { confirmation }),
    });
    const unpublished = result._tag === "Ok" ? undefined : rejection(result);
    if (result._tag === "Ok")
      statusToast.success("pushTags", describePushed(result.value));
    else if (unpublished?._tag === "TagsUnpublished") {
      statusToast.close("pushTags");
      setAsking({ ...unpublished, tags, remote });
    } else
      errorToast.failure("pushTags", result, {
        PushRejected: describeRejection,
      });
  };
  const handler: TagPushHandler | undefined = command.canRun
    ? {
        pushing: command.running,
        run: (tags, remote) => void run(tags, remote),
      }
    : undefined;
  return {
    handler,
    asking,
    cancel: () => setAsking(undefined),
    confirm: () => {
      if (asking !== undefined)
        void run(asking.tags, asking.remote, asking.fingerprint);
    },
  };
}

export function TagPushConfirmation({
  push: { asking, handler, cancel, confirm },
}: {
  readonly push: ReturnType<typeof useTagPush>;
}) {
  if (asking === undefined) return null;
  const { commits, remote, tags } = asking;
  return (
    <ConfirmNotice
      action="Push"
      disabled={handler === undefined}
      onCancel={cancel}
      onConfirm={confirm}
      title={`Push ${tagList(tags)} to ${remote}?`}
    >
      {commits === null
        ? `${remote} pushes to another address than it fetches from, so this may also publish commits that aren't there yet.`
        : commits === 1
          ? `This also publishes 1 commit that no branch on ${remote} has.`
          : `This also publishes ${commits.toLocaleString()} commits that no branch on ${remote} has.`}
    </ConfirmNotice>
  );
}

function describePushed({ remote, pushed, upToDate }: TagsPushed) {
  if (pushed.length === 0)
    return `${tagList(upToDate)} ${upToDate.length === 1 ? "is" : "are"} already on ${remote}`;
  const sent = `Pushed ${tagList(pushed)} to ${remote}`;
  return upToDate.length === 0
    ? sent
    : `${sent}. ${tagList(upToDate)} ${upToDate.length === 1 ? "was" : "were"} already there.`;
}

function describeRejection({ reason, detail }: PushRejected) {
  switch (reason) {
    case "TagExists":
      return `The remote already has ${detail} on another commit. Nothing was pushed.`;
    case "SourceMoved":
      return "The tags changed since you confirmed. Nothing was pushed.";
    case "PartlyPushed":
      return `Only some of the addresses this remote pushes to took ${detail}.`;
    case "HookDeclined":
      return gitMessage(detail, "The remote rejected the tags.");
    case "Authentication":
      return "The remote rejected the credentials.";
    case "Network":
      return "Can't reach the remote.";
    case "RemoteMissing":
      return "The remote doesn't exist.";
    default:
      return gitMessage(detail);
  }
}

function tagList(tags: readonly string[]) {
  return tags.length <= 2 ? tags.join(" and ") : `${tags.length} tags`;
}

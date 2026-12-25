import { useEffect, useMemo } from "react";
import type { RepositoryChanges } from "#contracts/repository-changes/repository-changes.contract.ts";
import type { Store } from "#web/platform/store/store.ts";
import {
  createStoredStore,
  type StoredStore,
  useStoredStore,
} from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

export interface CommitDraft {
  readonly subject: string;
  readonly description: string;
}

export interface CommitDraftText {
  readonly store: Store<CommitDraft | null>;
  readonly fallback: CommitDraft;
}

interface BranchDrafts {
  readonly latest: string | null;
  readonly drafts: Readonly<Record<string, CommitDraft>>;
}

const emptyCommitDraft: CommitDraft = { subject: "", description: "" };
const detached = "HEAD";
const unclaimed = "";

function draftStorageKey(key: string, amendHead: string | null | undefined) {
  const suffix = amendHead ? `:amend:${amendHead}` : "";
  return `rebase:commit-draft:v1:${key}${suffix}`;
}

const openedDrafts = new Map<string, StoredStore<BranchDrafts>>();

function branchDraftsOf(key: string) {
  const opened = openedDrafts.get(key);
  if (opened !== undefined) return opened;
  const drafts = createStoredStore(
    draftStorageKey(key, undefined),
    decodeDrafts,
    { followOtherWindows: true },
  );
  openedDrafts.set(key, drafts);
  return drafts;
}

export function commitDraftKey(
  environmentId: string,
  repositoryId: string,
  worktreePath: string,
) {
  return JSON.stringify([environmentId, repositoryId, worktreePath]);
}

export function restoreCommitDraft(
  key: string,
  branch: string | null,
  message: string,
) {
  const drafts = branchDraftsOf(key);
  const store = draftOf(
    drafts,
    branch === null ? detached : `refs/heads/${branch}`,
  );
  drafts.catchUp();
  if (isEdited(store.getSnapshot())) return undefined;
  store.set(draftFromMessage(message));
  return () => {
    drafts.catchUp();
    if (commitMessage(store.getSnapshot() ?? emptyCommitDraft) === message)
      store.set(null);
  };
}

export function useCommitDraft(
  key: string,
  amendHead: string | null | undefined,
  changes: RepositoryChanges | undefined,
  checkedOut: string | undefined,
  settled: boolean,
) {
  const branchDrafts = branchDraftsOf(key);
  const checkout =
    checkedOut !== undefined && checkedOutBranch(checkedOut) === null
      ? detached
      : checkedOut;
  const claims = useStore(
    branchDrafts,
    ({ drafts }) => drafts[unclaimed] !== undefined,
  );
  useEffect(() => {
    if (claims && checkout !== undefined)
      moveDraft(branchDrafts, unclaimed, checkout);
  }, [branchDrafts, checkout, claims]);
  const store = useMemo(
    () =>
      amendHead
        ? createStoredStore(draftStorageKey(key, amendHead), decodeDraft)
        : draftOf(branchDrafts, checkout ?? unclaimed),
    [amendHead, branchDrafts, checkout, key],
  );
  const amendEdited = useStore(
    store,
    (draft) => Boolean(amendHead) && isEdited(draft),
  );
  const recovery = useStoredStore(
    `rebase:amend-recovery:v1:${key}`,
    decodeHeads,
  );
  const heads = useStore(recovery);
  const head = amendHead ?? changes?.head;
  const prepared = amendHead ? changes?.message : changes?.prepared;
  const fallback = prepared ? draftFromMessage(prepared) : emptyCommitDraft;
  useEffect(() => {
    if (!head || (!amendHead && !settled)) return;
    if (amendEdited) {
      if (heads[0] !== head)
        recovery.set([head, ...heads.filter((item) => item !== head)]);
    } else if (heads.includes(head)) {
      recovery.set(heads.filter((item) => item !== head));
    }
  }, [amendHead, amendEdited, head, heads, recovery, settled]);
  const interrupted = useMemo(() => {
    if (head === undefined) return;
    for (const previous of heads) {
      if (previous === head) continue;
      const saved = createStoredStore(
        draftStorageKey(key, previous),
        decodeDraft,
      ).getSnapshot();
      if (saved)
        return {
          head: previous,
          message: [saved.subject, saved.description]
            .filter(Boolean)
            .join("\n\n"),
        };
    }
  }, [head, heads, key]);
  const forget = (previous: string) =>
    recovery.set(recovery.getSnapshot().filter((item) => item !== previous));
  const stopAmend = () => {
    if (amendHead) forget(amendHead);
  };
  const message = () => commitMessage(store.getSnapshot() ?? fallback);
  const left = useStore(branchDrafts, ({ latest, drafts }) =>
    checkout !== undefined &&
    drafts[checkout] === undefined &&
    latest !== null &&
    isEdited(drafts[latest] ?? null)
      ? latest
      : null,
  );
  return {
    edited: () => isEdited(store.getSnapshot()),
    stopAmend,
    left:
      left === null || checkout === undefined || amendHead || prepared
        ? undefined
        : {
            on: checkedOutBranch(left) ?? "detached HEAD",
            use: () => {
              branchDrafts.catchUp();
              const { drafts } = branchDrafts.getSnapshot();
              if (drafts[checkout] === undefined)
                moveDraft(branchDrafts, left, checkout);
            },
          },
    notice: interrupted && {
      ...interrupted,
      dismiss: () => forget(interrupted.head),
    },
    text: { store, fallback },
    message,
    clear: (committed: string) => {
      branchDrafts.catchUp();
      if (message() !== committed) return undefined;
      const cleared = store.getSnapshot();
      store.set(null);
      stopAmend();
      return () => {
        branchDrafts.catchUp();
        if (!isEdited(store.getSnapshot())) store.set(cleared);
      };
    },
  };
}

export function useDraftText({ store, fallback }: CommitDraftText) {
  const draft = useStore(store) ?? fallback;
  const edit = (next: CommitDraft) =>
    store.set(isEmpty(next) && isEmpty(fallback) ? null : next);
  return [draft, edit] as const;
}

function isEdited(draft: CommitDraft | null) {
  return Boolean(draft?.subject.trim() || draft?.description.trim());
}

function isEmpty({ subject, description }: CommitDraft) {
  return subject === "" && description === "";
}

export function checkedOutBranch(checkout: string) {
  const prefix = "refs/heads/";
  return checkout.startsWith(prefix) ? checkout.slice(prefix.length) : null;
}

function draftOf(
  store: StoredStore<BranchDrafts>,
  checkout: string,
): Store<CommitDraft | null> {
  return {
    getSnapshot: () => store.getSnapshot().drafts[checkout] ?? null,
    subscribe: store.subscribe,
    set: (draft) => {
      store.catchUp();
      const { [checkout]: _, ...others } = store.getSnapshot().drafts;
      store.set({
        latest: checkout,
        drafts: draft === null ? others : { ...others, [checkout]: draft },
      });
    },
  };
}

function moveDraft(store: StoredStore<BranchDrafts>, from: string, to: string) {
  store.catchUp();
  const { [from]: moved, ...others } = store.getSnapshot().drafts;
  if (moved !== undefined)
    store.set({ latest: to, drafts: { ...others, [to]: moved } });
}

function decodeDrafts(saved: unknown): BranchDrafts {
  const written = decodeDraft(saved);
  if (written !== null)
    return { latest: null, drafts: { [unclaimed]: written } };
  const { latest, drafts } = Object(saved);
  return {
    latest: typeof latest === "string" ? latest : null,
    drafts: Object.fromEntries(
      Object.entries(Object(drafts)).flatMap(([checkout, draft]) => {
        const decoded = decodeDraft(draft);
        return decoded === null ? [] : [[checkout, decoded]];
      }),
    ),
  };
}

function decodeHeads(saved: unknown): string[] {
  return Array.isArray(saved)
    ? saved.filter((head) => typeof head === "string")
    : [];
}

export function decodeDraft(saved: unknown): CommitDraft | null {
  if (
    typeof saved !== "object" ||
    saved === null ||
    !("subject" in saved) ||
    !("description" in saved) ||
    typeof saved.subject !== "string" ||
    typeof saved.description !== "string"
  )
    return null;
  return { subject: saved.subject, description: saved.description };
}

export function commitMessage({ subject, description }: CommitDraft) {
  const body = description.trim();
  return subject.trim() + (body ? `\n\n${body}` : "");
}

export function draftVersion(draft: CommitDraft) {
  let hash = 0;
  for (const character of commitMessage(draft))
    hash = (Math.imul(hash, 31) + (character.codePointAt(0) ?? 0)) | 0;
  return hash.toString(36);
}

export function draftFromMessage(message: string): CommitDraft {
  const [subject = "", ...body] = message.split(/\r?\n/);
  return { subject, description: body.join("\n").trimStart() };
}

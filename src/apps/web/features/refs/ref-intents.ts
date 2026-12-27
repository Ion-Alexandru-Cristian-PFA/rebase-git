import type {
  RepositoryRefTarget,
  RevisionTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import type { RefAction } from "#web/features/refs/ref-actions.ts";
import type { RefKind } from "#web/features/refs/ref-kinds.ts";
import { listenerBus } from "#web/lib/listener-bus.ts";

export type RefIntent =
  | {
      readonly _tag: "DraftRef";
      readonly kind: RefKind;
      readonly oid: string;
    }
  | { readonly _tag: "Checkout"; readonly target: RevisionTarget }
  | {
      readonly _tag: "RunRefAction";
      readonly target: RepositoryRefTarget;
      readonly id: RefAction["id"];
    };

export const refIntents = listenerBus<RefIntent>();

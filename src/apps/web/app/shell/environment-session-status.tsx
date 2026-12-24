import type { LocalEnvironmentSessionState } from "#web/app/environment/local-environment-session.ts";
import type { EnvironmentStatus } from "#web/platform/query/environment-context.tsx";

const newLink = "Run “rebase open” to get a new link.";

export function environmentSessionStatus(
  state: LocalEnvironmentSessionState,
): EnvironmentStatus {
  switch (state._tag) {
    case "PairingRequired":
      return {
        availability: "connecting",
        connectionState: state._tag,
        detail: newLink,
        status: "This browser isn't connected to Rebase",
      };
    case "Authorizing":
      return {
        availability: "connecting",
        connectionState: state._tag,
        status: "Authorizing",
      };
    case "Connecting":
      return {
        availability: "connecting",
        connectionState: state._tag,
        status: "Connecting",
      };
    case "Connected":
      return {
        availability: "available",
        connectionState: state._tag,
        status: "Available",
      };
    case "Reconnecting":
      return {
        availability: "connecting",
        connectionState: state._tag,
        detail: "Rebase is reconnecting. If it stopped, start it again.",
        status: "Reconnecting",
      };
    case "AuthorizationFailed":
      return {
        availability: "unavailable",
        connectionState: state._tag,
        ...authorizationFailure(state),
      };
    case "ProtocolMismatch":
      return {
        availability: "unavailable",
        connectionState: state._tag,
        detail: state.message,
        status: "This page doesn't match the running Rebase",
      };
  }
}

function authorizationFailure({
  failure: { failure },
}: Extract<
  LocalEnvironmentSessionState,
  { readonly _tag: "AuthorizationFailed" }
>) {
  switch (failure._tag) {
    case "InvalidHost":
    case "InvalidOrigin":
      return {
        status: "Rebase can't be opened at this address",
        detail: newLink,
      };
    case "ExpiredPairing":
      return { status: "This link has expired", detail: newLink };
    case "PairingAlreadyUsed":
      return { status: "This link was already used", detail: newLink };
    case "InvalidPairing":
      return { status: "This link is no longer valid", detail: newLink };
    default:
      return {
        status: "Rebase refused the connection",
        detail: "Restart Rebase to connect again.",
      };
  }
}

export function ConnectionRefused({
  status: { status, detail },
}: {
  readonly status: EnvironmentStatus;
}) {
  return (
    <main className="grid h-svh place-items-center bg-background p-6">
      <div className="max-w-md space-y-1 text-center" role="alert">
        <h1 className="text-heading font-semibold">{status}</h1>
        <p className="text-body text-muted-foreground">{detail}</p>
      </div>
    </main>
  );
}

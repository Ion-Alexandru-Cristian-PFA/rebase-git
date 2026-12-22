import { createServer, type Server } from "node:http";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import {
  createEnvironmentHttpHandler,
  type EnvironmentControl,
} from "#server/adapters/environment-transport/environment-http-handler.ts";
import { formatHostAddress } from "#server/adapters/environment-transport/environment-request-authorization.ts";
import type { EnvironmentFeature } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  attachEnvironmentSocket,
  environmentRouter,
} from "#server/adapters/environment-transport/environment-socket.ts";
import { acquireScoped } from "#server/app/server/resource-scope.ts";
import { errorMessage, isFileSystemError } from "#server/error-inspection.ts";
import type { EnvironmentAuthorization } from "#server/features/environment-authorization/environment-authorization.ts";

export interface EnvironmentListener {
  readonly controlPort: number;
  readonly host: string;
  readonly origin: string;
  readonly port: number;
  readonly server: Server;
}

interface EnvironmentListenerOptions {
  readonly authorization: EnvironmentAuthorization;
  readonly browserAssetsRoot?: string;
  readonly control: EnvironmentControl;
  readonly environmentId: string;
  readonly events: EnvironmentEventPublisher;
  readonly features: EnvironmentFeature;
  readonly host?: string;
  readonly port?: number;
  readonly reportDefect?: (where: string, error: unknown) => void;
}

const loopbackHost = "127.0.0.1";

export function acquireEnvironmentListener(
  options: EnvironmentListenerOptions,
) {
  const host = options.host ?? loopbackHost;
  const port = options.port ?? 0;
  return acquireScoped(async (scope) => {
    try {
      const local = host === loopbackHost;
      const { control, ...httpOptions } = options;
      const server = createServer(
        { maxHeaderSize: 16_384 },
        createEnvironmentHttpHandler(local ? options : httpOptions),
      );
      scope.defer(() => closeServer(server));
      scope.use(
        attachEnvironmentSocket(
          server,
          environmentRouter(options),
          options.authorization,
          options.reportDefect ?? (() => undefined),
        ),
      );
      await listen(server, host, port);
      const listeningPort = readListeningPort(server);
      const origin = `http://${formatHostAddress(host)}:${listeningPort}`;
      let controlPort = listeningPort;
      if (!local) {
        const controls = createServer(
          createEnvironmentHttpHandler({
            authorization: options.authorization,
            control: { ...control, pairingOrigin: origin },
          }),
        );
        scope.defer(() => closeServer(controls));
        await listen(controls, loopbackHost, 0);
        controlPort = readListeningPort(controls);
      }
      return {
        controlPort,
        host,
        origin,
        port: listeningPort,
        server,
      } satisfies EnvironmentListener;
    } catch (cause) {
      throw new Error(listenerErrorMessage(cause, host, port), { cause });
    }
  });
}

function readListeningPort(server: Server) {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The HTTP listener has no TCP address.");
  }
  return address.port;
}

function listen(server: Server, host: string, port: number) {
  return new Promise<void>((resolve, reject) => {
    const failed = (cause: unknown) => {
      detach();
      reject(cause);
    };
    const listening = () => {
      detach();
      resolve();
    };
    const detach = () => {
      server.off("error", failed);
      server.off("listening", listening);
    };

    server.once("error", failed);
    server.once("listening", listening);
    try {
      server.listen({ exclusive: true, host, port });
    } catch (cause) {
      failed(cause);
    }
  });
}

function closeServer(server: Server) {
  return new Promise<void>((resolveClosed, rejectClosed) => {
    server.close((error) => {
      if (error && !isServerNotRunning(error)) {
        rejectClosed(error);
      } else {
        resolveClosed();
      }
    });
    server.closeAllConnections();
  });
}

function isServerNotRunning(error: unknown) {
  return isFileSystemError(error) && error.code === "ERR_SERVER_NOT_RUNNING";
}

function listenerErrorMessage(cause: unknown, host: string, port: number) {
  if (isFileSystemError(cause) && port !== 0) {
    const recovery =
      "Close the program using it, or choose another port with rebase open --port <port>.";
    if (cause.code === "EADDRINUSE")
      return `Port ${port} is already in use on ${host}. ${recovery}`;
    if (cause.code === "EACCES")
      return `Port ${port} is reserved by the system on ${host}. ${recovery}`;
  }
  if (isFileSystemError(cause) && cause.code === "EADDRNOTAVAIL") {
    return `Address ${host} is not available on this machine.`;
  }

  return `Could not start the Environment server: ${errorMessage(cause)}`;
}

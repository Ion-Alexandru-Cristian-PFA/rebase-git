import type { IncomingMessage, ServerResponse } from "node:http";
import { finished } from "node:stream";
import {
  type EnvironmentAccessFailure,
  EnvironmentBrowserSession,
  EnvironmentLocalPairing,
  EnvironmentPairingExchanged,
  ExchangeEnvironmentPairing,
  environmentBrowserSessionPath,
  environmentIdleShutdownPath,
  environmentLocalPairingPath,
  environmentMcpPath,
  environmentPairingExchangePath,
  environmentShutdownPath,
  LocalPairingRequest,
} from "#contracts/environment-authorization/environment-authorization.contract.ts";
import { environmentMaxMessageBytes } from "#contracts/environment-connection/environment-rpc.contract.ts";
import { respondWithBrowserAsset } from "#server/adapters/browser-assets.ts";
import {
  accessFailureStatus,
  expectedRequestOrigin,
  validateControlRequest,
  validateRequestHost,
  validateRequestOrigin,
  writeBrowserSessionCookie,
} from "#server/adapters/environment-transport/environment-request-authorization.ts";
import {
  type EnvironmentAuthorization,
  isEnvironmentAuthorizationError,
} from "#server/features/environment-authorization/environment-authorization.ts";

interface EnvironmentRequestRejected {
  readonly _tag: "EnvironmentRequestRejected";
  readonly failure: EnvironmentAccessFailure;
}

const maximumRequestBytes = 65_536;
const strictExchange = ExchangeEnvironmentPairing.strict();

export interface EnvironmentControl {
  readonly mcp: (
    message: string,
    signal: AbortSignal,
  ) => Promise<object | undefined>;
  readonly pairingOrigin?: string;
  readonly token: string;
  readonly shutdown?: () => void;
  readonly stopAdmittingWhenIdle: () => boolean;
}

interface EnvironmentHttpOptions {
  readonly authorization: EnvironmentAuthorization;
  readonly browserAssetsRoot?: string;
  readonly control?: EnvironmentControl;
  readonly reportFailure?: (where: string, error: unknown) => void;
}

export function createEnvironmentHttpHandler(options: EnvironmentHttpOptions) {
  return (request: IncomingMessage, response: ServerResponse) => {
    respondToEnvironmentRequest(request, response, options).catch(
      (error: unknown) => {
        const failure = accessFailure(error);
        if (failure !== undefined) {
          writeAccessFailure(response, failure);
          return;
        }
        options.reportFailure?.("HTTP", error);
        if (!response.headersSent) response.writeHead(500).end();
      },
    );
  };
}

async function respondToEnvironmentRequest(
  request: IncomingMessage,
  response: ServerResponse,
  { authorization, browserAssetsRoot, control }: EnvironmentHttpOptions,
) {
  validateRequestHost(request);
  if (
    browserAssetsRoot !== undefined &&
    (await respondWithBrowserAsset(request, response, browserAssetsRoot))
  )
    return;
  if (
    control &&
    (request.url === environmentLocalPairingPath ||
      request.url === environmentMcpPath ||
      request.url === environmentShutdownPath ||
      request.url === environmentIdleShutdownPath)
  ) {
    await respondToControlRequest(request, response, authorization, control);
    return;
  }
  const browserSession = request.url === environmentBrowserSessionPath;
  if (
    control?.pairingOrigin ||
    (!browserSession && request.url !== environmentPairingExchangePath)
  ) {
    response.writeHead(404).end();
    return;
  }
  if (request.method !== "POST") {
    response.writeHead(405, { allow: "POST" }).end();
    return;
  }
  validateRequestOrigin(request, browserSession);
  const exchange = parsePairingExchange(await readRequestBody(request));
  const paired = await authorization.exchangePairing(exchange);
  if (!browserSession) {
    writeJson(response, 200, EnvironmentPairingExchanged.parse(paired));
    return;
  }
  writeBrowserSessionCookie(request, response, paired.credential);
  writeJson(
    response,
    200,
    EnvironmentBrowserSession.parse({
      authorization: paired.authorization,
      repositoryPath: paired.repositoryPath,
    }),
  );
}

async function respondToControlRequest(
  request: IncomingMessage,
  response: ServerResponse,
  authorization: EnvironmentAuthorization,
  control: EnvironmentControl,
) {
  if (request.method !== "POST") {
    response.writeHead(405, { allow: "POST" }).end();
    return;
  }
  validateControlRequest(request, control.token);
  if (request.url === environmentMcpPath) {
    const message = await readRequestBody(request, environmentMaxMessageBytes);
    const closed = new AbortController();
    response.once("close", () => closed.abort());
    const answer = await control.mcp(message.toString("utf8"), closed.signal);
    if (answer === undefined) response.writeHead(202).end();
    else writeJson(response, 200, answer);
    return;
  }
  if (request.url !== environmentLocalPairingPath) {
    if (control.shutdown === undefined) {
      response.writeHead(404).end();
      return;
    }
    if (
      request.url === environmentIdleShutdownPath &&
      !control.stopAdmittingWhenIdle()
    ) {
      response.writeHead(409).end();
      return;
    }
    finished(response, control.shutdown);
    response.writeHead(202).end();
    return;
  }
  const body = await readRequestBody(request);
  let launch: LocalPairingRequest;
  try {
    launch =
      body.length === 0
        ? { client: "browser" }
        : LocalPairingRequest.parse(JSON.parse(body.toString("utf8")));
  } catch {
    throw rejected({ _tag: "InvalidMessage" });
  }
  const pairing = authorization.createPairing(launch);
  writeJson(
    response,
    200,
    EnvironmentLocalPairing.parse({
      pairingUrl: `${control.pairingOrigin ?? expectedRequestOrigin(request)}/pair#${pairing.material}`,
    }),
  );
}

function readRequestBody(
  request: IncomingMessage,
  limitBytes = maximumRequestBytes,
) {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let receivedBytes = 0;
    const tooLarge = () => {
      detach();
      reject(rejected({ _tag: "PayloadTooLarge", limitBytes }));
      request.resume();
    };
    const receive = (chunk: Buffer) => {
      receivedBytes += chunk.byteLength;
      if (receivedBytes > limitBytes) tooLarge();
      else chunks.push(chunk);
    };
    const end = () => {
      detach();
      resolve(Buffer.concat(chunks));
    };
    const failed = () => {
      detach();
      reject(rejected({ _tag: "InvalidMessage" }));
    };
    const detach = () => {
      request.off("data", receive);
      request.off("end", end);
      request.off("error", failed);
    };
    if (Number(request.headers["content-length"] ?? 0) > limitBytes) {
      tooLarge();
      return;
    }
    request.on("data", receive);
    request.on("end", end);
    request.on("error", failed);
  });
}

function parsePairingExchange(body: Buffer) {
  try {
    return strictExchange.parse(JSON.parse(body.toString("utf8")));
  } catch {
    throw rejected({ _tag: "InvalidMessage" });
  }
}

function writeJson(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(value));
}

function writeAccessFailure(
  response: ServerResponse,
  failure: EnvironmentAccessFailure,
) {
  if (response.writableEnded) return;
  writeJson(response, accessFailureStatus(failure), failure);
}

function accessFailure(error: unknown) {
  if (isEnvironmentAuthorizationError(error)) return error.failure;
  return isRequestRejected(error) ? error.failure : undefined;
}

function isRequestRejected(
  error: unknown,
): error is EnvironmentRequestRejected {
  return (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "EnvironmentRequestRejected"
  );
}

function rejected(
  failure: EnvironmentAccessFailure,
): EnvironmentRequestRejected {
  return { _tag: "EnvironmentRequestRejected", failure };
}

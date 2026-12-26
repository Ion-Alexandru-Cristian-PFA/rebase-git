import { request as httpRequest } from "node:http";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { text } from "node:stream/consumers";
import { environmentMcpPath } from "#contracts/environment-authorization/environment-authorization.contract.ts";
import type { RuntimeMarker } from "#server/app/runtime/runtime-marker.ts";
import { controlUrl } from "#server/cli/background-server.ts";
import { errorMessage } from "#server/error-inspection.ts";

type RequestId = string | number;

interface Message {
  readonly id?: RequestId;
  readonly method?: string;
  readonly params?: { readonly requestId?: RequestId };
}

export async function bridgeMcp(
  input: Readable,
  output: Writable,
  reachServer: () => Promise<RuntimeMarker>,
) {
  const running = new Map<RequestId, AbortController>();
  const pending = new Set<Promise<void>>();
  const send = sender(reachServer);

  const forward = async (line: string, id: RequestId | undefined) => {
    const cancel = new AbortController();
    if (id !== undefined) running.set(id, cancel);
    try {
      const answer = await send(line, cancel.signal);
      if (answer !== "") output.write(`${answer}\n`);
    } catch (error) {
      if (id === undefined || cancel.signal.aborted) return;
      const failure = { code: -32603, message: errorMessage(error) };
      output.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, error: failure })}\n`,
      );
    } finally {
      if (id !== undefined) running.delete(id);
    }
  };

  for await (const line of createInterface({ input })) {
    if (line.trim() === "") continue;
    const { id, method, params } = readMessage(line);
    if (method === "notifications/cancelled") {
      if (params?.requestId !== undefined)
        running.get(params.requestId)?.abort();
      continue;
    }
    const request = forward(line, id);
    pending.add(request);
    void request.finally(() => pending.delete(request));
  }
  for (const request of running.values()) request.abort();
  await Promise.all(pending);
}

function readMessage(line: string): Message {
  try {
    return (JSON.parse(line) as Message | null) ?? {};
  } catch {
    return {};
  }
}

function sender(reachServer: () => Promise<RuntimeMarker>) {
  let reached: Promise<RuntimeMarker> | undefined;
  const send = async (
    line: string,
    signal: AbortSignal,
    retry = true,
  ): Promise<string> => {
    reached ??= reachServer();
    const server = reached;
    const forget = () => {
      if (reached === server) reached = undefined;
    };
    const marker = await server.catch((error: unknown) => {
      forget();
      throw error;
    });
    signal.throwIfAborted();
    const response = await post(marker, line, signal).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ECONNREFUSED" || !retry) throw error;
        return undefined;
      },
    );
    if (response === undefined || (response.status === 401 && retry)) {
      forget();
      return send(line, signal, false);
    }
    if (response.status === 404)
      throw new Error(
        `Rebase ${marker.version} is still running and has no MCP server. Run rebase stop, then try again.`,
      );
    if (response.status >= 400)
      throw new Error(
        `Rebase refused the request with HTTP ${response.status}.`,
      );
    return response.body;
  };
  return send;
}

function post(marker: RuntimeMarker, body: string, signal: AbortSignal) {
  return new Promise<{ readonly status: number; readonly body: string }>(
    (resolve, reject) => {
      httpRequest(
        controlUrl(marker, environmentMcpPath),
        {
          agent: false,
          headers: { authorization: `Bearer ${marker.controlToken}` },
          method: "POST",
          signal,
        },
        (response) => {
          text(response).then(
            (answer) =>
              resolve({ status: response.statusCode ?? 0, body: answer }),
            reject,
          );
        },
      )
        .on("error", reject)
        .end(body);
    },
  );
}

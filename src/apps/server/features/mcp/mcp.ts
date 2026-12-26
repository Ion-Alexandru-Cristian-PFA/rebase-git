import { z } from "zod";
import type { EnvironmentRoute } from "#contracts/environment-connection/environment-route.contract.ts";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import {
  type EnvironmentFeature,
  inRequest,
  type RouteHandler,
  requestScope,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type McpTool,
  mcpInstructions,
  mcpTools,
} from "#server/features/mcp/mcp-tools.ts";

type Handle = Extract<RouteHandler, { route: EnvironmentRoute }>["handle"];
type ServedTool = McpTool & { readonly handle: Handle };

const currentVersion = "2026-07-28";
const handshakeVersions = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
];
const listLifetimeMilliseconds = 3_600_000;
const localAgent = {
  device: { id: "00000000-0000-4000-8000-000000000000", label: "MCP" },
  origin: "http://127.0.0.1",
};

const Message = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).default({}),
});

const RequestMeta = z.object({
  _meta: z.object({
    "io.modelcontextprotocol/protocolVersion": z.unknown().optional(),
    "io.modelcontextprotocol/clientCapabilities": z.unknown().optional(),
  }),
});
const ClientCapabilities = z.looseObject({});

const ToolCall = z.object({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).optional(),
});

export function createMcp(
  { routes }: EnvironmentFeature,
  version: string,
  events: Pick<EnvironmentEventPublisher, "publishChanged">,
  report: (where: string, error: unknown, repositoryId?: string) => void,
) {
  const tools = new Map(
    mcpTools.map((tool) => [tool.name, serveTool(tool, routes)]),
  );
  let listed: readonly object[] | undefined;
  const about = {
    capabilities: { tools: {} },
    instructions: mcpInstructions,
  };
  const serverInfo = { name: "rebase", title: "Rebase", version };
  const cached = { ttlMs: listLifetimeMilliseconds, cacheScope: "public" };

  const answer = async (
    { method, params }: z.infer<typeof Message>,
    signal: AbortSignal,
  ) => {
    const meta = RequestMeta.safeParse(params).data?._meta;
    const requested = meta?.["io.modelcontextprotocol/protocolVersion"];
    if (requested !== undefined && requested !== currentVersion)
      return failure(-32022, "Unsupported protocol version", {
        supported: [currentVersion],
        requested,
      });
    if (
      requested !== undefined &&
      !ClientCapabilities.safeParse(
        meta?.["io.modelcontextprotocol/clientCapabilities"],
      ).success
    )
      return failure(
        -32602,
        "_meta needs io.modelcontextprotocol/clientCapabilities",
      );
    switch (method) {
      case "initialize":
        return success({
          ...about,
          serverInfo,
          protocolVersion:
            handshakeVersions.find(
              (known) => known === params.protocolVersion,
            ) ?? handshakeVersions[0],
        });
      case "server/discover":
        return success({
          ...about,
          ...cached,
          supportedVersions: [currentVersion],
          _meta: { "io.modelcontextprotocol/serverInfo": serverInfo },
        });
      case "ping":
        return success({});
      case "tools/list":
        listed ??= [...tools.values()].map(describeTool);
        return success({ ...cached, tools: listed });
      case "tools/call": {
        const call = ToolCall.safeParse(params);
        const tool = tools.get(call.data?.name ?? "");
        return tool === undefined
          ? failure(-32602, `Unknown tool: ${call.data?.name}`)
          : success(
              await callTool(
                tool,
                call.data?.arguments,
                signal,
                events,
                report,
              ),
            );
      }
      default:
        return failure(-32601, `Unknown method: ${method}`);
    }
  };

  return async (body: string, signal: AbortSignal) => {
    const message = parseMessage(body);
    if (message === undefined)
      return {
        jsonrpc: "2.0",
        id: null,
        ...failure(-32600, "Invalid request"),
      };
    if (message.id === undefined) return undefined;
    return {
      jsonrpc: "2.0",
      id: message.id,
      ...(await answer(message, signal)),
    };
  };
}

function parseMessage(body: string) {
  try {
    return Message.safeParse(JSON.parse(body)).data;
  } catch {
    return undefined;
  }
}

function success(result: object) {
  return { result: { resultType: "complete", ...result } };
}

function failure(code: number, message: string, data?: object) {
  return { error: { code, message, ...(data === undefined ? {} : { data }) } };
}

function serveTool(tool: McpTool, routes: readonly RouteHandler[]): ServedTool {
  const handler = routes.find(({ route }) => route === tool.route);
  if (handler === undefined)
    throw new Error(`Tool ${tool.name} has no handler.`);
  return { ...tool, handle: handler.handle as Handle };
}

function describeTool({ description, effect, name, route }: ServedTool) {
  const { $schema: _, ...inputSchema } =
    route.request instanceof z.ZodVoid
      ? { type: "object", additionalProperties: false }
      : z.toJSONSchema(route.request, {
          io: "input",
          override: ({ jsonSchema }) => {
            delete jsonSchema.readOnly;
          },
        });
  return {
    name,
    description,
    inputSchema,
    annotations: {
      readOnlyHint: effect === "read",
      destructiveHint: effect === "destructive",
    },
  };
}

async function callTool(
  { effect, handle, route }: ServedTool,
  input: unknown,
  signal: AbortSignal,
  events: Pick<EnvironmentEventPublisher, "publishChanged">,
  report: (where: string, error: unknown, repositoryId?: string) => void,
) {
  const request = route.request.safeParse(
    route.request instanceof z.ZodVoid ? undefined : (input ?? {}),
  );
  if (!request.success) return refusal(z.prettifyError(request.error));
  const scope = requestScope(route, request.data, signal);
  try {
    const value = await inRequest(scope, () =>
      handle(request.data, { ...localAgent, signal }),
    );
    if (effect !== "read")
      events.publishChanged(
        scope.repositoryId === undefined ? undefined : [scope.repositoryId],
      );
    const result = route.success.parse(value);
    return text(JSON.stringify(result === undefined ? {} : result));
  } catch (error) {
    if (!signal.aborted) report(route._tag, error, scope.repositoryId);
    const known = route.failure.safeParse(error);
    if (!(error instanceof Error) && known.success)
      return refusal(JSON.stringify(known.data));
    return refusal("Rebase could not do this because of an unexpected error.");
  }
}

function text(content: string) {
  return { content: [{ type: "text", text: content }] };
}

function refusal(reason: string) {
  return { ...text(reason), isError: true };
}

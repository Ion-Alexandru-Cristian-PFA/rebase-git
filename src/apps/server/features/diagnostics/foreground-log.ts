import { stripVTControlCharacters } from "node:util";
import type { DiagnosticsError } from "#contracts/diagnostics/diagnostics.contract.ts";

export type ReportedError = Omit<DiagnosticsError, "count" | "lastSeen">;

export interface DiagnosticsLog {
  readonly error: (error: ReportedError) => void;
  readonly rejected: (
    procedure: string,
    failure: unknown,
    repositoryId?: string,
  ) => void;
  readonly trace?: (
    name: string,
    duration: number,
    repositoryId?: string,
  ) => void;
}

export function foregroundLog(level = "info"): DiagnosticsLog {
  if (level !== "info" && level !== "trace")
    throw new Error("--log-level must be info or trace.");

  return {
    error: ({ kind, title, where, detail, repositoryId }) => {
      const summary = kind === "Server" ? where : title;
      write("ERROR", summary, repositoryId, detail || where);
    },
    rejected: (procedure, failure, repositoryId) => {
      if (
        !failure ||
        typeof failure !== "object" ||
        !("_tag" in failure) ||
        typeof failure._tag !== "string"
      )
        return;
      const reason =
        "reason" in failure && typeof failure.reason === "string"
          ? ` (${failure.reason})`
          : "";
      write("WARN", `${procedure} ${failure._tag}${reason}`, repositoryId);
    },
    ...(level === "trace" && {
      trace: (name, duration, repositoryId) =>
        write("TRACE", `${name} ${duration.toFixed(1)} ms`, repositoryId),
    }),
  };
}

function write(
  level: string,
  summary: string,
  repositoryId?: string,
  detail?: string,
) {
  const repository = repositoryId ? ` [${repositoryId}]` : "";
  const message = detail
    ? `${summary}${repository}\n${detail}`
    : `${summary}${repository}`;
  process.stderr.write(
    `${new Date().toISOString()} ${level} ${clean(message)}\n`,
  );
}

function clean(message: string) {
  return stripVTControlCharacters(message)
    .replace(/\p{Cc}/gu, (character) => (character === "\n" ? character : " "))
    .replace(/(https?:\/\/)[^\s/]*@/gi, "$1[redacted]@")
    .replace(/(\/pair#)\S+/g, "$1[redacted]")
    .replace(/(authorization:\s*(?:bearer|basic)\s+)\S+/gi, "$1[redacted]");
}

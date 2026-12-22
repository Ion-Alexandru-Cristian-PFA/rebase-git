import { access, readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isAbsolute, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { expectedRequestOrigin } from "#server/adapters/environment-transport/environment-request-authorization.ts";
import { isFileSystemError, isMissingPath } from "#server/error-inspection.ts";

const contentTypes: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};
const compress = promisify(gzip);
const compressedAssets = new Map<string, Promise<Buffer>>();

export async function respondWithBrowserAsset(
  request: IncomingMessage,
  response: ServerResponse,
  assetsRoot: string,
) {
  const asset = resolveBrowserAsset(request.url, assetsRoot);
  if (asset === undefined) {
    return false;
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { allow: "GET, HEAD" }).end();
    return true;
  }

  try {
    const compressed =
      asset.extension in contentTypes &&
      /\bgzip\b/.test(request.headers["accept-encoding"] ?? "");
    const content =
      request.method === "HEAD"
        ? await access(asset.path)
        : compressed
          ? await readCompressed(asset)
          : await readFile(asset.path);
    response.writeHead(200, {
      ...browserAssetHeaders(
        asset.extension,
        asset.cache,
        expectedRequestOrigin(request).replace("http://", "ws://"),
      ),
      ...(compressed ? { "content-encoding": "gzip" } : {}),
      vary: "accept-encoding",
    });
    response.end(content ?? undefined);
  } catch (error) {
    const status = isMissingAsset(error) ? 404 : 500;
    response.writeHead(status).end();
  }
  return true;
}

function readCompressed({
  cache,
  path,
}: {
  readonly cache: boolean;
  readonly path: string;
}) {
  const known = compressedAssets.get(path);
  if (known !== undefined) return known;
  const content = readFile(path).then((file) => compress(file));
  if (cache) {
    compressedAssets.set(path, content);
    content.catch(() => compressedAssets.delete(path));
  }
  return content;
}

export function resolveBrowserAsset(
  url: string | undefined,
  assetsRoot: string,
) {
  let pathname: string;
  try {
    pathname = decodeURIComponent(
      new URL(url ?? "/", "http://127.0.0.1").pathname,
    );
  } catch {
    return undefined;
  }

  const relativePath = browserAssetPath(pathname);
  if (relativePath === undefined) {
    return undefined;
  }

  const path = resolve(assetsRoot, relativePath);
  const pathFromRoot = relative(resolve(assetsRoot), path);
  if (pathFromRoot.startsWith("..") || isAbsolute(pathFromRoot)) {
    return undefined;
  }

  const extensionIndex = relativePath.lastIndexOf(".");
  return {
    cache: relativePath.startsWith("assets/"),
    extension: extensionIndex === -1 ? "" : relativePath.slice(extensionIndex),
    path,
  };
}

export function browserAssetPath(pathname: string) {
  if (pathname === "/" || pathname === "/pair" || pathname === "/pair/") {
    return "index.html";
  }
  if (
    pathname === "/favicon.svg" ||
    pathname === "/third-party-licenses.json" ||
    (pathname.startsWith("/assets/") && pathname !== "/assets/")
  ) {
    return pathname.slice(1);
  }
  return undefined;
}

function browserAssetHeaders(
  extension: string,
  cache: boolean,
  webSocketOrigin: string,
) {
  return {
    "cache-control": cache ? "public, max-age=31536000, immutable" : "no-store",
    "content-security-policy": `default-src 'self'; base-uri 'none'; connect-src 'self' ${webSocketOrigin}; form-action 'none'; frame-ancestors 'none'; img-src 'self' data:; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'`,
    "content-type": contentTypes[extension] ?? "application/octet-stream",
    "x-content-type-options": "nosniff",
  };
}

function isMissingAsset(error: unknown) {
  return (
    isMissingPath(error) ||
    (isFileSystemError(error) && error.code === "EISDIR")
  );
}

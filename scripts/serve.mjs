#!/usr/bin/env node
/**
 * Local preview server for the landing page.
 *
 *   node scripts/serve.mjs [port]
 *
 * Serves the repository root over HTTP with no dependencies. Intended for
 * development only; GitHub Pages hosts the production site.
 */

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number.parseInt(process.env.PORT ?? process.argv[2] ?? "8080", 10);
const HOST = "127.0.0.1";

const MIME_TYPES = new Map([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".txt", "text/plain; charset=utf-8"],
  [".webmanifest", "application/manifest+json"],
]);

function send(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(body);
}

function resolveRequestPath(requestUrl) {
  const { pathname } = new URL(requestUrl ?? "/", `http://${HOST}`);
  const decoded = decodeURIComponent(pathname);
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  let absolute = path.resolve(ROOT, relative);

  if (absolute !== ROOT && !absolute.startsWith(`${ROOT}${path.sep}`)) {
    return null;
  }
  return absolute;
}

const server = createServer(async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    send(response, 405, "Method not allowed\n");
    return;
  }

  let file;
  try {
    file = resolveRequestPath(request.url);
  } catch {
    send(response, 400, "Bad request\n");
    return;
  }

  if (!file) {
    send(response, 403, "Forbidden\n");
    return;
  }

  let info;
  try {
    info = await stat(file);
  } catch {
    send(response, 404, "Not found\n");
    return;
  }

  if (info.isDirectory()) {
    file = path.join(file, "index.html");
    try {
      info = await stat(file);
    } catch {
      send(response, 404, "Not found\n");
      return;
    }
  }

  if (!info.isFile()) {
    send(response, 404, "Not found\n");
    return;
  }

  response.writeHead(200, {
    "Content-Type":
      MIME_TYPES.get(path.extname(file).toLowerCase()) ??
      "application/octet-stream",
    "Content-Length": info.size,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });

  if (request.method === "HEAD") {
    response.end();
    return;
  }

  const stream = createReadStream(file);
  stream.on("error", () => response.destroy());
  stream.pipe(response);
});

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`Invalid port: ${process.argv[2] ?? process.env.PORT}`);
  process.exit(1);
}

server.listen(PORT, HOST, () => {
  console.log(`
  media cat site
  http://${HOST}:${PORT}

  install command:
  npm i -g mediacat
`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}

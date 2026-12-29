import { readFileSync } from "node:fs";
import { createServer, request, type IncomingHttpHeaders } from "node:http";
import { validHostname } from "./hostname.js";

function headers(input: IncomingHttpHeaders) {
  const result = { ...input };
  for (const key of [
    "connection",
    "keep-alive",
    "proxy-authorization",
    "proxy-authenticate",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    ...(input.connection ?? "").toLowerCase().split(","),
  ]) {
    delete result[key.trim()];
  }
  return result;
}

function destination(host: string) {
  if (!validHostname(host) || host.length > 243) return;
  const read = (file: string) =>
    JSON.parse(readFileSync("/var/lib/alchemy-nix/" + file, "utf8"));
  try {
    const { name } = read(".route-" + host);
    if (typeof name !== "string" || !/^[a-z][a-z0-9-]{0,21}$/.test(name))
      return;
    const port = read(name)[0]?.port;
    if (Number.isInteger(port) && port >= 1024 && port <= 65535) return port;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

const listen = Number(process.env.PORT);
createServer((req, res) => {
  const host = (req.headers.host ?? "").toLowerCase().replace(/:[0-9]+$/, "");
  let port;
  try {
    port = destination(host);
  } catch {
    res.writeHead(503).end();
    return;
  }
  if (!port || port === listen || !req.url?.startsWith("/")) {
    res.writeHead(404).end();
    return;
  }
  const upstream = request(
    {
      hostname: "127.0.0.1",
      port,
      method: req.method,
      path: req.url,
      headers: { ...headers(req.headers), host },
      agent: false,
    },
    (response) => {
      res.writeHead(response.statusCode ?? 502, headers(response.headers));
      response.on("error", () => res.destroy()).pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502).end();
    else res.destroy();
  });
  res.on("close", () => upstream.destroy());
  req.on("error", () => upstream.destroy()).pipe(upstream);
}).listen(listen, "127.0.0.1");

import index from "./index.html";

function readFlag(name: string, fallback: string): string {
  const args = Bun.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === name && i + 1 < args.length) return args[i + 1];
    if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1);
  }
  return fallback;
}

const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

const host = readFlag("--host", "127.0.0.1");
if (host.toLowerCase() !== "127.0.0.1" && host.toLowerCase() !== "localhost") {
  console.error(`Invalid --host (must be 127.0.0.1 or localhost): ${host}`);
  process.exit(1);
}

const rawPort = readFlag("--port", "5173");
const port = Number(rawPort);
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error(`Invalid --port: ${rawPort}`);
  process.exit(1);
}

const rawApiOrigin = process.env.CODEMETRO_API_URL || "http://127.0.0.1:8787";
let apiOrigin: string;
try {
  const parsed = new URL(rawApiOrigin);
  if (parsed.protocol !== "http:" || !LOCAL_HOST_RE.test(parsed.host)) {
    throw new Error("Non-local API origin");
  }
  apiOrigin = parsed.origin;
} catch {
  console.error(`Invalid CODEMETRO_API_URL (must be localhost HTTP): ${rawApiOrigin}`);
  process.exit(1);
}

async function proxyApi(req: Request): Promise<Response> {
  const reqHost = (req.headers.get("host") || "").trim();
  if (!reqHost || !LOCAL_HOST_RE.test(reqHost)) {
    return new Response(JSON.stringify({ detail: "Untrusted Host header" }), {
      status: 403,
      headers: { "content-type": "application/json" },
    });
  }
  const url = new URL(req.url);
  const target = new URL(`${url.pathname}${url.search}`, apiOrigin);
  const headers = new Headers(req.headers);
  headers.delete("host");
  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
      redirect: "manual",
    });
    const resHeaders = new Headers(upstream.headers);
    resHeaders.delete("transfer-encoding");
    resHeaders.delete("connection");
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: resHeaders,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Upstream API unreachable";
    return new Response(JSON.stringify({ detail: message }), {
      status: 502,
      headers: { "content-type": "application/json" },
    });
  }
}

const server = Bun.serve({
  hostname: host,
  port,
  development: true,
  idleTimeout: 120,
  routes: {
    "/api/*": proxyApi,
    "/*": index,
  },
});

console.log(`CodeMetro UI dev server listening on ${server.url}`);

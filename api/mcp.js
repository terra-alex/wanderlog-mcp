// MCP endpoint. Serves 2026-07-28 clients (server/discover, per-request _meta) and 2025-era
// clients (initialize) statelessly from one per-request factory; each request runs as the
// Wanderlog user sealed inside its bearer token.
import { toWebRequest } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { baseUrl, cors, unseal } from "../lib/auth.js";
import { adaptJsonRpcBody } from "../lib/openai-compat.js";
import { UA } from "../lib/wanderlog-login.js";
import { normalizeCookie } from "../dist/config.js";
import { RestClient } from "../dist/transport/rest.js";
import { ShareDBPool } from "../dist/transport/sharedb.js";
import { TripCache } from "../dist/cache/trip-cache.js";
import { buildServer } from "../dist/server.js";

export default async function handler(req, res) {
  if (cors(req, res)) return;
  res.on("finish", () => {
    if (res.statusCode >= 400)
      console.log(
        `mcp ${res.statusCode} ${req.body?.method ?? req.headers["mcp-method"] ?? "?"} proto=${req.headers["mcp-protocol-version"] ?? "-"}`,
      );
  });

  const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  const tok = bearer && unseal("access", bearer);
  const challenge = (error) => {
    res.setHeader(
      "WWW-Authenticate",
      `Bearer resource_metadata="${baseUrl(req)}/.well-known/oauth-protected-resource"${error ? `, error="${error}"` : ""}`,
    );
    return res.status(401).json({ error: error ?? "unauthorized" });
  };
  if (!tok) return challenge(bearer ? "invalid_token" : null);

  // ponytail: fresh clients per request rather than sharing WebSockets across frozen serverless invocations.
  const config = {
    cookieHeader: normalizeCookie(tok.sid),
    baseUrl: "https://wanderlog.com",
    wsBaseUrl: "wss://wanderlog.com",
    userAgent: UA,
  };
  const rest = new RestClient(config);
  const pool = new ShareDBPool(config);
  // A logged-out Wanderlog session reads as an empty anonymous account, so check it and send the app back to sign-in.
  const me = await rest.getUser().catch(() => null);
  if (me?.id !== tok.uid) return challenge("invalid_token");
  const ctx = {
    config,
    rest,
    pool,
    tripCache: new TripCache(rest, pool),
    userId: tok.uid,
    authenticated: true,
  };

  try {
    const mcp = createMcpHandler(() => buildServer(ctx), { responseMode: "json" });
    const response = await mcp.fetch(await toWebRequest(req, req.body));
    let body = await response.text();
    const type = response.headers.get("content-type") ?? "";
    if (type.includes("application/json") || type.includes("text/event-stream"))
      body = adaptJsonRpcBody(body);
    res.statusCode = response.status;
    response.headers.forEach((value, name) => {
      if (name !== "content-length" && name !== "content-encoding") res.setHeader(name, value);
    });
    res.end(body);
  } finally {
    pool.closeAll();
  }
}

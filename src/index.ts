#!/usr/bin/env node
import type { AppContext } from "./context.ts";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createContext } from "./context.js";
import { WanderlogError } from "./errors.js";
import { buildServer } from "./server.js";

async function main() {
  let ctx: AppContext;
  try {
    ctx = createContext();
  } catch (err) {
    const msg = err instanceof WanderlogError ? err.toUserMessage() : (err as Error).message;
    process.stderr.write(`[wanderdog] startup failed: ${msg}\n`);
    process.exit(1);
  }

  try {
    const user = await ctx.rest.getUser();
    ctx.userId = user.id;
    ctx.authenticated = true;
    process.stderr.write(`[wanderdog] authenticated as ${user.username} (${user.id})\n`);
  } catch (err) {
    const msg = err instanceof WanderlogError ? err.toUserMessage() : (err as Error).message;
    process.stderr.write(
      `[wanderdog] auth probe failed: ${msg}\n` +
        `[wanderdog] server will start but all tools will require valid credentials\n`,
    );
  }

  // serveStdio answers 2026-07-28 clients and 2025-era (initialize) clients from the same factory.
  const stdio = serveStdio(() => buildServer(ctx));

  const shutdown = async (signal: string) => {
    process.stderr.write(`[wanderdog] ${signal} received, shutting down\n`);
    ctx.pool.closeAll();
    await stdio.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  process.stderr.write("[wanderdog] ready (stdio)\n");
}

main().catch((err) => {
  process.stderr.write(`[wanderdog] fatal: ${(err as Error).stack ?? err}\n`);
  process.exit(1);
});

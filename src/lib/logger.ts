import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import pino from "pino";
import { env } from "../config/env";

const reqStore = new AsyncLocalStorage<{ reqId: string }>();

/** Binds a correlation `reqId` for the lifetime of an Express request's async call tree. */
export function runWithReqId<T>(reqId: string, fn: () => T): T {
  return reqStore.run({ reqId }, fn);
}

// Pretty logs only for a developer's terminal. pino-pretty runs as a worker
// transport, which serverless bundles (e.g. Vercel) can't load, so anywhere
// else we log plain JSON.
function prettyTransport() {
  if (env.isProd || process.env.VERCEL || !process.stdout.isTTY) return undefined;
  try {
    require.resolve("pino-pretty");
  } catch {
    return undefined;
  }
  return { target: "pino-pretty", options: { colorize: true, translateTime: "HH:MM:ss" } };
}

function buildStreams() {
  if (!env.ENABLE_FILE_LOGS || process.env.VERCEL) return undefined;
  try {
    const logDir = path.join(process.cwd(), "logs");
    fs.mkdirSync(logDir, { recursive: true });
    return pino.multistream([
      { stream: process.stdout },
      { stream: pino.destination({ dest: path.join(logDir, "app.log"), sync: false }) },
    ]);
  } catch {
    return undefined;
  }
}

export const logger = pino(
  {
    level: env.isProd ? "info" : "debug",
    mixin() {
      const store = reqStore.getStore();
      return store ? { reqId: store.reqId } : {};
    },
    // Never log raw student messages, credentials, secrets, or tokens.
    redact: [
      "req.headers.authorization",
      "req.headers.cookie",
      "req.headers['x-workspace']",
      "password",
      "*.password",
      "*.mfaCode",
      "*.phone",
      "*.email",
      "*.secret",
      "*.token",
    ],
    transport: env.ENABLE_FILE_LOGS ? undefined : prettyTransport(),
  },
  buildStreams(),
);

// Status: Active. Усі локальні лейни одного worktree отримують ту саму адресу.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

export function sessionPorts(root: string, env: NodeJS.ProcessEnv) {
  const file = resolve(root, ".sergeant-session.json");
  const session: {
    tree: string;
    preview: number;
    db: number;
    api: number;
  } | null = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
  if (session && resolve(session.tree) !== resolve(root)) {
    throw new Error("Session belongs to a different worktree");
  }
  const port = Number(env["PW_PORT"] ?? session?.preview ?? 4173);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("Invalid PW_PORT");
  }
  const url = "http://127.0.0.1:" + port;
  return { port, url, session };
}

const root = resolve(import.meta.dirname, "../..");
const { port, url, session } = sessionPorts(root, process.env);
export const previewPort = port;
export const previewURL = url;

// Smoke створює акаунти та запускає міграції. У виділеному дереві
// дозволено лише його власний локальний PostgreSQL.
export function configureSmoke() {
  if (!session || process.env["PW_SKIP_WEBSERVER"]) return;
  const local = parseEnv(
    readFileSync(resolve(root, "apps/server/.env"), "utf8"),
  );
  const db = new URL(local["DATABASE_URL"] ?? "");
  if (
    db.hostname !== "127.0.0.1" ||
    db.port !== String(session.db) ||
    db.protocol !== "postgresql:" ||
    db.pathname !== "/hub" ||
    db.search ||
    db.hash ||
    !Number.isInteger(session.api) ||
    session.api !== session.db - 2
  ) {
    throw new Error("Unexpected session database or API");
  }
  const api = "http://127.0.0.1:" + session.api;
  delete process.env["DATABASE_URL_POOL"];
  Object.assign(process.env, {
    DATABASE_URL: db.href,
    MIGRATE_DATABASE_URL: db.href,
    PORT: String(session.api),
    VITE_API_BASE_URL: api,
    BETTER_AUTH_URL: api,
    ALLOWED_ORIGINS: url,
    SERGEANT_SMOKE_ISOLATED: "1",
  });
}

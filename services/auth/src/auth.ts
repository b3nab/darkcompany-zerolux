import { Database } from "bun:sqlite";
import { timingSafeEqual } from "node:crypto";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { createKyselyAdapter } from "@better-auth/kysely-adapter";
import { getMigrations } from "better-auth/db/migration";
import { bearer } from "better-auth/plugins";
import { Pool } from "pg";
import { authOrigin, parseConfig, type AuthConfig } from "./config.ts";

export const CONTROL_HEADER = "x-zerolux-auth-service";
export const ENROLL_HEADER = "x-zerolux-auth-enroll";
const forwardedHeaders = [
  "authorization",
  "cookie",
  "content-type",
  "origin",
  "referer",
  "user-agent",
  "sec-fetch-site",
  "sec-fetch-mode",
  "sec-fetch-dest",
  "x-zerolux-client-ip",
];
/** How long a sign-in lasts unused, in seconds: 400 days, the longest a cookie may last. */
const SIGNED_IN = 60 * 60 * 24 * 400;
const routes = new Map([
  ["/api/auth/sign-up/email", "POST"],
  ["/api/auth/sign-in/email", "POST"],
  ["/api/auth/sign-out", "POST"],
  ["/api/auth/get-session", "GET"],
  ["/api/auth/list-sessions", "GET"],
  ["/api/auth/revoke-session", "POST"],
  ["/api/auth/revoke-sessions", "POST"],
  ["/api/auth/revoke-other-sessions", "POST"],
  ["/api/auth/change-password", "POST"],
]);

function json(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function matches(actual: string | null, expected: string) {
  if (!actual) return false;
  const a = Buffer.from(actual),
    b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A bearer request cannot downgrade to another identity in its browser cookies. */
function credentials(input: Headers) {
  const headers = new Headers();
  for (const name of forwardedHeaders) {
    const value = input.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (headers.has("authorization")) headers.delete("cookie");
  return headers;
}

/** The kernel holds its database lease throughout migration and this service's lifetime. */
export async function createAuth(input: AuthConfig) {
  const config = parseConfig(input);
  const database =
    config.database.kind === "sqlite"
      ? new Database(config.database.path, { create: true, strict: true })
      : new Pool({
          connectionString: config.database.url,
          max: 4,
          connectionTimeoutMillis: 5_000,
        });
  // The origins of the networks of the kernel's computer, as the kernel says them now.
  const network: string[] = [];
  const trusted = () => [...config.trusted_origins, ...network];
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    if (database instanceof Database) database.close();
    else await database.end();
  };
  const options = {
    appName: "ZeroLux",
    baseURL: config.base_url,
    basePath: "/api/auth",
    // Read at each request: the kernel's computer changes networks while this runs.
    trustedOrigins: () => trusted(),
    secret: config.secret,
    database,
    user: { modelName: "auth_user" },
    account: { modelName: "auth_account" },
    verification: { modelName: "auth_verification" },
    session: {
      modelName: "auth_session",
      // A sign-in lasts until its person signs out, or signs that device out: renewed as
      // the device is used, for as long as a browser keeps a cookie at most.
      expiresIn: SIGNED_IN,
      updateAge: 60 * 60 * 24,
      // Nothing asks for a recent sign-in: the devices are listed for whoever is signed in.
      freshAge: 0,
      cookieCache: { enabled: false },
    },
    // A password is its person's to choose: any that is not empty, however long.
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 1,
      maxPasswordLength: Number.MAX_SAFE_INTEGER,
    },
    plugins: [bearer({ requireSignature: true })],
    advanced: {
      cookiePrefix: `zerolux-${config.instance_id}`,
      useSecureCookies: config.base_url.startsWith("https:"),
      database: { generateId: "uuid" },
      ipAddress: { ipAddressHeaders: ["x-zerolux-client-ip"] },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      modelName: "auth_rate_limit",
    },
    // Do not send library diagnostics (which may include credentials) to stdout or logs.
    logger: { disabled: true },
    telemetry: { enabled: false },
  } satisfies BetterAuthOptions;
  try {
    if (database instanceof Database) {
      database.exec(
        "PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;",
      );
    }
    // The library plans migrations but does not transaction-wrap their DDL. Use its
    // public adapter and pass the transaction back to the same migration API. The
    // kernel's database lease serializes startup; failed DDL leaves no partial schema.
    const { kysely, databaseType } = await createKyselyAdapter(options);
    if (!kysely || !databaseType) throw new Error("Unsupported auth database");
    await kysely.transaction().execute(async (transaction) => {
      const migration = await getMigrations({
        ...options,
        database: { db: transaction, type: databaseType },
      });
      if (migration.schemaProblems.length || migration.unsafeChanges.length)
        throw new Error("Unsupported authentication schema");
      await migration.runMigrations();
    });
    const auth = betterAuth(options);
    await auth.$context;
    return {
      close,
      async fetch(request: Request): Promise<Response> {
        if (!matches(request.headers.get(CONTROL_HEADER), config.control_token))
          return json({ error: "Unauthorized" }, 401);
        const origin = request.headers.get("origin");
        if (
          origin !== null &&
          origin !== config.base_url &&
          !trusted().includes(origin)
        )
          return json({ error: "Untrusted authentication origin" }, 403);
        const path = new URL(request.url).pathname;
        if (path === "/internal/health" && request.method === "GET")
          return json({ version: 1, instance_id: config.instance_id });
        // The origins of the networks the kernel's computer is on now, in place of those
        // it said before.
        if (path === "/internal/origins" && request.method === "PUT") {
          const said: unknown = await request.json().catch(() => undefined);
          const origins = (said as { origins?: unknown } | undefined)?.origins;
          if (
            !Array.isArray(origins) ||
            origins.some((one) => typeof one !== "string")
          )
            return json({ error: "Invalid origins" }, 400);
          try {
            const next = (origins as string[]).map((one) => authOrigin(one));
            network.splice(0, network.length, ...new Set(next));
          } catch {
            return json({ error: "Invalid origins" }, 400);
          }
          return json({ origins: network.length });
        }
        const headers = credentials(request.headers);
        const authorization = headers.get("authorization");
        if (authorization && !/^Bearer [^\s,]+$/i.test(authorization))
          return json({ error: "Invalid authorization" }, 401);
        try {
          if (path === "/internal/accounts" && request.method === "GET") {
            const context = await auth.$context;
            return json({
              exists: (await context.internalAdapter.countTotalUsers()) > 0,
            });
          }
          if (path === "/internal/session" && request.method === "GET") {
            const found = await auth.api.getSession({
              headers,
              query: { disableCookieCache: true, disableRefresh: true },
            });
            return json(
              found
                ? {
                    subject: found.user.id,
                    session_id: found.session.id,
                    expires_at: found.session.expiresAt.getTime(),
                    name: found.user.name,
                    email: found.user.email,
                  }
                : null,
            );
          }
          const method = routes.get(path);
          if (!method)
            return json({ error: "Unknown authentication endpoint" }, 404);
          if (request.method !== method)
            return json({ error: "Method not allowed" }, 405);
          if (
            path === "/api/auth/sign-up/email" &&
            request.headers.get(ENROLL_HEADER) !== "1"
          )
            return json({ error: "Enrollment is required" }, 403);
          // Reconstruct the public request without trusting forwarded host/proto headers.
          const url = new URL(request.url);
          const body =
            request.method === "GET" ? undefined : await request.arrayBuffer();
          if (body && body.byteLength > 64 * 1024)
            return json({ error: "Authentication request too large" }, 413);
          const response = await auth.handler(
            new Request(
              new URL(url.pathname + url.search, config.base_url).href,
              { method: request.method, headers, body },
            ),
          );
          response.headers.set("cache-control", "no-store");
          return response;
        } catch {
          return json({ error: "Authentication unavailable" }, 503);
        }
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

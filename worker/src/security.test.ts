import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { handlePortal } from "./portal";
import { handleAdminUi } from "./admin-ui";
import { nowSec, signToken, verifyTurnstile } from "./shared";
import type { Env } from "./types";

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;
const SECRET = "portal_test_secret";
const ADMIN = "admin_test_secret";

afterEach(() => vi.unstubAllGlobals());

// ---------- response headers ----------

describe("security headers on every worker response", () => {
  it("sets HSTS, nosniff, and forbids framing", async () => {
    const res = await worker.fetch(new Request("https://api.signaladvise.com/health"), {} as Env, ctx);
    expect(res.headers.get("strict-transport-security")).toMatch(/max-age=\d+/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });

  it("keeps a redirect's Location intact", async () => {
    const res = await worker.fetch(new Request("https://api.signaladvise.com/admin/ui/clients"), {} as Env, ctx);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://api.signaladvise.com/admin/ui/");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
  });
});

// ---------- Turnstile bot check ----------

function stubSiteverify(success: boolean) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push(url);
    if (url.includes("turnstile")) return new Response(JSON.stringify({ success }), { status: 200 });
    return new Response("{}", { status: 200 }); // Resend
  });
  return calls;
}

describe("verifyTurnstile", () => {
  it("passes without calling Cloudflare when no secret is configured", async () => {
    const calls = stubSiteverify(false);
    expect(await verifyTurnstile({} as Env, "", "1.2.3.4")).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it("rejects a missing token once a secret is configured", async () => {
    stubSiteverify(true);
    expect(await verifyTurnstile({ TURNSTILE_SECRET_KEY: "s" } as Env, "", "1.2.3.4")).toBe(false);
  });

  it("follows Cloudflare's verdict for a submitted token", async () => {
    stubSiteverify(false);
    expect(await verifyTurnstile({ TURNSTILE_SECRET_KEY: "s" } as Env, "tok", "1.2.3.4")).toBe(false);
    stubSiteverify(true);
    expect(await verifyTurnstile({ TURNSTILE_SECRET_KEY: "s" } as Env, "tok", "1.2.3.4")).toBe(true);
  });
});

// D1 stand-in that answers rate-limit counts and records every statement.
function fakeDb(rows: { client?: Record<string, unknown>; audit?: Record<string, unknown>; claimChanges?: number } = {}) {
  const runs: string[] = [];
  const stmt = (sql: string) => ({
    bind: () => stmt(sql),
    first: async () => {
      if (sql.includes("COUNT(*)")) return { n: 0 };
      if (sql.includes("FROM clients")) return rows.client ?? null;
      if (sql.includes("audit_requests")) return rows.audit ?? null;
      return null;
    },
    all: async () => ({ results: [] }),
    run: async () => {
      runs.push(sql);
      const claim = sql.includes("uploaded_at IS NULL");
      return { meta: { changes: claim ? (rows.claimChanges ?? 1) : 1, last_row_id: 9 } };
    },
  });
  return { runs, db: { prepare: stmt } };
}

function baseEnv(extra: Record<string, unknown> = {}): Env {
  return {
    PORTAL_SIGNING_SECRET: SECRET, ADMIN_SECRET: ADMIN, RESEND_API_KEY: "re_test",
    SENDER_NAME: "Signal", SENDER_EMAIL: "info@signaladvise.com", REPLY_TO: "info@signaladvise.com",
    AUDIT_UPLOADS: { put: async () => undefined },
    ...extra,
  } as unknown as Env;
}

describe("open forms require the bot check once it is configured", () => {
  it("refuses a free-review request that failed the check", async () => {
    stubSiteverify(false);
    const { db, runs } = fakeDb();
    const fd = new FormData();
    fd.set("first_name", "Pat"); fd.set("company", "Acme"); fd.set("email", "pat@example.com");
    fd.set("cf-turnstile-response", "bad");
    const res = await worker.fetch(
      new Request("https://api.signaladvise.com/audit", { method: "POST", body: fd }),
      baseEnv({ DB: db, TURNSTILE_SECRET_KEY: "s" }), ctx,
    );
    expect(res.status).toBe(403);
    expect(runs.some((s) => s.includes("INSERT INTO audit_requests"))).toBe(false);
  });

  it("refuses a portal signup that failed the check", async () => {
    stubSiteverify(false);
    const { db, runs } = fakeDb();
    const fd = new FormData();
    fd.set("company", "Acme"); fd.set("name", "Pat"); fd.set("email", "pat@example.com");
    const res = await handlePortal(
      new Request("https://api.signaladvise.com/portal/signup", { method: "POST", body: fd }),
      baseEnv({ DB: db, TURNSTILE_SECRET_KEY: "s" }),
    );
    expect(await res.text()).toContain("verify you are not a bot");
    expect(runs.some((s) => s.includes("INSERT INTO clients"))).toBe(false);
  });

  it("does not send a login link when the check fails", async () => {
    const calls = stubSiteverify(false);
    const { db } = fakeDb({ client: { id: 3, company_legal_name: "Acme", portal_session_version: 0 } });
    const fd = new FormData();
    fd.set("email", "pat@example.com");
    await handlePortal(
      new Request("https://api.signaladvise.com/portal/login", { method: "POST", body: fd }),
      baseEnv({ DB: db, TURNSTILE_SECRET_KEY: "s" }),
    );
    expect(calls.some((u) => u.includes("resend"))).toBe(false);
  });

  it("shows the widget on the login page when a site key is set", async () => {
    const res = await handlePortal(
      new Request("https://api.signaladvise.com/portal"),
      baseEnv({ TURNSTILE_SITE_KEY: "0xSITEKEY" }),
    );
    const html = await res.text();
    expect(html).toContain('data-sitekey="0xSITEKEY"');
    expect(html).toContain("challenges.cloudflare.com/turnstile");
  });
});

// ---------- portal sign-out switch ----------

describe("signing a client out of the portal everywhere", () => {
  const client = { id: 3, company_legal_name: "Acme", portal_session_version: 2 };

  it("accepts a session issued at the current version", async () => {
    const { db } = fakeDb({ client });
    const session = await signToken(SECRET, { cid: 3, typ: "s", v: 2, exp: nowSec() + 3600 });
    const res = await handlePortal(
      new Request("https://api.signaladvise.com/portal/dashboard", { headers: { cookie: `sa_portal=${session}` } }),
      baseEnv({ DB: db }),
    );
    expect(res.status).toBe(200);
  });

  it("rejects a session issued before the client was signed out", async () => {
    const { db } = fakeDb({ client });
    const session = await signToken(SECRET, { cid: 3, typ: "s", v: 1, exp: nowSec() + 3600 });
    const res = await handlePortal(
      new Request("https://api.signaladvise.com/portal/dashboard", { headers: { cookie: `sa_portal=${session}` } }),
      baseEnv({ DB: db }),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://api.signaladvise.com/portal");
  });

  it("rejects a login link sent before the client was signed out", async () => {
    const { db } = fakeDb({ client });
    const magic = await signToken(SECRET, { cid: 3, typ: "ml", v: 1, exp: nowSec() + 900 });
    const res = await handlePortal(
      new Request(`https://api.signaladvise.com/portal/auth?t=${encodeURIComponent(magic)}`),
      baseEnv({ DB: db }),
    );
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("bumps the client's session version from the admin UI", async () => {
    const { db, runs } = fakeDb({ client });
    const admin = await signToken(ADMIN, { adm: true, exp: nowSec() + 3600 });
    const res = await handleAdminUi(
      new Request("https://api.signaladvise.com/admin/ui/clients/3/portal-signout", {
        method: "POST", headers: { cookie: `sa_admin=${admin}` },
      }),
      baseEnv({ DB: db }),
    );
    expect(res.status).toBe(302);
    expect(runs.some((s) => s.includes("portal_session_version = portal_session_version + 1"))).toBe(true);
  });
});

// ---------- upload hardening ----------

describe("upload link", () => {
  const audit = {
    id: 5, first_name: "Pat", company: "Acme", email: "pat@example.com",
    upload_token: "b".repeat(32), uploaded_at: null, r2_key: null, created_at: nowSec(),
  };
  const url = `https://api.signaladvise.com/upload/${"b".repeat(32)}`;
  function post(name: string) {
    const fd = new FormData();
    fd.set("file", new File(["data"], name, { type: "application/pdf" }));
    return new Request(url, { method: "POST", body: fd });
  }

  it("refuses a second upload that raced past the first check", async () => {
    stubSiteverify(true);
    const { db } = fakeDb({ audit, claimChanges: 0 });
    const res = await worker.fetch(post("bill.pdf"), baseEnv({ DB: db }), ctx);
    expect(res.status).toBe(409);
  });

  it("refuses file types the form does not offer", async () => {
    stubSiteverify(true);
    const { db, runs } = fakeDb({ audit });
    const res = await worker.fetch(post("page.html"), baseEnv({ DB: db }), ctx);
    expect(res.status).toBe(415);
    expect(runs.some((s) => s.includes("UPDATE audit_requests"))).toBe(false);
  });

  it("accepts an allowed type", async () => {
    stubSiteverify(true);
    const { db } = fakeDb({ audit });
    const res = await worker.fetch(post("Bill.PDF"), baseEnv({ DB: db }), ctx);
    expect(res.status).toBe(200);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { handlePortal } from "./portal";
import { hashPassword, nowSec, signToken, verifyPassword } from "./shared";
import type { Env } from "./types";

const SECRET = "portal_test_secret";
const HOST = "https://api.signaladvise.com";

afterEach(() => vi.unstubAllGlobals());

describe("password hashing", () => {
  it("verifies the right password and rejects a wrong one", async () => {
    const stored = await hashPassword("correct horse battery");
    expect(stored).toMatch(/^pbkdf2-sha256\$\d+\$/);
    expect(await verifyPassword("correct horse battery", stored)).toBe(true);
    expect(await verifyPassword("correct horse batterz", stored)).toBe(false);
  });

  it("salts every hash, so the same password never stores the same way twice", async () => {
    expect(await hashPassword("same password here")).not.toBe(await hashPassword("same password here"));
  });

  it("rejects a malformed stored value instead of throwing", async () => {
    expect(await verifyPassword("anything", "not-a-hash")).toBe(false);
    expect(await verifyPassword("anything", "")).toBe(false);
  });
});

// D1 stand-in: one client, a failure counter for rate limiting, and a log of
// every write with its bound values.
function fakeDb(opts: { hash?: string | null; recentFails?: number; version?: number } = {}) {
  const writes: Array<{ sql: string; args: unknown[] }> = [];
  const client = {
    id: 3, company_legal_name: "Acme", email: "pat@example.com",
    portal_session_version: opts.version ?? 0, portal_password_hash: opts.hash ?? null,
  };
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async () => {
      if (sql.includes("COUNT(*)")) return { n: sql.includes("portal_pw_fail") ? (opts.recentFails ?? 0) : 0 };
      if (sql.includes("FROM clients")) {
        if (sql.includes("lower(email)") && args[0] !== client.email) return null;
        return client;
      }
      return null;
    },
    all: async () => ({ results: [] }),
    run: async () => { writes.push({ sql, args }); return { meta: { changes: 1 } }; },
  });
  return { writes, db: { prepare: (sql: string) => stmt(sql) } };
}

function env(db: unknown): Env {
  return {
    PORTAL_SIGNING_SECRET: SECRET, ADMIN_SECRET: "admin", RESEND_API_KEY: "re_test",
    SENDER_NAME: "Signal", SENDER_EMAIL: "info@signaladvise.com", REPLY_TO: "info@signaladvise.com",
    DB: db,
  } as unknown as Env;
}

function post(path: string, fields: Record<string, string>, cookie?: string): Request {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return new Request(`${HOST}${path}`, { method: "POST", body: fd, headers: cookie ? { cookie } : {} });
}

describe("signing in with a password", () => {
  it("starts a session for the right email and password", async () => {
    const { db } = fakeDb({ hash: await hashPassword("a long enough pw"), version: 2 });
    const res = await handlePortal(post("/portal/login", { email: "Pat@Example.com", password: "a long enough pw" }), env(db));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`${HOST}/portal/dashboard`);
    expect(res.headers.get("set-cookie")).toMatch(/^sa_portal=/);
  });

  it("refuses a wrong password with a message that does not reveal the account exists", async () => {
    const { db, writes } = fakeDb({ hash: await hashPassword("a long enough pw") });
    const res = await handlePortal(post("/portal/login", { email: "pat@example.com", password: "wrong password!" }), env(db));
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.text()).toContain("Email or password is incorrect");
    expect(writes.some((w) => w.sql.includes("login_attempts") && w.sql.includes("portal_pw_fail"))).toBe(true);
  });

  it("gives the same answer for an unknown email", async () => {
    const { db } = fakeDb({ hash: await hashPassword("a long enough pw") });
    const res = await handlePortal(post("/portal/login", { email: "nobody@example.com", password: "a long enough pw" }), env(db));
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.text()).toContain("Email or password is incorrect");
  });

  it("will not sign in a client who has not set a password yet", async () => {
    const { db } = fakeDb({ hash: null });
    const res = await handlePortal(post("/portal/login", { email: "pat@example.com", password: "" }), env(db));
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("stops checking passwords after 5 failures from one address in 15 minutes", async () => {
    const { db } = fakeDb({ hash: await hashPassword("a long enough pw"), recentFails: 5 });
    const res = await handlePortal(post("/portal/login", { email: "pat@example.com", password: "a long enough pw" }), env(db));
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.text()).toContain("Too many attempts");
  });
});

describe("emailed sign-in link", () => {
  it("still sends a link from the link page, for first sign-in or a forgotten password", async () => {
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body)).to); return new Response("{}"); });
    const { db } = fakeDb();
    await handlePortal(post("/portal/link", { email: "pat@example.com" }), env(db));
    expect(sent).toEqual(["pat@example.com"]);
  });

  it("sends a client with no password to set one after the link", async () => {
    const { db } = fakeDb({ hash: null });
    const magic = await signToken(SECRET, { cid: 3, typ: "ml", v: 0, exp: nowSec() + 900 });
    const res = await handlePortal(new Request(`${HOST}/portal/auth?t=${encodeURIComponent(magic)}`), env(db));
    expect(res.headers.get("location")).toBe(`${HOST}/portal/password`);
    expect(res.headers.get("set-cookie")).toMatch(/^sa_portal=/);
  });

  it("sends a client who already has a password to the dashboard", async () => {
    const { db } = fakeDb({ hash: await hashPassword("a long enough pw") });
    const magic = await signToken(SECRET, { cid: 3, typ: "ml", v: 0, exp: nowSec() + 900 });
    const res = await handlePortal(new Request(`${HOST}/portal/auth?t=${encodeURIComponent(magic)}`), env(db));
    expect(res.headers.get("location")).toBe(`${HOST}/portal/dashboard`);
  });
});

describe("setting a password", () => {
  async function session(v = 0) {
    return `sa_portal=${await signToken(SECRET, { cid: 3, typ: "s", v, exp: nowSec() + 3600 })}`;
  }

  it("requires a signed-in session", async () => {
    const { db } = fakeDb();
    const res = await handlePortal(new Request(`${HOST}/portal/password`), env(db));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`${HOST}/portal`);
  });

  it("rejects a password shorter than 10 characters", async () => {
    const { db, writes } = fakeDb();
    const res = await handlePortal(post("/portal/password", { password: "short", confirm: "short" }, await session()), env(db));
    expect(await res.text()).toContain("at least 10 characters");
    expect(writes.some((w) => w.sql.includes("portal_password_hash"))).toBe(false);
  });

  it("rejects a confirmation that does not match", async () => {
    const { db, writes } = fakeDb();
    const res = await handlePortal(post("/portal/password", { password: "a long enough pw", confirm: "a long enough pX" }, await session()), env(db));
    expect(await res.text()).toContain("do not match");
    expect(writes.some((w) => w.sql.includes("portal_password_hash"))).toBe(false);
  });

  it("stores only a hash, signs out other devices, and keeps this one signed in", async () => {
    const { db, writes } = fakeDb({ version: 4 });
    const res = await handlePortal(post("/portal/password", { password: "a long enough pw", confirm: "a long enough pw" }, await session(4)), env(db));
    const w = writes.find((x) => x.sql.includes("portal_password_hash"))!;
    expect(w).toBeDefined();
    expect(w.sql).toContain("portal_session_version = portal_session_version + 1");
    const stored = String(w.args[0]);
    expect(stored).not.toContain("a long enough pw");
    expect(await verifyPassword("a long enough pw", stored)).toBe(true);
    expect(res.headers.get("location")).toBe(`${HOST}/portal/dashboard`);
    expect(res.headers.get("set-cookie")).toMatch(/^sa_portal=/);
  });
});

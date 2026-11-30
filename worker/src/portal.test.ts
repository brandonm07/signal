import { describe, expect, it } from "vitest";
import { handlePortal } from "./portal";
import { nowSec, signToken } from "./shared";
import type { Env } from "./types";

const SECRET = "portal_test_secret";
// The paths exercised here reject or redirect before touching D1.
const env = { PORTAL_SIGNING_SECRET: SECRET, ADMIN_SECRET: "admin_test_secret" } as unknown as Env;

function get(path: string, cookie?: string): Request {
  return new Request(`https://api.signaladvise.com${path}`, {
    headers: cookie ? { cookie } : {},
  });
}

describe("portal tokens", () => {
  it("exchanges a magic-link token for a session cookie", async () => {
    const magic = await signToken(SECRET, { cid: 3, typ: "ml", v: 0, exp: nowSec() + 900 });
    const db = { prepare: () => ({ bind: () => ({ first: async () => ({ portal_session_version: 0 }) }) }) };
    const res = await handlePortal(get(`/portal/auth?t=${encodeURIComponent(magic)}`), { ...env, DB: db } as unknown as Env);
    expect(res.status).toBe(302);
    expect(res.headers.get("set-cookie")).toMatch(/^sa_portal=/);
  });

  it("refuses to turn a session token into a fresh session", async () => {
    const session = await signToken(SECRET, { cid: 3, typ: "s", exp: nowSec() + 3600 });
    const res = await handlePortal(get(`/portal/auth?t=${encodeURIComponent(session)}`), env);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("refuses an untyped token minted before token types existed", async () => {
    const legacy = await signToken(SECRET, { cid: 3, exp: nowSec() + 3600 });
    const res = await handlePortal(get(`/portal/auth?t=${encodeURIComponent(legacy)}`), env);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("does not accept a magic-link token as a session cookie", async () => {
    const magic = await signToken(SECRET, { cid: 3, typ: "ml", exp: nowSec() + 900 });
    const res = await handlePortal(get("/portal/dashboard", `sa_portal=${magic}`), env);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://api.signaladvise.com/portal");
  });

  it("only logs out on POST, so a link cannot sign a client out", async () => {
    const res = await handlePortal(get("/portal/logout"), env);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

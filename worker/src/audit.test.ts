import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { signToken, nowSec } from "./shared";
import type { Env } from "./types";

const ADMIN = "admin_test_secret";

// Minimal D1 + R2 stand-ins: one audit request row, one stored bill.
function fakeEnv() {
  const row = {
    id: 5, first_name: "Pat", company: "Acme", email: "pat@example.com",
    upload_token: "b".repeat(32), uploaded_at: null as number | null,
    r2_key: "audit-5/1-bill.pdf", uploaded_filename: "bill.pdf", created_at: nowSec(),
  };
  const stmt = (sql: string) => ({
    bind: () => stmt(sql),
    first: async () => (sql.includes("COUNT(*)") ? { n: 0 } : sql.includes("audit_requests") ? row : null),
    run: async () => {
      if (sql.includes("UPDATE audit_requests")) row.uploaded_at = nowSec();
      return { meta: { changes: 1, last_row_id: 5 } };
    },
  });
  return {
    ADMIN_SECRET: ADMIN,
    RESEND_API_KEY: "re_test",
    SENDER_NAME: "Signal", SENDER_EMAIL: "info@signaladvise.com", REPLY_TO: "info@signaladvise.com",
    DB: { prepare: stmt },
    AUDIT_UPLOADS: {
      put: async () => undefined,
      get: async () => ({ body: "PDFDATA", httpMetadata: { contentType: "application/pdf" } }),
    },
  } as unknown as Env;
}

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;

function captureEmails() {
  const sent: Array<{ to: string; text: string }> = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    sent.push({ to: body.to, text: body.text });
    return new Response("{}", { status: 200 });
  });
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

describe("audit intake with a bill attached", () => {
  it("does not send the prospect an upload link that is already used up", async () => {
    const sent = captureEmails();
    const fd = new FormData();
    fd.set("first_name", "Pat");
    fd.set("company", "Acme");
    fd.set("email", "pat@example.com");
    fd.set("file", new File(["%PDF"], "bill.pdf", { type: "application/pdf" }));
    const res = await worker.fetch(
      new Request("https://api.signaladvise.com/audit", { method: "POST", body: fd }),
      fakeEnv(), ctx,
    );
    expect(res.status).toBe(200);
    const toProspect = sent.find((m) => m.to === "pat@example.com");
    expect(toProspect).toBeDefined();
    expect(toProspect!.text).not.toContain("/upload/");
  });

  it("links the owner to a download page that works in a browser", async () => {
    const sent = captureEmails();
    const fd = new FormData();
    fd.set("first_name", "Pat");
    fd.set("company", "Acme");
    fd.set("email", "pat@example.com");
    fd.set("file", new File(["%PDF"], "bill.pdf", { type: "application/pdf" }));
    await worker.fetch(
      new Request("https://api.signaladvise.com/audit", { method: "POST", body: fd }),
      fakeEnv(), ctx,
    );
    const toOwner = sent.find((m) => m.to !== "pat@example.com");
    expect(toOwner!.text).toContain("https://api.signaladvise.com/admin/ui/audit/5/download");
  });
});

describe("admin UI bill download", () => {
  it("serves the bill as an attachment to a signed-in admin", async () => {
    const session = await signToken(ADMIN, { adm: true, exp: nowSec() + 3600 });
    const res = await worker.fetch(
      new Request("https://api.signaladvise.com/admin/ui/audit/5/download", {
        headers: { cookie: `sa_admin=${session}` },
      }),
      fakeEnv(), ctx,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(await res.text()).toBe("PDFDATA");
  });

  it("sends a visitor without a session to the login page", async () => {
    const res = await worker.fetch(
      new Request("https://api.signaladvise.com/admin/ui/audit/5/download"),
      fakeEnv(), ctx,
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://api.signaladvise.com/admin/ui/");
  });
});

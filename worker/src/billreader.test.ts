import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { handleAdminUi } from "./admin-ui";
import { purgeOldUploads } from "./health";
import { nowSec, signToken } from "./shared";
import type { Env } from "./types";

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;
const URL_ = "https://api.signaladvise.com/bill-reader";

afterEach(() => vi.unstubAllGlobals());

type Row = Record<string, any>;

// Stateful stand-in for the tables the reader touches: rate-limit counts,
// bill_reads rows, and an R2 bucket.
function fakeDb(opts: { ipCount?: number; dayCount?: number } = {}) {
  const runs: Array<{ sql: string; a: unknown[] }> = [];
  const reads: Row[] = [];
  let next = 1;
  const find = (id: unknown) => reads.find((r) => r.id === Number(id));
  const stmt = (sql: string, a: unknown[] = []) => ({
    bind: (...x: unknown[]) => stmt(sql, x),
    first: async () => {
      if (sql.includes("COUNT(*)") && sql.includes("ip = ?1")) return { n: opts.ipCount ?? 0 };
      if (sql.includes("COUNT(*)")) return { n: opts.dayCount ?? 0 };
      if (sql.includes("FROM bill_reads")) return find(a[0]) ?? null;
      return null;
    },
    all: async () => ({ results: sql.includes("FROM bill_reads") ? [...reads].reverse() : [] }),
    run: async () => {
      runs.push({ sql, a });
      let changes = 1;
      if (sql.includes("INSERT INTO bill_reads")) {
        const [name, email, phone, company, filename, size, ip] = a;
        reads.push({ id: next, name, email, phone, company, filename, size, ip, status: "reading", r2_key: null, wants_bid_at: null, created_at: 1796000000 });
        return { meta: { changes: 1, last_row_id: next++ } };
      }
      if (sql.includes("UPDATE bill_reads SET r2_key")) find(a[0])!.r2_key = a[1];
      if (sql.includes("UPDATE bill_reads SET status")) Object.assign(find(a[0])!, { status: a[1], provider: a[2], bill_period: a[3], negotiable_cents: a[4], carrier_fees_cents: a[5], read_json: a[6], error: a[7] });
      if (sql.includes("SET wants_bid_at")) {
        const r = find(a[0]);
        changes = r && !r.wants_bid_at ? 1 : 0;
        if (changes) r!.wants_bid_at = 1796000100;
      }
      return { meta: { changes, last_row_id: 0 } };
    },
  });
  return { runs, reads, db: { prepare: (sql: string) => stmt(sql) } };
}

function fakeBucket() {
  const objects = new Map<string, string>();
  return {
    objects,
    put: async (k: string, v: ArrayBuffer) => { objects.set(k, new TextDecoder().decode(v)); },
    get: async (k: string) => (objects.has(k) ? { body: objects.get(k), httpMetadata: { contentType: "application/pdf" } } : null),
    delete: async (k: string) => { objects.delete(k); },
  };
}

function env(db: unknown, extra: Record<string, unknown> = {}): Env {
  return {
    DB: db, ANTHROPIC_API_KEY: "sk-test", AUDIT_UPLOADS: fakeBucket(),
    PORTAL_SIGNING_SECRET: "portal_test_secret", ADMIN_SECRET: "admin_test_secret", RESEND_API_KEY: "re_test",
    SENDER_NAME: "Signal", SENDER_EMAIL: "info@signaladvise.com", REPLY_TO: "info@signaladvise.com",
    ...extra,
  } as unknown as Env;
}

const CONTACT = { name: "Pat Lee", email: "pat@example.com", phone: "(816) 555-0123", company: "Acme Co" };

function upload(name: string, type: string, bytes = "%PDF-1.4 fake", contact: Record<string, string> = CONTACT) {
  const fd = new FormData();
  fd.set("file", new File([bytes], name, { type }));
  for (const [k, v] of Object.entries(contact)) fd.set(k, v);
  return new Request(URL_, { method: "POST", body: fd, headers: { origin: "https://signaladvise.com", "cf-connecting-ip": "1.2.3.4" } });
}

const READ = {
  is_bill: true,
  provider: "Spectrum Business",
  bill_period: "Nov 2026",
  items: [
    { label: "Business Internet 500", amount_cents: 19999, kind: "service", negotiable: "yes", note: "Base rate." },
    { label: "Regulatory Recovery Fee", amount_cents: 650, kind: "carrier_fee", negotiable: "yes", note: "Carrier's own fee." },
    { label: "Broadcast TV Surcharge", amount_cents: 1225, kind: "carrier_fee", negotiable: "partly", note: "" },
    { label: "State sales tax", amount_cents: 1310, kind: "tax", negotiable: "no", note: "" },
  ],
  total_cents: 23184,
  summary: "Two carrier fees worth pushing on.",
};

// Stub the Anthropic API; record the request so its shape can be checked.
function stubClaude(response: unknown, status = 200) {
  const calls: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify(response), { status });
  });
  return calls;
}
const ok = (data: unknown) => ({ stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify(data) }] });

describe("AI bill reader", () => {
  it("sends a PDF to Claude as a document with a strict JSON schema and returns the read", async () => {
    const calls = stubClaude(ok(READ));
    const { db } = fakeDb();
    const res = await worker.fetch(upload("bill.pdf", "application/pdf"), env(db), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://signaladvise.com");

    const c = calls[0];
    expect(c.url).toBe("https://api.anthropic.com/v1/messages");
    expect(c.headers["anthropic-version"]).toBe("2026-10-21");
    expect(c.headers["x-api-key"]).toBe("sk-test");
    expect(c.headers["anthropic-beta"]).toBe("server-side-fallback-2026-07-01");
    expect(c.body.model).toBe("claude-opus-5-5");
    expect(c.body.fallbacks).toBe("default");
    expect(c.body.output_config.format.type).toBe("json_schema");
    expect(c.body.output_config.effort).toBe("medium");
    expect(c.body).not.toHaveProperty("temperature");
    const block = c.body.messages[0].content[0];
    expect(block.type).toBe("document");
    expect(block.source).toMatchObject({ type: "base64", media_type: "application/pdf" });
    expect(atob(block.source.data)).toBe("%PDF-1.4 fake");
  });

  it("sends a photo as an image block", async () => {
    const calls = stubClaude(ok(READ));
    const { db } = fakeDb();
    await worker.fetch(upload("bill.JPG", "image/jpeg", "jpegbytes"), env(db), ctx);
    expect(calls[0].body.messages[0].content[0]).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/jpeg" } });
  });

  it("recomputes the money totals in integer cents instead of trusting the model", async () => {
    stubClaude(ok({ ...READ, total_cents: 1 }));
    const { db } = fakeDb();
    const res = await worker.fetch(upload("bill.pdf", "application/pdf"), env(db), ctx);
    const body = await res.json() as any;
    expect(body.carrier_fees_cents).toBe(650 + 1225);
    expect(body.negotiable_fees_cents).toBe(650);
    expect(body.taxes_cents).toBe(1310);
    expect(body.items_total_cents).toBe(19999 + 650 + 1225 + 1310);
    expect(body.items).toHaveLength(4);
  });

  it("refuses file types Claude cannot read, without calling it", async () => {
    const calls = stubClaude(ok(READ));
    const { db } = fakeDb();
    const res = await worker.fetch(upload("bill.heic", "image/heic"), env(db), ctx);
    expect(res.status).toBe(415);
    expect(calls).toHaveLength(0);
  });

  it("limits each address to 3 reads an hour", async () => {
    const calls = stubClaude(ok(READ));
    const { db } = fakeDb({ ipCount: 3 });
    const res = await worker.fetch(upload("bill.pdf", "application/pdf"), env(db), ctx);
    expect(res.status).toBe(429);
    expect(calls).toHaveLength(0);
  });

  it("stops for the day after 200 reads site-wide, to cap spend", async () => {
    const calls = stubClaude(ok(READ));
    const { db } = fakeDb({ dayCount: 200 });
    const res = await worker.fetch(upload("bill.pdf", "application/pdf"), env(db), ctx);
    expect(res.status).toBe(503);
    expect(calls).toHaveLength(0);
  });

  it("requires the bot check once it is configured", async () => {
    const calls = stubClaude(ok(READ));
    const { db } = fakeDb();
    const res = await worker.fetch(upload("bill.pdf", "application/pdf"), env(db, { TURNSTILE_SECRET_KEY: "s" }), ctx);
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("says so plainly when Claude declines", async () => {
    stubClaude({ stop_reason: "refusal", content: [] });
    const { db } = fakeDb();
    const res = await worker.fetch(upload("bill.pdf", "application/pdf"), env(db), ctx);
    expect(res.status).toBe(422);
  });

  it("reports an API failure as a retryable error", async () => {
    stubClaude({ type: "error", error: { type: "overloaded_error" } }, 529);
    const { db } = fakeDb();
    const res = await worker.fetch(upload("bill.pdf", "application/pdf"), env(db), ctx);
    expect(res.status).toBe(502);
  });

  it("rejects a reply that does not match the schema", async () => {
    stubClaude(ok({ provider: "x" }));
    const { db } = fakeDb();
    const res = await worker.fetch(upload("bill.pdf", "application/pdf"), env(db), ctx);
    expect(res.status).toBe(502);
  });
});

describe("bill reader: contact details and saved uploads", () => {
  it("requires a name, email, and phone before reading", async () => {
    const calls = stubClaude(ok(READ));
    const { db, reads } = fakeDb();
    for (const missing of ["name", "email", "phone"]) {
      const c: Record<string, string> = { ...CONTACT };
      delete c[missing];
      const res = await worker.fetch(upload("bill.pdf", "application/pdf", "%PDF", c), env(db), ctx);
      expect(res.status).toBe(400);
    }
    const bad = await worker.fetch(upload("bill.pdf", "application/pdf", "%PDF", { ...CONTACT, phone: "12345" }), env(db), ctx);
    expect(bad.status).toBe(400);
    expect(calls).toHaveLength(0);
    expect(reads).toHaveLength(0);
  });

  it("saves who uploaded, the file, and the read, and returns a bid token", async () => {
    stubClaude(ok(READ));
    const { db, reads } = fakeDb();
    const e = env(db);
    const res = await worker.fetch(upload("bill.pdf", "application/pdf"), e, ctx);
    const body = (await res.json()) as any;
    expect(res.status).toBe(200);
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({ name: "Pat Lee", email: "pat@example.com", phone: "(816) 555-0123", company: "Acme Co", status: "read", provider: "Spectrum Business", negotiable_cents: 650 });
    expect((e.AUDIT_UPLOADS as any).objects.get(reads[0].r2_key)).toBe("%PDF-1.4 fake");
    expect(body.read_id).toBe(1);
    expect(typeof body.bid_token).toBe("string");
  });

  it("keeps the upload even when the read fails", async () => {
    stubClaude({ type: "error" }, 529);
    const { db, reads } = fakeDb();
    const res = await worker.fetch(upload("bill.pdf", "application/pdf"), env(db), ctx);
    expect(res.status).toBe(502);
    expect(reads[0]).toMatchObject({ status: "failed", name: "Pat Lee" });
    expect(reads[0].r2_key).toBeTruthy();
  });
});

describe("asking for bids", () => {
  async function readOnce() {
    const sent: Array<{ to: string; subject: string; text: string }> = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (String(url).includes("anthropic")) return new Response(JSON.stringify(ok(READ)));
      sent.push(JSON.parse(String(init.body)));
      return new Response("{}");
    });
    const { db, reads } = fakeDb();
    const e = env(db);
    const body = (await (await worker.fetch(upload("bill.pdf", "application/pdf"), e, ctx)).json()) as any;
    return { e, reads, sent, token: body.bid_token as string };
  }
  const bid = (token: string) => {
    const fd = new FormData();
    fd.set("token", token);
    return new Request(`${URL_}/bid`, { method: "POST", body: fd, headers: { origin: "https://signaladvise.com" } });
  };

  it("marks the upload and emails the owner the contact details, once", async () => {
    const { e, reads, sent, token } = await readOnce();
    const res = await worker.fetch(bid(token), e, ctx);
    expect(res.status).toBe(200);
    expect(reads[0].wants_bid_at).toBeTruthy();
    const mail = sent.filter((m) => m.subject.includes("bid"));
    expect(mail).toHaveLength(1);
    expect(mail[0].text).toContain("Pat Lee");
    expect(mail[0].text).toContain("(816) 555-0123");
    expect(mail[0].text).toContain("$6.50");
    await worker.fetch(bid(token), e, ctx); // a second tap does not email again
    expect(sent.filter((m) => m.subject.includes("bid"))).toHaveLength(1);
  });

  it("rejects a forged or wrong-kind token", async () => {
    const { e, reads } = await readOnce();
    const res = await worker.fetch(bid("not-a-token"), e, ctx);
    expect(res.status).toBe(400);
    const portal = await signToken("portal_test_secret", { typ: "s", cid: 1, exp: nowSec() + 60 });
    expect((await worker.fetch(bid(portal), e, ctx)).status).toBe(400);
    expect(reads[0].wants_bid_at).toBeNull();
  });
});

describe("admin: bill reader page", () => {
  it("lists uploads with contact details, escaped, behind the admin login", async () => {
    stubClaude(ok(READ));
    const { db } = fakeDb();
    const e = env(db);
    await worker.fetch(upload("bill.pdf", "application/pdf", "%PDF", { ...CONTACT, name: "<b>Pat</b>" }), e, ctx);
    const anon = await handleAdminUi(new Request("https://api.signaladvise.com/admin/ui/bill-reads"), e);
    expect(anon.status).toBe(302);
    const session = await signToken("admin_test_secret", { adm: true, exp: nowSec() + 3600 });
    const res = await handleAdminUi(new Request("https://api.signaladvise.com/admin/ui/bill-reads", { headers: { cookie: `sa_admin=${session}` } }), e);
    const html = await res.text();
    expect(html).toContain("&lt;b&gt;Pat&lt;/b&gt;");
    expect(html).toContain("pat@example.com");
    expect(html).toContain("Spectrum Business");
    const detail = await handleAdminUi(new Request("https://api.signaladvise.com/admin/ui/bill-reads/1", { headers: { cookie: `sa_admin=${session}` } }), e);
    expect(await detail.text()).toContain("Regulatory Recovery Fee");
    const dl = await handleAdminUi(new Request("https://api.signaladvise.com/admin/ui/bill-reads/1/download", { headers: { cookie: `sa_admin=${session}` } }), e);
    expect(dl.headers.get("content-disposition")).toMatch(/^attachment;/);
  });
});

describe("90-day file retention", () => {
  it("deletes uploaded files older than 90 days and clears their keys", async () => {
    const deleted: string[] = [];
    const runs: Array<{ sql: string; a: unknown[] }> = [];
    const old = [{ id: 7, r2_key: "audit-7/x.pdf" }];
    const oldReads = [{ id: 3, r2_key: "bill-reads/3/y.pdf" }];
    const db = {
      prepare: (sql: string) => ({
        bind: (...a: unknown[]) => ({
          all: async () => ({ results: sql.includes("FROM audit_requests") ? old : sql.includes("FROM bill_reads") ? oldReads : [] }),
          run: async () => { runs.push({ sql, a }); return { meta: { changes: 1 } }; },
        }),
      }),
    };
    const e = { DB: db, AUDIT_UPLOADS: { delete: async (k: string) => { deleted.push(k); } } } as unknown as Env;
    const n = await purgeOldUploads(e);
    expect(n).toBe(2);
    expect(deleted.sort()).toEqual(["audit-7/x.pdf", "bill-reads/3/y.pdf"]);
    expect(runs.some((r) => r.sql.includes("UPDATE audit_requests SET r2_key = NULL") && r.a[0] === 7)).toBe(true);
    expect(runs.some((r) => r.sql.includes("UPDATE bill_reads SET r2_key = NULL") && r.a[0] === 3)).toBe(true);
  });
});

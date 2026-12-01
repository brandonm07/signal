import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import type { Env } from "./types";

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;
const URL_ = "https://api.signaladvise.com/bill-reader";

afterEach(() => vi.unstubAllGlobals());

function fakeDb(opts: { ipCount?: number; dayCount?: number } = {}) {
  const runs: string[] = [];
  const stmt = (sql: string) => ({
    bind: () => stmt(sql),
    first: async () => {
      if (sql.includes("COUNT(*)") && sql.includes("ip = ?1")) return { n: opts.ipCount ?? 0 };
      if (sql.includes("COUNT(*)")) return { n: opts.dayCount ?? 0 };
      return null;
    },
    run: async () => { runs.push(sql); return { meta: { changes: 1 } }; },
  });
  return { runs, db: { prepare: stmt } };
}

function env(db: unknown, extra: Record<string, unknown> = {}): Env {
  return { DB: db, ANTHROPIC_API_KEY: "sk-test", ...extra } as unknown as Env;
}

function upload(name: string, type: string, bytes = "%PDF-1.4 fake") {
  const fd = new FormData();
  fd.set("file", new File([bytes], name, { type }));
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

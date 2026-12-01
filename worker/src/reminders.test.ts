import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { remindOn, sendDueReminders } from "./reminders";
import { nowSec, signToken } from "./shared";
import type { Env } from "./types";

const SECRET = "portal_test_secret";
const HOST = "https://api.signaladvise.com";
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

type Reminder = { id: number; email: string; provider: string; ends_on: string; remind_on: string; confirmed_at: number | null; sent_at: number | null };

// Stateful stand-in for the D1 tables this feature touches.
function fakeDb(opts: { recent?: number; suppressed?: string[] } = {}) {
  const reminders: Reminder[] = [];
  const suppressed = new Set(opts.suppressed ?? []);
  let nextId = 1;
  const stmt = (sql: string, a: unknown[] = []) => ({
    bind: (...args: unknown[]) => stmt(sql, args),
    first: async () => {
      if (sql.includes("COUNT(*)")) return { n: opts.recent ?? 0 };
      if (sql.includes("FROM suppressions")) return suppressed.has(String(a[0])) ? { x: 1 } : null;
      return null;
    },
    all: async () => {
      if (sql.includes("remind_on <= ?1")) {
        return { results: reminders.filter((r) => r.confirmed_at && !r.sent_at && r.remind_on <= String(a[0])) };
      }
      if (sql.includes("FROM renewal_reminders WHERE email = ?1 AND id IN")) {
        const ids = a.slice(1).map(Number);
        return { results: reminders.filter((r) => r.email === a[0] && ids.includes(r.id)) };
      }
      return { results: [] };
    },
    run: async () => {
      let changes = 1;
      if (sql.includes("INSERT INTO renewal_reminders")) {
        reminders.push({ id: nextId++, email: String(a[0]), provider: String(a[1]), ends_on: String(a[2]), remind_on: String(a[3]), confirmed_at: null, sent_at: null });
        return { meta: { changes: 1, last_row_id: nextId - 1 } };
      }
      if (sql.includes("SET confirmed_at")) {
        const ids = a.slice(1).map(Number);
        const hit = reminders.filter((r) => r.email === a[0] && ids.includes(r.id) && !r.confirmed_at);
        hit.forEach((r) => (r.confirmed_at = nowSec()));
        changes = hit.length;
      }
      if (sql.includes("SET sent_at")) {
        const r = reminders.find((x) => x.id === Number(a[0]) && !x.sent_at);
        if (r) r.sent_at = nowSec();
        changes = r ? 1 : 0;
      }
      if (sql.includes("DELETE FROM renewal_reminders WHERE id IN")) {
        const ids = a.map(Number);
        for (let i = reminders.length - 1; i >= 0; i--) if (ids.includes(reminders[i].id)) reminders.splice(i, 1);
        return { meta: { changes: 1, last_row_id: 0 } };
      }
      if (sql.includes("DELETE FROM renewal_reminders")) {
        const before = reminders.length;
        for (let i = reminders.length - 1; i >= 0; i--) if (reminders[i].email === a[0] && !reminders[i].sent_at) reminders.splice(i, 1);
        changes = before - reminders.length;
      }
      if (sql.includes("INSERT INTO suppressions")) suppressed.add(String(a[0]));
      return { meta: { changes, last_row_id: 0 } };
    },
  });
  return { reminders, suppressed, db: { prepare: (sql: string) => stmt(sql) } };
}

function env(db: unknown, extra: Record<string, unknown> = {}): Env {
  return {
    DB: db, PORTAL_SIGNING_SECRET: SECRET, ADMIN_SECRET: "admin", RESEND_API_KEY: "re_test",
    SENDER_NAME: "Signal", SENDER_EMAIL: "info@signaladvise.com", REPLY_TO: "info@signaladvise.com",
    PHYSICAL_ADDRESS: "Signal Advisory LLC, Kansas City, MO", SEND_WINDOW_TZ: "America/Chicago",
    ...extra,
  } as unknown as Env;
}

function captureEmails() {
  const sent: Array<{ to: string; subject: string; text: string; headers?: Record<string, string> }> = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (String(url).includes("turnstile")) return new Response(JSON.stringify({ success: false }));
    sent.push(JSON.parse(String(init.body)));
    return new Response("{}");
  });
  return sent;
}

function signup(email: string, items: unknown) {
  const fd = new FormData();
  fd.set("email", email);
  fd.set("items", JSON.stringify(items));
  return new Request(`${HOST}/reminders`, { method: "POST", body: fd, headers: { origin: "https://signaladvise.com" } });
}

describe("remindOn", () => {
  it("is 90 days before the end date", () => {
    expect(remindOn("2027-06-30", "2026-12-01")).toBe("2027-04-01");
  });
  it("is today when the contract ends within 90 days", () => {
    expect(remindOn("2027-01-15", "2026-12-01")).toBe("2026-12-01");
  });
  it("skips contracts that already ended, and bad dates", () => {
    expect(remindOn("2026-11-30", "2026-12-01")).toBeNull();
    expect(remindOn("not-a-date", "2026-12-01")).toBeNull();
    expect(remindOn("2027-02-30", "2026-12-01")).toBeNull();
  });
});

describe("signing up for reminders", () => {
  it("stores pending reminders and emails a confirmation link, not a reminder", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T15:00:00Z"), toFake: ["Date"] });
    const sent = captureEmails();
    const { db, reminders } = fakeDb();
    const res = await worker.fetch(signup("Pat@Example.com", [
      { provider: "Spectrum", ends: "2027-06-30" },
      { provider: "Old Co", ends: "2026-01-01" },
    ]), env(db), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://signaladvise.com");
    expect(reminders).toHaveLength(1);
    expect(reminders[0]).toMatchObject({ email: "pat@example.com", provider: "Spectrum", remind_on: "2027-04-01", confirmed_at: null });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("pat@example.com");
    expect(sent[0].text).toContain(`${HOST}/reminders/confirm?t=`);
  });

  it("removes the pending reminders if the confirmation email cannot be sent", async () => {
    vi.stubGlobal("fetch", async () => new Response("down", { status: 500 }));
    const { db, reminders } = fakeDb();
    const res = await worker.fetch(signup("pat@example.com", [{ provider: "Spectrum", ends: "2030-01-01" }]), env(db), ctx);
    expect(res.status).toBe(502);
    expect(reminders).toHaveLength(0);
  });

  it("refuses when there is no future end date", async () => {
    captureEmails();
    const { db } = fakeDb();
    const res = await worker.fetch(signup("pat@example.com", [{ provider: "Old", ends: "2020-01-01" }]), env(db), ctx);
    expect(res.status).toBe(400);
  });

  it("never emails an address on the do-not-email list", async () => {
    const sent = captureEmails();
    const { db, reminders } = fakeDb({ suppressed: ["pat@example.com"] });
    const res = await worker.fetch(signup("pat@example.com", [{ provider: "Spectrum", ends: "2030-01-01" }]), env(db), ctx);
    expect(res.status).toBe(200); // same answer, so the list is not revealed
    expect(sent).toHaveLength(0);
    expect(reminders).toHaveLength(0);
  });

  it("is IP-throttled", async () => {
    captureEmails();
    const { db } = fakeDb({ recent: 5 });
    const res = await worker.fetch(signup("pat@example.com", [{ provider: "Spectrum", ends: "2030-01-01" }]), env(db), ctx);
    expect(res.status).toBe(429);
  });

  it("requires the bot check once it is configured", async () => {
    const sent = captureEmails();
    const { db, reminders } = fakeDb();
    const res = await worker.fetch(signup("pat@example.com", [{ provider: "Spectrum", ends: "2030-01-01" }]), env(db, { TURNSTILE_SECRET_KEY: "s" }), ctx);
    expect(res.status).toBe(403);
    expect(sent).toHaveLength(0);
    expect(reminders).toHaveLength(0);
  });
});

describe("confirming", () => {
  async function confirmToken(ids: number[], email = "pat@example.com", typ = "rc") {
    return signToken(SECRET, { typ, e: email, ids, exp: nowSec() + 3600 });
  }

  it("a link click alone (GET) does not confirm, so mail scanners cannot", async () => {
    captureEmails();
    const { db, reminders } = fakeDb();
    reminders.push({ id: 1, email: "pat@example.com", provider: "Spectrum", ends_on: "2030-01-01", remind_on: "2029-10-03", confirmed_at: null, sent_at: null });
    const res = await worker.fetch(new Request(`${HOST}/reminders/confirm?t=${encodeURIComponent(await confirmToken([1]))}`), env(db), ctx);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('method="POST"');
    expect(reminders[0].confirmed_at).toBeNull();
  });

  it("pressing the button confirms and tells the owner", async () => {
    const sent = captureEmails();
    const { db, reminders } = fakeDb();
    reminders.push({ id: 1, email: "pat@example.com", provider: "Spectrum", ends_on: "2030-01-01", remind_on: "2029-10-03", confirmed_at: null, sent_at: null });
    const res = await worker.fetch(new Request(`${HOST}/reminders/confirm?t=${encodeURIComponent(await confirmToken([1]))}`, { method: "POST" }), env(db), ctx);
    expect(res.status).toBe(200);
    expect(reminders[0].confirmed_at).not.toBeNull();
    expect(sent.some((m) => m.subject.includes("renewal reminder"))).toBe(true);
  });

  it("rejects a token of another kind", async () => {
    const { db, reminders } = fakeDb();
    reminders.push({ id: 1, email: "pat@example.com", provider: "Spectrum", ends_on: "2030-01-01", remind_on: "2029-10-03", confirmed_at: null, sent_at: null });
    const stop = await confirmToken([1], "pat@example.com", "ru");
    const res = await worker.fetch(new Request(`${HOST}/reminders/confirm?t=${encodeURIComponent(stop)}`, { method: "POST" }), env(db), ctx);
    expect(res.status).toBe(400);
    expect(reminders[0].confirmed_at).toBeNull();
  });
});

describe("sending due reminders", () => {
  function seed(reminders: Reminder[], over: Partial<Reminder>) {
    reminders.push({ id: reminders.length + 1, email: "pat@example.com", provider: "Spectrum", ends_on: "2027-03-01", remind_on: "2026-12-01", confirmed_at: 1, sent_at: null, ...over });
  }

  it("sends each confirmed, due reminder once, with an unsubscribe link and headers", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T15:00:00Z"), toFake: ["Date"] });
    const sent = captureEmails();
    const { db, reminders } = fakeDb();
    seed(reminders, {});
    seed(reminders, { id: 2, confirmed_at: null });          // never confirmed
    seed(reminders, { id: 3, remind_on: "2026-12-02" });     // not due yet
    await sendDueReminders(env(db));
    await sendDueReminders(env(db));                          // a second run sends nothing more
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toContain("Spectrum");
    expect(sent[0].text).toContain(`${HOST}/reminders/stop?t=`);
    expect(sent[0].headers?.["List-Unsubscribe"]).toMatch(/^<https:\/\/api\.signaladvise\.com\/reminders\/stop\?t=/);
    expect(sent[0].headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("checks the do-not-email list at the moment of send", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T15:00:00Z"), toFake: ["Date"] });
    const sent = captureEmails();
    const { db, reminders, suppressed } = fakeDb();
    seed(reminders, {});
    suppressed.add("pat@example.com");
    await sendDueReminders(env(db));
    expect(sent).toHaveLength(0);
    expect(reminders[0].sent_at).not.toBeNull(); // consumed, so it never goes out later
  });
});

describe("stopping reminders", () => {
  it("one-click unsubscribe deletes pending reminders and adds the address to the do-not-email list", async () => {
    const { db, reminders, suppressed } = fakeDb();
    reminders.push({ id: 1, email: "pat@example.com", provider: "Spectrum", ends_on: "2030-01-01", remind_on: "2029-10-03", confirmed_at: 1, sent_at: null });
    const t = await signToken(SECRET, { typ: "ru", e: "pat@example.com" });
    const res = await worker.fetch(new Request(`${HOST}/reminders/stop?t=${encodeURIComponent(t)}`, {
      method: "POST", body: "List-Unsubscribe=One-Click", headers: { "content-type": "application/x-www-form-urlencoded" },
    }), env(db), ctx);
    expect(res.status).toBe(200);
    expect(reminders).toHaveLength(0);
    expect(suppressed.has("pat@example.com")).toBe(true);
  });

  it("a link click alone (GET) only shows the button", async () => {
    const { db, reminders } = fakeDb();
    reminders.push({ id: 1, email: "pat@example.com", provider: "Spectrum", ends_on: "2030-01-01", remind_on: "2029-10-03", confirmed_at: 1, sent_at: null });
    const t = await signToken(SECRET, { typ: "ru", e: "pat@example.com" });
    const res = await worker.fetch(new Request(`${HOST}/reminders/stop?t=${encodeURIComponent(t)}`), env(db), ctx);
    expect(await res.text()).toContain('method="POST"');
    expect(reminders).toHaveLength(1);
  });
});

// Renewal reminders. Visitors of the Spend Inventory tool on signaladvise.com
// ask to be emailed 90 days before each contract ends.
//
// Email rules this keeps:
// - Double opt-in: signup only sends a confirmation link; nothing is
//   scheduled until the visitor presses Confirm (a POST, so mail scanners
//   that open links cannot confirm on their behalf).
// - Suppression: an address on the suppressions list is never written or
//   emailed, and the list is checked again at the moment of send.
// - At most once: each reminder is claimed (sent_at set) before sending.
// - One-click unsubscribe (RFC 8058) that deletes pending reminders and adds
//   the address to suppressions.
import type { Env } from "./types";
import {
  addSuppression,
  escapeHtml as esc,
  isSuppressed,
  notifyOwner,
  nowSec,
  sendEmail,
  signToken,
  TURNSTILE_FIELD,
  verifyToken,
  verifyTurnstile,
} from "./shared";

const HOST = "https://api.signaladvise.com";
const LEAD_DAYS = 90;
const MAX_ITEMS = 25;
const CONFIRM_TTL = 7 * 24 * 60 * 60;
const TYP_CONFIRM = "rc";
const TYP_STOP = "ru";
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Same key as portal tokens; the typ field keeps the kinds apart, and portal
// tokens need a numeric cid these never carry.
function secret(env: Env): string {
  return env.PORTAL_SIGNING_SECRET || env.ADMIN_SECRET;
}

/** Today's date (YYYY-MM-DD) in the business's time zone. */
function today(env: Env): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: env.SEND_WINDOW_TZ || "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/**
 * When to send the reminder for a contract ending on `ends`: 90 days before,
 * or today if that is already past. Null for a bad date or a contract that
 * has already ended.
 */
export function remindOn(ends: string, todayIso: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ends);
  if (!m) return null;
  const end = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (end.toISOString().slice(0, 10) !== ends) return null; // e.g. Feb 30
  if (ends < todayIso) return null;
  const r = new Date(end.getTime() - LEAD_DAYS * 86400000).toISOString().slice(0, 10);
  return r < todayIso ? todayIso : r;
}

function humanDate(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric", month: "long", day: "numeric", timeZone: "UTC",
  });
}

function json(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

// ---------- signup (POST /reminders, from the site) ----------

export async function handleReminderSignup(req: Request, env: Env): Promise<Response> {
  const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
  const recent = await env.DB.prepare(
    `SELECT COUNT(*) as n FROM login_attempts
       WHERE ip = ?1 AND outcome = 'reminder_signup' AND attempted_at > unixepoch() - 900`,
  )
    .bind(ip)
    .first<{ n: number }>();
  if (recent && recent.n >= 5) return json({ error: "too many requests, try again in 15 minutes" }, 429);
  await env.DB.prepare(`INSERT INTO login_attempts (ip, outcome) VALUES (?1, 'reminder_signup')`)
    .bind(ip)
    .run();

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ error: "bad request body" }, 400);
  }
  if (!(await verifyTurnstile(env, String(form.get(TURNSTILE_FIELD) ?? ""), ip))) {
    return json({ error: "bot check failed: refresh the page and try again" }, 403);
  }
  const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 254);
  if (!EMAIL_RE.test(email)) return json({ error: "enter a valid email" }, 400);

  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("items") ?? "[]"));
  } catch {
    return json({ error: "bad request body" }, 400);
  }
  const now = today(env);
  const items = (Array.isArray(raw) ? raw : [])
    .slice(0, MAX_ITEMS)
    .map((x) => {
      const provider = String((x as { provider?: unknown })?.provider ?? "").trim().slice(0, 120) || "your provider";
      const ends = String((x as { ends?: unknown })?.ends ?? "");
      return { provider, ends, remind: remindOn(ends, now) };
    })
    .filter((x): x is { provider: string; ends: string; remind: string } => x.remind !== null);
  if (!items.length) return json({ error: "no upcoming contract end dates to remind you about" }, 400);

  // Same answer either way, so the response never reveals the list.
  if (await isSuppressed(env, email)) return json({ ok: true, count: items.length }, 200);

  const ids: number[] = [];
  for (const it of items) {
    const r = await env.DB.prepare(
      `INSERT INTO renewal_reminders (email, provider, ends_on, remind_on) VALUES (?1, ?2, ?3, ?4)`,
    )
      .bind(email, it.provider, it.ends, it.remind)
      .run();
    ids.push(Number(r.meta.last_row_id));
  }

  const t = await signToken(secret(env), { typ: TYP_CONFIRM, e: email, ids, exp: nowSec() + CONFIRM_TTL });
  const link = `${HOST}/reminders/confirm?t=${encodeURIComponent(t)}`;
  const list = items.map((i) => `- ${i.provider}: ends ${humanDate(i.ends)}`).join("\n");
  const ok = await sendEmail(env, {
    to: email,
    subject: "Confirm your renewal reminders",
    text:
      `Someone (hopefully you) asked Signal Advisory to email ${email} before these contracts end:\n\n${list}\n\n` +
      `Confirm here (the link works for 7 days):\n${link}\n\n` +
      `If you did not ask for this, ignore this email and nothing more will be sent.\n\n` +
      `Signal Advisory\n${env.PHYSICAL_ADDRESS}`,
  });
  if (!ok) {
    // No confirmation link went out, so these can never be confirmed: remove them.
    await env.DB.prepare(`DELETE FROM renewal_reminders WHERE id IN (${ids.map((_, i) => `?${i + 1}`).join(", ")})`)
      .bind(...ids)
      .run();
    return json({ error: "could not send the confirmation email" }, 502);
  }
  return json({ ok: true, count: items.length }, 200);
}

// ---------- confirm (GET shows a button, POST confirms) ----------

export async function handleReminderConfirm(req: Request, url: URL, env: Env): Promise<Response> {
  const t = url.searchParams.get("t") ?? "";
  const p = await verifyToken(secret(env), t);
  const ids = Array.isArray(p?.ids) ? (p!.ids as unknown[]).map(Number).filter(Number.isInteger).slice(0, MAX_ITEMS) : [];
  if (!p || p.typ !== TYP_CONFIRM || typeof p.e !== "string" || !ids.length) {
    return page("Link expired", "<p>This confirmation link is invalid or has expired. Sign up again from the Technology Spend Inventory.</p>", 400);
  }
  const email = p.e;
  const inList = ids.map((_, i) => `?${i + 2}`).join(", ");

  if (req.method !== "POST") {
    const rs = await env.DB.prepare(
      `SELECT provider, ends_on FROM renewal_reminders WHERE email = ?1 AND id IN (${inList})`,
    )
      .bind(email, ...ids)
      .all<{ provider: string; ends_on: string }>();
    const items = (rs.results ?? []).map((r) => `<li>${esc(r.provider)}: ends ${esc(humanDate(r.ends_on))}</li>`).join("");
    return page(
      "Confirm your reminders",
      `<p>We will email <strong>${esc(email)}</strong> 90 days before each of these contracts ends:</p>` +
        `<ul>${items}</ul>` +
        `<form method="POST"><button type="submit">Confirm reminders</button></form>`,
    );
  }

  const r = await env.DB.prepare(
    `UPDATE renewal_reminders SET confirmed_at = unixepoch()
      WHERE email = ?1 AND id IN (${inList}) AND confirmed_at IS NULL`,
  )
    .bind(email, ...ids)
    .run();
  if ((r.meta.changes ?? 0) > 0) {
    await notifyOwner(
      env,
      `New renewal reminder sign-up: ${email}`,
      `${email} confirmed ${r.meta.changes} renewal reminder(s) from the Technology Spend Inventory.\n\n` +
        `They will be emailed 90 days before each contract ends. A warm lead: they know their renewal dates.`,
    );
  }
  return page("Reminders confirmed", "<p>Done. We will email you 90 days before each contract ends. Every reminder has a one-click unsubscribe.</p>");
}

// ---------- stop (GET shows a button, POST stops; RFC 8058 one-click) ----------

export async function handleReminderStop(req: Request, url: URL, env: Env): Promise<Response> {
  const p = await verifyToken(secret(env), url.searchParams.get("t") ?? "");
  if (!p || p.typ !== TYP_STOP || typeof p.e !== "string") {
    return page("Link not valid", "<p>This unsubscribe link is not valid. Reply to any reminder email and we will stop them.</p>", 400);
  }
  if (req.method !== "POST") {
    return page(
      "Stop renewal reminders",
      `<p>Stop all renewal reminders to <strong>${esc(p.e)}</strong>?</p><form method="POST"><button type="submit">Stop reminders</button></form>`,
    );
  }
  await env.DB.prepare(`DELETE FROM renewal_reminders WHERE email = ?1 AND sent_at IS NULL`).bind(p.e).run();
  await addSuppression(env, p.e, "unsubscribed", "renewal_reminder");
  return page("Reminders stopped", "<p>Done. You will not get any more emails from us.</p>");
}

// ---------- daily send (called from maintenance at 9am Central) ----------

export async function sendDueReminders(env: Env): Promise<void> {
  const rs = await env.DB.prepare(
    `SELECT id, email, provider, ends_on FROM renewal_reminders
      WHERE confirmed_at IS NOT NULL AND sent_at IS NULL AND remind_on <= ?1
      ORDER BY remind_on LIMIT 50`,
  )
    .bind(today(env))
    .all<{ id: number; email: string; provider: string; ends_on: string }>();

  for (const r of rs.results ?? []) {
    // Claim first: a second run, or an overlapping one, cannot send it again.
    const claim = await env.DB.prepare(
      `UPDATE renewal_reminders SET sent_at = unixepoch() WHERE id = ?1 AND sent_at IS NULL`,
    )
      .bind(r.id)
      .run();
    if (!claim.meta.changes) continue;
    if (await isSuppressed(env, r.email)) continue; // consumed, never sent

    const stopToken = await signToken(secret(env), { typ: TYP_STOP, e: r.email });
    const stopUrl = `${HOST}/reminders/stop?t=${encodeURIComponent(stopToken)}`;
    const when = humanDate(r.ends_on);
    // A failed send is not retried: at most once beats a possible duplicate.
    await sendEmail(env, {
      to: r.email,
      subject: `Renewal coming up: ${r.provider} ends ${when}`,
      text:
        `Hi,\n\nYou asked us to remind you: your contract with ${r.provider} ends on ${when}.\n\n` +
        `Many business contracts renew on their own unless you give written notice, often 30 days ` +
        `or more before the end date. Three things to do this week:\n\n` +
        `1. Find the contract and check the notice period and auto-renewal terms.\n` +
        `2. Ask your current provider and two others for quotes.\n` +
        `3. Decide before the notice deadline, not after.\n\n` +
        `Want us to handle it? Reply to this email, or send us the latest bill:\nhttps://signaladvise.com/audit\n\n` +
        `Signal Advisory\n${env.PHYSICAL_ADDRESS}\n\n` +
        `Stop these reminders: ${stopUrl}`,
      headers: {
        "List-Unsubscribe": `<${stopUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });
  }
}

// ---------- tiny page shell ----------

function page(title: string, body: string, status = 200): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)} · Signal Advisory</title>
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;background:#faf7f1;color:#1a1f24;max-width:560px;margin:60px auto;padding:0 24px;line-height:1.55}
  h1{font-family:Georgia,serif;font-weight:500;font-size:28px;margin:0 0 16px}
  button{background:#c9462c;color:#fff;border:0;border-radius:6px;padding:12px 22px;font-size:15px;font-weight:600;cursor:pointer;margin-top:12px}
  button:hover{background:#1a1f24}
  a{color:#c9462c}
</style></head><body><h1>${esc(title)}</h1>${body}
<p style="margin-top:32px;font-size:13px;color:#7a7067"><a href="https://signaladvise.com">Signal Advisory</a></p></body></html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

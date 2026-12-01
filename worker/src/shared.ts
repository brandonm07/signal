// Shared helpers. Security-relevant functions (escaping, constant-time
// comparison, token signing, webhook verification) live here and ONLY here —
// a fix applied to one of these must never silently miss a second copy.
import type { Env } from "./types";

export const OWNER_EMAIL = "brandon@signaladvise.com";

// ---------- escaping ----------

export function escapeHtml(s: string | number | null | undefined): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ---------- crypto primitives ----------

export function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

// Constant-time string comparison so secret/signature checks don't leak
// content through response timing. Length is allowed to leak.
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

export function b64url(s: string): string {
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(s: string): string {
  return atob(s.replace(/-/g, "+").replace(/_/g, "/"));
}

export async function hmacHex(secret: string, msg: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- signed tokens (portal sessions, magic links, admin sessions) ----------
//
// Format: base64url(JSON payload) + "." + hex(HMAC-SHA256(payload)).
// Stateless: expiry lives in the payload as `exp` (unix seconds).

export async function signToken(secret: string, obj: Record<string, unknown>): Promise<string> {
  const payload = b64url(JSON.stringify(obj));
  return `${payload}.${await hmacHex(secret, payload)}`;
}

export async function verifyToken(
  secret: string,
  token: string,
): Promise<Record<string, unknown> | null> {
  const dot = token.lastIndexOf(".");
  if (dot < 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = await hmacHex(secret, payload);
  if (!safeEqual(sig, expected)) return null;
  try {
    const obj = JSON.parse(b64urlDecode(payload)) as Record<string, unknown>;
    if (typeof obj.exp === "number" && obj.exp < nowSec()) return null;
    return obj;
  } catch {
    return null;
  }
}

// ---------- response security headers ----------
//
// Applied to every worker response in index.ts. Worker pages load nothing
// from other origins except the Turnstile widget, and use inline <style> and
// <script>, hence 'unsafe-inline'. frame-ancestors/X-Frame-Options stop
// another site from framing the portal, invoice, or pay pages.
export const SECURITY_HEADERS: Record<string, string> = {
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; " +
    "style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src https://challenges.cloudflare.com; " +
    "connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
};

export function withSecurityHeaders(res: Response): Response {
  const out = new Response(res.body, res); // headers may be immutable on the original
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!out.headers.has(k)) out.headers.set(k, v);
  }
  return out;
}

// ---------- Turnstile (bot check on open forms) ----------
//
// Enforced only once TURNSTILE_SECRET_KEY is set, so deploying this code
// before the Cloudflare widget exists does not lock everyone out. Once set,
// a missing or failed token is rejected.
export const TURNSTILE_FIELD = "cf-turnstile-response";

export async function verifyTurnstile(env: Env, token: string, ip: string): Promise<boolean> {
  if (!env.TURNSTILE_SECRET_KEY) return true;
  if (!token) return false;
  try {
    const body = new FormData();
    body.set("secret", env.TURNSTILE_SECRET_KEY);
    body.set("response", token);
    if (ip && ip !== "unknown") body.set("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
    });
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch (err) {
    console.error("turnstile verify failed", err);
    return false;
  }
}

// ---------- passwords (client portal) ----------
//
// PBKDF2-SHA256 with a random 16-byte salt per password. Stored as
// "pbkdf2-sha256$<iterations>$<salt b64>$<hash b64>" so the cost can be raised
// later without breaking existing hashes. 100,000 iterations is the most the
// Workers runtime allows for PBKDF2.
const PBKDF2_ITERATIONS = 100_000;

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256,
  );
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return ["pbkdf2-sha256", PBKDF2_ITERATIONS, btoa(String.fromCharCode(...salt)), hash].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > PBKDF2_ITERATIONS) return false;
  try {
    const salt = Uint8Array.from(atob(parts[2]), (c) => c.charCodeAt(0));
    return safeEqual(await pbkdf2(password, salt, iterations), parts[3]);
  } catch {
    return false;
  }
}

// ---------- svix webhook verification (Resend) ----------

const SVIX_TOLERANCE_SECONDS = 300; // reject replays older/newer than 5 minutes

export interface SvixHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

export async function verifySvix(
  headers: SvixHeaders,
  body: string,
  secret: string,
  nowEpochSec: number = nowSec(),
): Promise<boolean> {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature) return false;
  const ts = parseInt(timestamp, 10);
  if (!Number.isFinite(ts) || Math.abs(nowEpochSec - ts) > SVIX_TOLERANCE_SECONDS) {
    return false; // stale or future-dated — replay protection
  }
  const key = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const keyBytes = Uint8Array.from(atob(key), (c) => c.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey(
    "raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const toSign = new TextEncoder().encode(`${id}.${ts}.${body}`);
  const macBuf = await crypto.subtle.sign("HMAC", cryptoKey, toSign);
  const expected = btoa(String.fromCharCode(...new Uint8Array(macBuf)));
  // Header may list several space-separated "v1,<sig>" candidates.
  return signature.split(" ").some((s) => {
    const candidate = s.split(",")[1] ?? "";
    return safeEqual(candidate, expected);
  });
}

// ---------- worker_state key/value ----------

export async function getState(env: Env, key: string): Promise<number | null> {
  const row = await env.DB.prepare(`SELECT value FROM worker_state WHERE key = ?1`)
    .bind(key)
    .first<{ value: string }>();
  return row ? parseInt(row.value, 10) : null;
}

export async function setState(env: Env, key: string, value: number): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO worker_state (key, value, updated_at) VALUES (?1, ?2, unixepoch())
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = unixepoch()`,
  )
    .bind(key, String(value))
    .run();
}

// ---------- transactional / notification email ----------
//
// Best-effort sender for everything EXCEPT the cold-outreach sequence (which
// uses email.ts sendViaResend so failures throw and the queue can retry).
// Always sends from the primary transactional identity. Returns false on
// failure instead of throwing — callers decide whether failure matters.

export async function sendEmail(
  env: Env,
  msg: {
    to: string;
    subject: string;
    text: string;
    html?: string;
    replyTo?: string;
    bcc?: string;
    headers?: Record<string, string>;
  },
): Promise<boolean> {
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: `${env.SENDER_NAME} <${env.SENDER_EMAIL}>`,
        to: msg.to,
        bcc: msg.bcc,
        reply_to: msg.replyTo ?? env.REPLY_TO,
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        headers: msg.headers,
      }),
    });
    if (!res.ok) {
      console.error("sendEmail failed", res.status, await res.text());
      return false;
    }
    return true;
  } catch (err) {
    console.error("sendEmail failed", err);
    return false;
  }
}

export async function notifyOwner(env: Env, subject: string, text: string): Promise<boolean> {
  return sendEmail(env, { to: OWNER_EMAIL, subject, text });
}

// ---------- suppression ----------
// The durable do-not-email list (suppressions table). Rows outlive leads:
// deleting or re-importing a lead never clears its suppression, because
// processSend() calls isSuppressed() at the moment of send.

export async function isSuppressed(env: Env, email: string): Promise<boolean> {
  const addr = email.trim().toLowerCase();
  if (!addr) return false;
  const row = await env.DB.prepare(`SELECT 1 AS x FROM suppressions WHERE email = ?1`)
    .bind(addr)
    .first();
  return row !== null;
}

export async function addSuppression(
  env: Env,
  email: string,
  reason: string,
  source: string,
): Promise<void> {
  const addr = email.trim().toLowerCase();
  if (!addr || !addr.includes("@")) return;
  await env.DB.prepare(
    `INSERT INTO suppressions (email, reason, source) VALUES (?1, ?2, ?3)
       ON CONFLICT(email) DO NOTHING`,
  )
    .bind(addr, reason, source)
    .run();
}

// Wires the SendToSignal form to the worker's /audit intake, which already
// handles throttling, the bot check, storing the request, and emailing both
// the visitor and the owner. A tool supplies what to send; this module only
// collects contact details and posts.
import { API_ORIGIN } from '../config';

export interface SendPayload {
  /** Summary the owner reads in the notification email (max 2000 chars server-side). */
  notes: string;
  /** Optional attachment, e.g. the inventory as CSV. */
  file?: File;
}

/** getPayload returns null when the visitor has not entered anything yet. */
export function bindSendForm(getPayload: () => SendPayload | null): void {
  const form = document.getElementById('send-form') as HTMLFormElement | null;
  const status = document.getElementById('send-status');
  if (!form || !status) return;
  const show = (ok: boolean, text: string) => {
    status.className = `text-sm font-medium ${ok ? 'text-moss' : 'text-signal'}`;
    status.textContent = text;
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = getPayload();
    if (!payload) return show(false, 'Add at least one item above first, then send.');
    if (!form.reportValidity()) return;

    const fd = new FormData(form);
    fd.set('notes', payload.notes.slice(0, 2000));
    if (payload.file) fd.set('file', payload.file);
    const btn = form.querySelector('button[type=submit]') as HTMLButtonElement;
    btn.disabled = true;
    btn.textContent = 'Sending…';
    try {
      const res = await fetch(`${API_ORIGIN}/audit`, { method: 'POST', body: fd });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(res.status < 500 && data?.error ? data.error : '');
      }
      form.reset();
      show(true, payload.file
        ? 'Sent. We will review it and reply within one business day.'
        : 'Sent. Check your inbox for a secure link to upload the bill itself, then we reply within one business day.');
    } catch (err) {
      const reason = err instanceof Error && err.message ? `${err.message}. ` : 'Something went wrong. ';
      show(false, `${reason}You can also email info@signaladvise.com.`);
      (window as unknown as { turnstile?: { reset: () => void } }).turnstile?.reset();
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send it to Signal Advisory';
    }
  });
}

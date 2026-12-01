// Drives components/BillReader.astro: pick or drop a file, post it to the
// worker's /bill-reader, render the classified lines, then offer the
// "send it to Signal" hand-off with the same file attached.
import { API_ORIGIN } from '../config';
import { formatCents } from './money';
import { bindSendForm } from './send';

type Item = { label: string; amount_cents: number; kind: string; negotiable: string; note: string };
type Read = {
  is_bill: boolean; provider: string; bill_period: string; summary: string; items: Item[];
  printed_total_cents: number; items_total_cents: number; carrier_fees_cents: number;
  negotiable_fees_cents: number; add_ons_cents: number; taxes_cents: number;
};

const KIND_LABEL: Record<string, string> = {
  service: 'Service', carrier_fee: 'Carrier fee', tax: 'Government tax', add_on: 'Check it',
  one_time: 'One-time', credit: 'Credit', other: 'Other',
};
const MAX = 10 * 1024 * 1024;
const OK_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'webp'];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = $<HTMLFormElement>('br-form');
const input = $<HTMLInputElement>('br-file');
const drop = $<HTMLLabelElement>('br-drop');
const go = $<HTMLButtonElement>('br-go');
const status = $<HTMLParagraphElement>('br-status');
const progress = $<HTMLDivElement>('br-progress');
const result = $<HTMLDivElement>('br-result');
let file: File | null = null;
let read: Read | null = null;

function say(kind: 'info' | 'error', text: string) {
  status.className = `mt-5 text-sm ${kind === 'error' ? 'text-signal font-medium' : 'text-ink/70'}`;
  status.textContent = text;
}

function choose(f: File | undefined) {
  if (!f) return;
  const ext = f.name.toLowerCase().split('.').pop() ?? '';
  if (!OK_EXT.includes(ext)) {
    file = null; go.disabled = true;
    return say('error', ext === 'heic' ? 'iPhone photos (HEIC) cannot be read. Export it as a JPG, or send a PDF.' : 'Send a PDF, or a JPG or PNG photo of the bill.');
  }
  if (f.size > MAX) { file = null; go.disabled = true; return say('error', 'That file is over 10MB. Try a PDF or a smaller photo.'); }
  file = f;
  $('br-name').textContent = `${f.name} (${Math.max(1, Math.round(f.size / 1024))} KB)`;
  go.disabled = false;
  status.className = 'hidden';
}

input.addEventListener('change', () => choose(input.files?.[0]));
['dragenter', 'dragover'].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.add('dragover'); }));
['dragleave', 'drop'].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.remove('dragover'); }));
drop.addEventListener('drop', (ev) => choose((ev as DragEvent).dataTransfer?.files?.[0]));

function render(r: Read) {
  const who = [r.provider, r.bill_period].filter(Boolean).join(' · ');
  $('br-who').textContent = who ? `Your bill: ${who}` : 'Your bill';
  $('br-neg').textContent = formatCents(r.negotiable_fees_cents);
  $('br-neg-yr').textContent = `${formatCents(r.negotiable_fees_cents * 12, true)} a year`;
  $('br-fees').textContent = formatCents(r.carrier_fees_cents);
  $('br-tax').textContent = formatCents(r.taxes_cents);
  $('br-summary').textContent = r.summary;

  const list = $('br-items');
  list.replaceChildren(...r.items.map((i) => {
    const li = document.createElement('li');
    li.className = 'grid gap-1 py-4 sm:grid-cols-[1fr_auto] sm:gap-6';
    const left = document.createElement('div');
    const top = document.createElement('div');
    top.className = 'flex flex-wrap items-center gap-2';
    const name = Object.assign(document.createElement('span'), { textContent: i.label, className: 'text-[15px]' });
    const badge = document.createElement('span');
    const hot = i.kind === 'carrier_fee' && i.negotiable !== 'no';
    badge.className = `rounded-sm border px-1.5 py-0.5 text-[10px] uppercase tracking-wider ${hot ? 'border-signal/60 text-signal' : i.kind === 'tax' ? 'border-ink/20 text-stone' : 'border-ink/30 text-ink/70'}`;
    badge.textContent = hot ? (i.negotiable === 'yes' ? 'Negotiable fee' : 'Partly negotiable') : (KIND_LABEL[i.kind] ?? i.kind);
    top.append(name, badge);
    left.append(top);
    if (i.note) left.append(Object.assign(document.createElement('p'), { textContent: i.note, className: 'mt-1 text-sm text-stone' }));
    const amt = Object.assign(document.createElement('span'), { textContent: formatCents(i.amount_cents), className: 'font-mono text-sm text-ink/80 sm:text-right' });
    li.append(left, amt);
    return li;
  }));

  // If the lines do not add up to the printed total, say so instead of hiding it.
  const gap = Math.abs(r.printed_total_cents - r.items_total_cents);
  const note = $('br-note');
  if (r.items.length && gap > 100) {
    note.textContent = `The lines read add up to ${formatCents(r.items_total_cents)}, and the bill shows ${formatCents(r.printed_total_cents)}, so a line may have been missed. Automated first pass: a person reads every bill we review.`;
  }
  result.classList.remove('hidden');
  result.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!file) return say('error', 'Choose a bill first.');
  const fd = new FormData(form);
  fd.set('file', file);
  go.disabled = true;
  go.textContent = 'Reading…';
  progress.classList.remove('hidden');
  say('info', 'Reading your bill. This usually takes 20 to 60 seconds.');
  try {
    const res = await fetch(`${API_ORIGIN}/bill-reader`, { method: 'POST', body: fd });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || 'Something went wrong');
    read = data as Read;
    if (!read.is_bill) {
      result.classList.add('hidden');
      return say('error', `That does not look like a phone, internet, or wireless bill. ${read.summary}`);
    }
    status.className = 'hidden';
    render(read);
  } catch (err) {
    say('error', `${err instanceof Error ? err.message : 'Something went wrong'}. You can also email the bill to info@signaladvise.com.`);
    (window as unknown as { turnstile?: { reset: () => void } }).turnstile?.reset();
  } finally {
    go.disabled = !file;
    go.textContent = 'Read my bill';
    progress.classList.add('hidden');
  }
});

// Hand-off: the owner gets the reader's summary, and the bill itself attached.
bindSendForm(() => {
  if (!read || !file) return null;
  return {
    notes: [
      'Sent from the AI bill reader.',
      [read.provider, read.bill_period].filter(Boolean).join(' · '),
      `Negotiable carrier fees: ${formatCents(read.negotiable_fees_cents)}/month; all carrier fees ${formatCents(read.carrier_fees_cents)}/month; taxes ${formatCents(read.taxes_cents)}/month.`,
      `Reader summary: ${read.summary}`,
    ].filter(Boolean).join('\n'),
    file,
  };
});

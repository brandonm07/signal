// Money helpers for the browser tools. Amounts are integer cents end to end
// (same rule as the worker): parse once at the input, format once at output.

/** "$1,234.50" / "1234.5" / "" -> 123450 cents, or null when not a number. */
export function toCents(input: string): number | null {
  const cleaned = input.replace(/[$,\s]/g, '');
  if (cleaned === '') return null;
  if (!/^-?\d*(\.\d{0,2})?$/.test(cleaned) || cleaned === '.' || cleaned === '-') return null;
  const [whole, frac = ''] = cleaned.replace('-', '').split('.');
  const cents = Number(whole || '0') * 100 + Number(frac.padEnd(2, '0'));
  return cleaned.startsWith('-') ? -cents : cents;
}

/** 123450 -> "$1,234.50" (or "$1,235" with whole: true). */
export function formatCents(cents: number, whole = false): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  if (whole) return `${sign}$${Math.round(abs / 100).toLocaleString('en-US')}`;
  const dollars = Math.floor(abs / 100).toLocaleString('en-US');
  return `${sign}$${dollars}.${String(abs % 100).padStart(2, '0')}`;
}

/** Wire up every [data-print] button on the page. */
export function bindPrintButtons(): void {
  document.querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', () => window.print()));
}

/** localStorage that never throws (private mode, blocked storage). */
export const store = {
  get(key: string): string | null {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key: string, value: string): void {
    try { localStorage.setItem(key, value); } catch { /* not persisted; tool still works */ }
  },
};

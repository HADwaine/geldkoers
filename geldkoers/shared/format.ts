const MONTHS_NL_SHORT = [
  'jan', 'feb', 'mrt', 'apr', 'mei', 'jun',
  'jul', 'aug', 'sep', 'okt', 'nov', 'dec',
];

const MONTHS_NL_LONG = [
  'januari', 'februari', 'maart', 'april', 'mei', 'juni',
  'juli', 'augustus', 'september', 'oktober', 'november', 'december',
];

export function formatEur(cents: number, masked = false): string {
  if (masked) return '€ ••••';
  const amount = cents / 100;
  return new Intl.NumberFormat('nl-NL', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatEurCompact(cents: number, masked = false): string {
  if (masked) return '€ •••';
  const amount = Math.round(cents / 100);
  return new Intl.NumberFormat('nl-NL', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatEurSigned(cents: number, masked = false): string {
  if (masked) return '€ ••••';
  if (cents > 0) return `+${formatEur(cents, false)}`;
  return formatEur(cents, false);
}

export function formatDateNl(isoDate: string): string {
  if (!isoDate || isoDate.length < 10) return isoDate;
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return `${d} ${MONTHS_NL_SHORT[m - 1]} ${y}`;
}

export function formatMonthShortNl(year: number, monthIndex0: number): string {
  return `${MONTHS_NL_SHORT[monthIndex0]} ${String(year).slice(-2)}`;
}

export function formatMonthLongNl(year: number, monthIndex0: number): string {
  return `${MONTHS_NL_LONG[monthIndex0]} ${year}`;
}

export function normalizeIban(iban: string | null | undefined): string | null {
  if (!iban) return null;
  const cleaned = iban.replace(/\s+/g, '').toUpperCase().trim();
  return cleaned.length >= 10 ? cleaned : null;
}

/**
 * Parses Dutch/European ("-1.234,56" or "12,50") and US/ISO ("-1234.56") strings into integer cents.
 */
export function parseAmountToCents(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') {
    return Math.round(raw * 100);
  }
  if (!raw) return 0;
  let cleaned = String(raw)
    .replace(/[€$£\s\u00A0]/g, '')
    .trim();
  if (!cleaned) return 0;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  if (hasComma && hasDot) {
    // Whichever appears last is the decimal separator
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    // Check if comma looks like decimal separator (1 or 2 digits after, or not exact thousands)
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      cleaned = `${parts[0]}.${parts[1]}`;
    } else if (parts.length === 2 && parts[1].length === 3 && parts[0].replace('-', '').length <= 3) {
      // Could be decimal with 3 places (e.g. share price) or thousands; treat single comma with 3 digits cautiously:
      // In European CSVs, thousands rarely appear without decimal; still treat >2 digits if no dot as decimal unless integer.
      cleaned = `${parts[0]}.${parts[1]}`;
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  }

  const num = Number(cleaned);
  if (Number.isNaN(num)) return 0;
  return Math.round(num * 100);
}

export function toIsoDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseIsoDateUtc(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

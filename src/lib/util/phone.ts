/**
 * North American phone number helpers. Numbers are stored as E.164 (+1XXXXXXXXXX) with an optional
 * extension, and displayed as (XXX) XXX-XXXX.
 */

export interface ParsedPhone {
  e164: string;
  display: string;
  extension: string | null;
  tollFree: boolean;
}

const TOLL_FREE = new Set(["800", "833", "844", "855", "866", "877", "888"]);

export function parsePhone(input: string | null | undefined): ParsedPhone | null {
  if (!input) return null;
  const raw = String(input).trim();
  let ext: string | null = null;
  const extMatch = raw.match(/(?:ext\.?|x|extension)\s*(\d{1,6})\s*$/i);
  const main = extMatch ? raw.slice(0, extMatch.index) : raw;
  if (extMatch) ext = extMatch[1];
  let digits = main.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  if (digits.length !== 10) return null;
  // NANP: area code and exchange cannot start with 0 or 1.
  if (/^[01]/.test(digits) || /^[01]/.test(digits.slice(3))) return null;
  const area = digits.slice(0, 3);
  return {
    e164: `+1${digits}`,
    display: `(${area}) ${digits.slice(3, 6)}-${digits.slice(6)}`,
    extension: ext,
    tollFree: TOLL_FREE.has(area),
  };
}

/** tel: URI for the device dialer. */
export function telUri(e164: string, extension?: string | null): string {
  return extension ? `tel:${e164};ext=${extension}` : `tel:${e164}`;
}

/** Find NANP-looking phone numbers in free text, with their character offsets. */
export function findPhones(text: string): { raw: string; index: number; parsed: ParsedPhone }[] {
  const out: { raw: string; index: number; parsed: ParsedPhone }[] = [];
  const re = /(?:\+?1[\s.-]?)?\(?\b([2-9]\d{2})\)?[\s.-]?([2-9]\d{2})[\s.-]?(\d{4})\b(?:\s*(?:ext\.?|x|extension)\s*\d{1,6})?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const parsed = parsePhone(m[0]);
    if (parsed) out.push({ raw: m[0], index: m.index, parsed });
  }
  return out;
}

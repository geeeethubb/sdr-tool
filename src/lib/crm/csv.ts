/**
 * RFC 4180 CSV parsing for CRM exports: quoted fields, escaped quotes (""), embedded delimiters and line breaks,
 * CRLF / LF / CR record separators, a UTF-8 byte-order mark, and comma / semicolon / tab delimiters
 * (Excel exports in some locales). Parsing is lenient: a stray quote inside an unquoted field is kept literally
 * and an unterminated quoted field runs to the end of the input instead of throwing.
 */

export type CsvDelimiter = "," | ";" | "\t";

/** Pick the delimiter that occurs most often (outside quotes) in the first record. Defaults to a comma. */
export function detectDelimiter(text: string): CsvDelimiter {
  const counts: Record<CsvDelimiter, number> = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i++;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (c === "\n" || c === "\r") break;
    if (c === "," || c === ";" || c === "\t") counts[c]++;
  }
  let best: CsvDelimiter = ",";
  for (const d of [";", "\t"] as CsvDelimiter[]) if (counts[d] > counts[best]) best = d;
  return best;
}

/** Parse CSV text into records of string fields. A trailing line break does not produce an empty record. */
export function parseCsv(input: string, delimiter?: CsvDelimiter): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delim = delimiter ?? detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let fieldQuoted = false; // current field began with a quote (so an empty "" field still counts)
  let afterClosingQuote = false;
  const n = text.length;

  const endField = () => {
    row.push(field);
    field = "";
    fieldQuoted = false;
    afterClosingQuote = false;
  };
  const endRecord = () => {
    endField();
    rows.push(row);
    row = [];
  };

  let i = 0;
  while (i < n) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        afterClosingQuote = true;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"' && field === "" && !fieldQuoted && !afterClosingQuote) {
      inQuotes = true;
      fieldQuoted = true;
      i++;
      continue;
    }
    if (c === delim) {
      endField();
      i++;
      continue;
    }
    if (c === "\r" || c === "\n") {
      endRecord();
      i += c === "\r" && text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += c; // includes stray quotes inside an unquoted field and text after a closing quote
    i++;
  }
  if (inQuotes || field !== "" || fieldQuoted || row.length > 0) endRecord();
  return rows;
}

/**
 * Decode an uploaded CSV file: UTF-8 (with or without BOM), UTF-16 LE/BE with BOM, and a Windows-1252 fallback
 * for legacy Excel exports that are not valid UTF-8.
 */
export function decodeCsvBuffer(data: Uint8Array): string {
  if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe) return new TextDecoder("utf-16le").decode(data.subarray(2));
  if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) return new TextDecoder("utf-16be").decode(data.subarray(2));
  const body = data.length >= 3 && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf ? data.subarray(3) : data;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    return new TextDecoder("windows-1252").decode(body);
  }
}

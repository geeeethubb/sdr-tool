/**
 * Read uploaded CRM exports into a uniform shape: sheets with a header row and data rows whose cells are strings.
 * .xlsx workbooks are read with exceljs straight from the uploaded bytes; .csv files with the RFC 4180 parser.
 * Row numbers are the spreadsheet row numbers (header = its own row), so "file + sheet + row" identifies a source row.
 */
import ExcelJS from "exceljs";
import { decodeCsvBuffer, parseCsv } from "./csv";

export interface SheetRow {
  rowNumber: number;
  /** Cell text by column index (aligned with `headers`). */
  values: string[];
  /** Hyperlink targets for cells whose link differs from their text, by column index. */
  links: Record<number, string>;
}

export interface SheetData {
  sheetName: string;
  headers: string[];
  rows: SheetRow[];
}

export class ImportFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportFormatError";
  }
}

type ExcelLoadInput = Parameters<ExcelJS.Workbook["xlsx"]["load"]>[0];

/**
 * exceljs returns Excel date-times as the sheet's wall-clock values stored in UTC fields. Emit them without a zone
 * ("2026-10-01T14:30:00") so the importer reads them as local time in the facility's zone, not as UTC instants.
 */
function isoFromDate(d: Date): string {
  if (Number.isNaN(d.getTime())) return "";
  const midnight = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
  return midnight ? d.toISOString().slice(0, 10) : d.toISOString().slice(0, 19);
}

function numberText(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (Number.isInteger(n)) return Math.abs(n) < 1e21 ? n.toFixed(0) : String(n);
  return String(n);
}

/** Text of an exceljs cell value (rich text joined, formulas -> cached result, dates -> ISO). */
export function cellText(value: ExcelJS.CellValue): { text: string; link: string | null } {
  if (value === null || value === undefined) return { text: "", link: null };
  if (typeof value === "string") return { text: value, link: null };
  if (typeof value === "number") return { text: numberText(value), link: null };
  if (typeof value === "boolean") return { text: value ? "TRUE" : "FALSE", link: null };
  if (value instanceof Date) return { text: isoFromDate(value), link: null };
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) return { text: value.richText.map((r) => r.text ?? "").join(""), link: null };
    if ("hyperlink" in value) {
      const v = value as ExcelJS.CellHyperlinkValue;
      const inner = typeof v.text === "string" ? v.text : cellText(v.text as unknown as ExcelJS.CellValue).text;
      const link = typeof v.hyperlink === "string" ? v.hyperlink.replace(/^mailto:/i, "") : null;
      return { text: inner || link || "", link: link && link !== inner ? link : null };
    }
    if ("formula" in value || "sharedFormula" in value) {
      const r = (value as ExcelJS.CellFormulaValue).result;
      return r === undefined ? { text: "", link: null } : cellText(r as ExcelJS.CellValue);
    }
    if ("error" in value) return { text: String((value as ExcelJS.CellErrorValue).error ?? ""), link: null };
  }
  return { text: String(value), link: null };
}

function uniqueHeaders(raw: string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((h, i) => {
    const base = h.replace(/\s+/g, " ").trim() || `Column ${i + 1}`;
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), n);
    return n === 1 ? base : `${base} (${n})`;
  });
}

/** Build a sheet from rows of cells: the first non-empty row is the header; blank rows are skipped. */
export function buildSheet(sheetName: string, records: { rowNumber: number; cells: string[]; links?: Record<number, string> }[]): SheetData | null {
  const nonEmpty = (cells: string[]) => cells.some((c) => c.trim() !== "");
  const headerIdx = records.findIndex((r) => nonEmpty(r.cells));
  if (headerIdx < 0) return null;
  // A loop, not Math.max(...spread): a spread over 100k+ rows overflows the call stack.
  let width = 0;
  for (let i = headerIdx; i < records.length; i++) if (records[i].cells.length > width) width = records[i].cells.length;
  const headerCells = records[headerIdx].cells.slice();
  while (headerCells.length < width) headerCells.push("");
  // Drop trailing columns that have neither a header nor any data.
  let lastUsed = headerCells.length - 1;
  while (lastUsed >= 0 && !headerCells[lastUsed].trim() && !records.slice(headerIdx + 1).some((r) => (r.cells[lastUsed] ?? "").trim())) lastUsed--;
  const headers = uniqueHeaders(headerCells.slice(0, lastUsed + 1));
  const rows: SheetRow[] = [];
  for (const r of records.slice(headerIdx + 1)) {
    const values = headers.map((_, i) => r.cells[i] ?? "");
    if (!nonEmpty(values)) continue;
    const links: Record<number, string> = {};
    for (const [k, v] of Object.entries(r.links ?? {})) if (Number(k) < headers.length) links[Number(k)] = v;
    rows.push({ rowNumber: r.rowNumber, values, links });
  }
  return { sheetName, headers, rows };
}

/** All non-empty worksheets of an .xlsx workbook. */
export async function readXlsxSheets(data: Uint8Array): Promise<SheetData[]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(data.buffer, data.byteOffset, data.byteLength) as unknown as ExcelLoadInput);
  } catch (e) {
    throw new ImportFormatError(`Could not read the workbook (${e instanceof Error ? e.message : "unreadable file"}). Save it as .xlsx or export CSV.`);
  }
  const out: SheetData[] = [];
  wb.eachSheet((ws) => {
    const records: { rowNumber: number; cells: string[]; links: Record<number, string> }[] = [];
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const cells: string[] = [];
      const links: Record<number, string> = {};
      const vals = row.values as ExcelJS.CellValue[] | Record<string, ExcelJS.CellValue>;
      const arr: ExcelJS.CellValue[] = Array.isArray(vals) ? vals : [];
      for (let c = 1; c < arr.length; c++) {
        const { text, link } = cellText(arr[c]);
        cells[c - 1] = text;
        if (link) links[c - 1] = link;
      }
      for (let c = 0; c < cells.length; c++) if (cells[c] === undefined) cells[c] = "";
      records.push({ rowNumber, cells, links });
    });
    const sheet = buildSheet(ws.name, records);
    if (sheet) out.push(sheet);
  });
  return out;
}

/** A CSV file as a single sheet. Record numbers stand in for row numbers (header = 1). */
export function readCsvSheet(data: Uint8Array, sheetName: string): SheetData | null {
  const records = parseCsv(decodeCsvBuffer(data)).map((cells, i) => ({ rowNumber: i + 1, cells }));
  return buildSheet(sheetName, records);
}

/** Detect the upload format from its name and leading bytes. */
export function detectFormat(fileName: string, data: Uint8Array): "xlsx" | "csv" {
  const lower = fileName.toLowerCase();
  const zip = data.length >= 4 && data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04;
  const ole = data.length >= 8 && data[0] === 0xd0 && data[1] === 0xcf && data[2] === 0x11 && data[3] === 0xe0;
  if (/\.xls$/.test(lower) || ole) throw new ImportFormatError("Old .xls workbooks are not supported. Save it as .xlsx or export each tab as CSV.");
  if (/\.(xlsx|xlsm)$/.test(lower)) {
    if (!zip) throw new ImportFormatError("This .xlsx file is not a valid workbook.");
    return "xlsx";
  }
  if (/\.(csv|tsv|txt)$/.test(lower)) return "csv";
  if (zip) return "xlsx";
  if (data.includes(0) && !(data[0] === 0xff || data[0] === 0xfe)) throw new ImportFormatError("Upload a .xlsx workbook or a .csv file.");
  return "csv";
}

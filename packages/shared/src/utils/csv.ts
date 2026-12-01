export interface CsvRow {
  [key: string]: string;
}

/**
 * Lightweight RFC-4180 CSV parser supporting quoted fields, escaped quotes (""),
 * and embedded newlines inside quoted cells.
 */
export function parseCsv(csvText: string): { headers: string[]; rows: CsvRow[] } {
  const records: string[][] = [];
  let currentField = '';
  let currentRow: string[] = [];
  let inQuotes = false;

  const text = csvText.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentField.trim());
      records.push(currentRow);
      currentRow = [];
      currentField = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentField.trim());
      records.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    records.push(currentRow);
  }

  const nonEmpty = records.filter((r) => r.some((cell) => cell.length > 0));
  if (nonEmpty.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = nonEmpty[0]!.map((h) => h.toLowerCase().trim());
  const rows: CsvRow[] = [];

  for (let r = 1; r < nonEmpty.length; r++) {
    const rowValues = nonEmpty[r]!;
    const obj: CsvRow = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (key) {
        obj[key] = rowValues[c] ?? '';
      }
    }
    rows.push(obj);
  }

  return { headers, rows };
}

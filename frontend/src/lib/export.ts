/**
 * Data export: current view -> CSV / JSON downloads. No server round-trip;
 * everything the UI holds is serialised in the browser.
 */

function download(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // give the browser a tick to start the download before revoking
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function csvCell(v: unknown): string {
  if (v == null) return "";
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [
    headers.map(csvCell).join(","),
    ...rows.map((r) => r.map(csvCell).join(",")),
  ].join("\n");
}

function stamp(): string {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
}

export function downloadCsv(filename: string, headers: string[], rows: unknown[][]): void {
  download(`${filename}-${stamp()}.csv`, toCsv(headers, rows), "text/csv");
}

export function downloadJson(filename: string, payload: unknown): void {
  download(
    `${filename}-${stamp()}.json`,
    JSON.stringify(payload, null, 2),
    "application/json"
  );
}

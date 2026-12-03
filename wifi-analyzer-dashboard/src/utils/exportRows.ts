// [T1] Export table rows as CSV or JSON (pure helpers + a browser download).

/** One CSV field: quoted when it holds a comma, quote or line break. Arrays
 *  are joined with "; ", objects JSON-encoded, null/undefined → empty. */
export const csvField = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  const text = Array.isArray(value)
    ? value.map((v) => (typeof v === "object" ? JSON.stringify(v) : String(v))).join("; ")
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** CSV with a header row; columns are the union of keys, in first-seen order. */
export const toCsv = (rows: Record<string, unknown>[]): string => {
  const columns: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); columns.push(k); }
  const lines = [columns.map(csvField).join(",")];
  for (const r of rows) lines.push(columns.map((c) => csvField(r[c])).join(","));
  return lines.join("\r\n") + "\r\n";
};

/** "aps-2026-12-03T10-15" — sortable and safe as a file name. */
export const exportFileName = (base: string, now = new Date()): string =>
  `${base}-${now.toISOString().slice(0, 16).replace(/:/g, "-")}`;

export const downloadText = (fileName: string, text: string, mime: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
};

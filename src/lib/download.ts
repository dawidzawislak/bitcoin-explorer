/** Triggers a browser download of `content`. */
export function downloadFile(filename: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** `bfe-<name>-2026-12-04T18-30-00Z` */
export function timestampedName(name: string, ext: string, now = new Date()): string {
  return `bfe-${name}-${now.toISOString().replace(/\.\d+Z$/, "Z").replace(/:/g, "-")}.${ext}`;
}

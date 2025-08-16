export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function tokenizeForHighlight(q?: string): string[] {
  if (!q) return [];
  const raw = q
    .split(/\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const t of raw) {
    const low = t.toLowerCase();
    if (!seen.has(low)) {
      seen.add(low);
      tokens.push(t);
    }
  }
  // Sort longer-first to avoid nested replacements
  tokens.sort((a, b) => b.length - a.length);
  return tokens;
}

export function highlightEscapedText(escapedHtmlText: string, q?: string): string {
  const tokens = tokenizeForHighlight(q);
  if (tokens.length === 0) return escapedHtmlText;
  let out = escapedHtmlText;
  for (const t of tokens) {
    const pattern = new RegExp(`(${escapeRegex(t)})`, "gi");
    out = out.replace(pattern, '<mark>$1</mark>');
  }
  return out;
}

export function buildSimpleTableHtml(rows: Array<Record<string, unknown>>, opts?: { headerOrder?: string[]; highlightQuery?: string; highlightRowNo?: number; rowNoAccessor?: (row: Record<string, unknown>) => number | undefined; }): string {
  if (!rows || rows.length === 0) {
    return '<div class="text-sm text-zinc-500">Inga rader att visa</div>';
  }
  // Collect headers
  const headerSet = new Set<string>();
  for (const r of rows) {
    Object.keys(r).forEach((k) => headerSet.add(k));
  }
  const headers = (opts?.headerOrder || []).filter((h) => headerSet.has(h));
  for (const h of headerSet) {
    if (!headers.includes(h)) headers.push(h);
  }

  const thead = `<thead><tr>${headers.map((h) => `<th class="px-3 py-2 text-left text-xs font-medium text-zinc-600 bg-zinc-50 border-b">${escapeHtml(h)}</th>`).join('')}</tr></thead>`;

  const tbody = rows.map((r) => {
    const rowNo = opts?.rowNoAccessor?.(r);
    const isHighlighted = opts?.highlightRowNo !== undefined && rowNo === opts.highlightRowNo;
    const tds = headers.map((h) => {
      const v = r[h];
      const text = v === null || v === undefined ? '' : String(v);
      const cellEscaped = escapeHtml(text);
      const cellHighlighted = highlightEscapedText(cellEscaped, opts?.highlightQuery);
      return `<td class="px-3 py-2 text-sm border-b align-top">${cellHighlighted}</td>`;
    }).join('');
    return `<tr class="${isHighlighted ? 'bg-yellow-50' : ''}">${tds}</tr>`;
  }).join('');

  return `<div class="overflow-x-auto"><table class="w-full text-sm">${thead}<tbody>${tbody}</tbody></table></div>`;
} 
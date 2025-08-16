import { createHash } from 'crypto';

export type ChunkMetadata = {
	page?: number;
	row_no?: number;
	heading?: string;
	language?: string;
	// passthrough extras like sheet etc.
	[key: string]: unknown;
};

export type TextChunk = { content: string; metadata: ChunkMetadata };

function approximateTokenCount(text: string): number {
	// Rough heuristic: ~4 chars per token average across latin languages
	const clean = (text || '').replace(/\s+/g, ' ').trim();
	return Math.ceil(clean.length / 4);
}

function detectLanguageLight(text: string): 'sv' | 'en' | 'unknown' {
	const t = (text || '').toLowerCase();
	if (!t) return 'unknown';
	const swedishSignals = [/\boch\b/, /\bär\b/, /\benh\b/, /\bför\b/, /å|ä|ö/];
	const englishSignals = [/\band\b/, /\bis\b/, /\bthe\b/, /\bfor\b/];
	let svHits = 0; let enHits = 0;
	for (const r of swedishSignals) if (r.test(t)) svHits++;
	for (const r of englishSignals) if (r.test(t)) enHits++;
	if (svHits >= 2 && svHits >= enHits) return 'sv';
	if (enHits >= 2 && enHits > svHits) return 'en';
	if (/[åäö]/.test(t)) return 'sv';
	return 'unknown';
}

function extractHeading(lines: string[]): string | undefined {
	// Heuristic: first non-empty line that looks like a heading (short, title-case, or ALLCAPS)
	for (const line of lines) {
		const l = line.trim();
		if (!l) continue;
		const isAllCaps = /^[A-ZÅÄÖ0-9 \-_:]{3,}$/.test(l) && /[A-ZÅÄÖ]/.test(l);
		const isTitleLike = /\b[A-ZÅÄÖ][^.!?]{0,80}$/.test(l) && !/[.!?]$/.test(l);
		if (l.length <= 100 && (isAllCaps || isTitleLike)) return l.slice(0, 120);
	}
	return undefined;
}

export function chunkText(params: { text: string; targetTokens?: number; overlapTokens?: number; preserveHeadings?: boolean; }): { chunks: TextChunk[] } {
	const { text, targetTokens = 400, overlapTokens = 80, preserveHeadings = true } = params;
	const normalized = (text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
	if (!normalized) return { chunks: [] };

	const maxTokens = Math.max(150, targetTokens);
	const overlap = Math.max(0, Math.min(Math.floor(maxTokens * 0.25), overlapTokens));

	const paragraphs = normalized.split(/\n\n+/);
	const out: TextChunk[] = [];
	let buffer: string[] = [];
	let bufferTokens = 0;
	let carry: string = '';

	const flush = () => {
		if (buffer.length === 0) return;
		const content = buffer.join('\n\n');
		const lines = content.split('\n');
		const heading = preserveHeadings ? extractHeading(lines.slice(0, 4)) : undefined;
		out.push({ content, metadata: { heading, language: detectLanguageLight(content) } });
		// Prepare carry overlap
		if (overlap > 0) {
			let taken = '';
			const parts = content.split(/(?<=[.!?])\s+/);
			for (let i = parts.length - 1; i >= 0; i--) {
				const next = parts[i] + (taken ? ' ' + taken : '');
				if (approximateTokenCount(next) >= overlap) break;
				taken = next;
			}
			carry = taken;
		} else {
			carry = '';
		}
		buffer = [];
		bufferTokens = 0;
	};

	for (const para of paragraphs) {
		const sentences = para.split(/(?<=[\.!?])\s+(?=[A-ZÅÄÖ]|\d)/);
		for (const s of sentences) {
			const segment = buffer.length === 0 && carry ? (carry + (carry.endsWith('\n\n') ? '' : '\n\n') + s) : s;
			const t = approximateTokenCount(segment);
			if (bufferTokens + t <= maxTokens || bufferTokens < Math.max(50, Math.floor(maxTokens * 0.6))) {
				if (buffer.length === 0 && carry) {
					buffer.push(carry);
					carry = '';
				}
				buffer.push(s);
				bufferTokens = approximateTokenCount(buffer.join('\n\n'));
			} else {
				flush();
				buffer.push(s);
				bufferTokens = approximateTokenCount(buffer.join('\n\n'));
			}
		}
		if (approximateTokenCount(buffer.join('\n\n')) >= maxTokens * 0.9) flush();
	}

	flush();
	return { chunks: out };
}

export function chunkCsvRows(rows: Array<Record<string, unknown>>, opts?: { sheet?: string; groupSize?: number }): { chunks: TextChunk[] } {
	const sheet = opts?.sheet;
	const groupSize = Math.max(1, Math.min(5, opts?.groupSize || 1));
	const chunks: TextChunk[] = [];
	let group: { content: string; metas: ChunkMetadata[] }[] = [];
	function rowToText(row: Record<string, unknown>): string {
		return Object.entries(row)
			.filter(([_, v]) => v !== null && v !== undefined && String(v).trim() !== '')
			.map(([k, v]) => `${k}: ${String(v).trim()}`)
			.join(', ');
	}
	for (let i = 0; i < rows.length; i++) {
		const row = rows[i];
		const content = rowToText(row);
		const metadata: ChunkMetadata = { row_no: i + 1, ...(sheet ? { sheet } : {}), language: detectLanguageLight(content) };
		group.push({ content, metas: [metadata] });
		if (group.length >= groupSize) {
			for (const item of group) {
				chunks.push({ content: item.content, metadata: item.metas[0] });
			}
			group = [];
		}
	}
	// flush rest
	for (const item of group) chunks.push({ content: item.content, metadata: item.metas[0] });
	return { chunks };
}

export function hashContent(content: string): string {
	return createHash('sha1').update(content || '').digest('hex');
} 
import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseServer } from '@/lib/supabaseServer';
import { buildSimpleTableHtml, escapeHtml, highlightEscapedText } from '@/lib/highlight';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type ChunkRow = { id: string; content: string | null; metadata: Record<string, unknown> | null; chunk_index?: number | null };

type TypedRow = Record<string, unknown> & { __row_no?: number; __sheet?: string };

function detectKind(mime?: string | null): 'csv' | 'pdf' | 'docx' | 'txt' | 'unknown' {
	if (!mime) return 'unknown';
	const m = mime.toLowerCase();
	if (m.includes('csv') || m.includes('spreadsheet')) return 'csv';
	if (m.includes('pdf')) return 'pdf';
	if (m.includes('wordprocessingml') || m.includes('officedocument')) return 'docx';
	if (m.includes('text')) return 'txt';
	return 'unknown';
}

function parseNumber(input: string | null): number | undefined {
	if (!input) return undefined;
	const n = Number(input);
	return Number.isFinite(n) ? n : undefined;
}

function toTypedRows(rows: ChunkRow[]): TypedRow[] {
	return rows.map((r) => {
		const md = (r.metadata || {}) as Record<string, unknown>;
		const kv = md['kv'] as Record<string, unknown> | undefined;
		const row_no = md['row_no'] as number | undefined;
		const sheetName = md['sheet'] as string | undefined;
		if (kv && Object.keys(kv).length > 0) {
			return { ...kv, __row_no: row_no, __sheet: sheetName } as TypedRow;
		}
		const content = String(r.content || '');
		const obj: Record<string, unknown> = {};
		for (const part of content.split(/\s*,\s*/)) {
			const m = part.match(/^([^:]+):\s*(.*)$/);
			if (m) obj[m[1].trim()] = m[2].trim();
		}
		return { ...obj, __row_no: row_no, __sheet: sheetName } as TypedRow;
	});
}

function stripInternal(row: TypedRow): Record<string, unknown> {
	const { __row_no: _r, __sheet: _s, ...rest } = row;
	return rest;
}

export async function GET(req: NextRequest) {
	const { supabase, res } = createSupabaseServer(req);
	const { searchParams } = new URL(req.url);
	const documentId = searchParams.get('documentId');
	const chunkId = searchParams.get('chunkId');
	const sheet = searchParams.get('sheet') || undefined;
	const rowNo = parseNumber(searchParams.get('rowNo'));
	const q = searchParams.get('q') || undefined;

	if (!documentId) {
		return NextResponse.json({ error: 'documentId is required' }, { status: 400, headers: res.headers });
	}

	// Fetch document
	const { data: docRow, error: docErr } = await supabase
		.from('documents')
		.select('id,title,mime_type')
		.eq('id', documentId)
		.single();
	if (docErr || !docRow) {
		return NextResponse.json({ error: 'Document not found' }, { status: 404, headers: res.headers });
	}

	const kind = detectKind(docRow.mime_type);

	// If a specific chunk is requested
	if (chunkId) {
		const { data: chunk, error: chErr } = await supabase
			.from('chunks')
			.select('id, content, chunk_index, metadata')
			.eq('id', chunkId)
			.single();
		if (chErr || !chunk) {
			return NextResponse.json({ error: 'Chunk not found' }, { status: 404, headers: res.headers });
		}
		const escaped = escapeHtml(String((chunk as unknown as ChunkRow).content || ''));
		const highlighted = highlightEscapedText(escaped, q);
		const html = `<div class="prose prose-zinc max-w-none"><pre class="whitespace-pre-wrap">${highlighted}</pre></div>`;
		return NextResponse.json({
			document: { id: docRow.id, title: docRow.title, mime_type: docRow.mime_type },
			kind,
			html,
			meta: { chunk_index: (chunk as unknown as ChunkRow).chunk_index ?? undefined }
		}, { headers: res.headers });
	}

	// CSV path: build a simple table from row chunks
	if (kind === 'csv') {
		// Try to fetch chunks for this document, optionally filter by sheet
		let query = supabase
			.from('chunks')
			.select('id, content, metadata')
			.eq('document_id', documentId)
			.order('id', { ascending: true });
		// We cannot reliably order by JSON path across all setups; we'll sort in memory
		if (sheet) {
			query = query.contains('metadata', { sheet });
		}
		const { data: rows, error: rowsErr } = await query;
		if (rowsErr || !rows) {
			return NextResponse.json({ error: 'Kunde inte hämta CSV-rader' }, { status: 500, headers: res.headers });
		}
		const rowsData: ChunkRow[] = (rows as unknown as ChunkRow[]) || [];
		const typedRows = toTypedRows(rowsData);

		// Sort by row_no if present
		typedRows.sort((a, b) => {
			const ra = a.__row_no;
			const rb = b.__row_no;
			if (ra === undefined && rb === undefined) return 0;
			if (ra === undefined) return 1;
			if (rb === undefined) return -1;
			return ra - rb;
		});

		let windowed = typedRows;
		if (rowNo !== undefined) {
			// +/- 7 rows around
			const idx = typedRows.findIndex((r) => r.__row_no === rowNo);
			const start = Math.max(0, (idx === -1 ? 0 : idx) - 7);
			const end = Math.min(typedRows.length, (idx === -1 ? 0 : idx) + 8);
			windowed = typedRows.slice(start, end);
		}

		const headerOrder = Object.keys(windowed[0] || {}).filter((k) => !k.startsWith('__'));
		const html = buildSimpleTableHtml(
			windowed.map((r) => stripInternal(r)),
			{
				headerOrder,
				highlightQuery: q,
				highlightRowNo: rowNo,
				rowNoAccessor: (row) => (row as TypedRow).__row_no,
			}
		);

		return NextResponse.json({
			document: { id: docRow.id, title: docRow.title, mime_type: docRow.mime_type },
			kind: 'csv',
			html,
			meta: { sheet, row_no: rowNo }
		}, { headers: res.headers });
	}

	// Generic: show first 2-3 chunks as excerpt
	const { data: chunks, error: chErr } = await supabase
		.from('chunks')
		.select('id, content, chunk_index')
		.eq('document_id', documentId)
		.order('chunk_index', { ascending: true })
		.limit(3);
	if (chErr || !chunks || chunks.length === 0) {
		return NextResponse.json({
			document: { id: docRow.id, title: docRow.title, mime_type: docRow.mime_type },
			kind,
			html: '<div class="text-sm text-zinc-500">Ingen förhandsvisning tillgänglig</div>'
		}, { headers: res.headers });
	}
	const combined = (chunks as unknown as ChunkRow[]).map((c) => String(c.content || '')).join('\n\n');
	const escaped = escapeHtml(combined);
	const highlighted = highlightEscapedText(escaped, q);
	const html = `<div class="prose prose-zinc max-w-none"><pre class="whitespace-pre-wrap">${highlighted}</pre></div>`;
	return NextResponse.json({
		document: { id: docRow.id, title: docRow.title, mime_type: docRow.mime_type },
		kind,
		html,
		meta: (chunks as unknown as ChunkRow[])[0]?.chunk_index !== undefined ? { chunk_index: (chunks as unknown as ChunkRow[])[0].chunk_index as number } : undefined
	}, { headers: res.headers });
} 
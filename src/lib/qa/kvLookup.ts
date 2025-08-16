/* eslint-disable @typescript-eslint/no-explicit-any */
import { detectEntity, detectKey, type CanonicalKey } from './entityKey';

export type KVFact = { entity: string; key: string; value: string; docId: string; location: string };
export type KVCitation = { title: string; location: string; documentId: string };

type SupabaseLike = {
	from(table: string): {
		select(columns: string): any;
		insert?: (values: unknown) => any;
		update?: (values: unknown) => any;
		eq?: (column: string, value: unknown) => any;
		in?: (column: string, values: unknown[]) => any;
		ilike?: (column: string, pattern: string) => any;
		limit?: (n: number) => any;
	};
};

function pickValue(kv: Record<string, unknown>, key: CanonicalKey): string {
	const candidates: Record<CanonicalKey, string[]> = {
		betaldagar: [ 'betaldagar','betalningsdagar','payment terms','terms','net_terms','nettodagar','förfallodagar' ].map(s=>s.toLowerCase().replace(/[\s-]+/g,'_')),
		service_fee: [ 'service fee','servicefee','service_fee','avgift','serviceavgift' ].map(s=>s.toLowerCase().replace(/[\s-]+/g,'_')),
		po_marking: [ 'po/customer marking','po marking','customer marking','kodsträng','markning','markering','po','ebd','sap' ].map(s=>s.toLowerCase().replace(/[\s-]+/g,'_')),
		your_reference: [ 'your reference','referens','reference','referensperson','att' ].map(s=>s.toLowerCase().replace(/[\s-]+/g,'_')),
	};
	const keys = new Set<string>([key, ...(candidates[key] || [])]);
	for (const k of Object.keys(kv)) {
		const kk = k.toLowerCase().trim();
		const norm = kk.replace(/[\s-]+/g,'_');
		if (keys.has(norm as CanonicalKey)) {
			const v = kv[k];
			if (v === null || v === undefined) return '';
			return String(v);
		}
	}
	return '';
}

export async function kvLookup(orgId: string, question: string, supabase: SupabaseLike): Promise<null | { facts: KVFact[], citations: KVCitation[] } > {
	const entity = detectEntity(question);
	const key = detectKey(question);
	if (!entity && !key) return null;

	// First, try structured doc_kv_index if both entity and key exist
	if (entity && key) {
		const { data, error } = await (supabase as any)
			.from('doc_kv_index')
			.select('entity,key,value,sheet,row_no,document_id,documents(title)')
			.eq('org_id', orgId)
			.ilike('entity', `%${entity}%`)
			.in('key', [key, key.replace(/\s+/g,'_')])
			.limit(5);
		if (!error && data && data.length > 0) {
			const facts: KVFact[] = [];
			const citations: KVCitation[] = [];
			for (const r of data as Array<{ entity?: string; key: string; value?: string; sheet?: string; row_no?: number; document_id: string; documents?: { title?: string } }>) {
				facts.push({ entity: r.entity || entity, key: r.key, value: r.value ?? '', docId: r.document_id, location: r.sheet ? `${r.sheet} rad ${r.row_no ?? ''}`.trim() : (r.row_no ? `Rad ${r.row_no}` : 'Del 1') });
				citations.push({ title: r.documents?.title || '', location: r.sheet ? `${r.sheet} rad ${r.row_no ?? ''}`.trim() : (r.row_no ? `Rad ${r.row_no}` : 'Del 1'), documentId: r.document_id });
			}
			return { facts, citations };
		}
	}

	// Fallback: scan chunks for spreadsheet-like content or metadata
	const { data: chunkRows } = await (supabase as any)
		.from('chunks')
		.select('id, document_id, content, metadata, documents(title, mime_type)')
		.ilike('content', entity ? `%${entity}%` : '%')
		.limit(50);

	if (!chunkRows || (chunkRows as unknown[]).length === 0) return null;

	const facts: KVFact[] = [];
	const citations: KVCitation[] = [];

	for (const row of chunkRows as Array<{ id: string; document_id: string; content: string; metadata?: Record<string, unknown>; documents?: { title?: string; mime_type?: string } }>) {
		const title = row.documents?.title || '';
		const md = (row.metadata || {}) as Record<string, unknown>;
		const kv = md['kv'] as Record<string, unknown> | undefined;
		const sheet = md['sheet'] as string | undefined;
		const rno = md['row_no'] as number | undefined;
		let found = false;

		if (kv && (entity || key)) {
			const contentHasEntity = entity ? String(row.content || '').toLowerCase().includes(entity) : true;
			if (contentHasEntity) {
				if (key) {
					const value = pickValue(kv, key);
					facts.push({ entity: entity || '', key, value, docId: row.document_id, location: sheet ? `${sheet} rad ${rno ?? ''}`.trim() : (rno ? `Rad ${rno}` : 'Del 1') });
					citations.push({ title, location: sheet ? `${sheet} rad ${rno ?? ''}`.trim() : (rno ? `Rad ${rno}` : 'Del 1'), documentId: row.document_id });
					found = true;
				} else {
					const keys: CanonicalKey[] = ['betaldagar','service_fee','po_marking','your_reference'];
					for (const k of keys) {
						const value = pickValue(kv, k);
						if (value !== undefined) {
							facts.push({ entity: entity || '', key: k, value, docId: row.document_id, location: sheet ? `${sheet} rad ${rno ?? ''}`.trim() : (rno ? `Rad ${rno}` : 'Del 1') });
							citations.push({ title, location: sheet ? `${sheet} rad ${rno ?? ''}`.trim() : (rno ? `Rad ${rno}` : 'Del 1'), documentId: row.document_id });
							found = true;
						}
					}
				}
			}
		}

		if (!found) {
			// As a last resort, if sheet/row_no exist, still cite it
			if (sheet || rno) {
				citations.push({ title, location: sheet ? `${sheet} rad ${rno ?? ''}`.trim() : (rno ? `Rad ${rno}` : 'Del 1'), documentId: row.document_id });
			}
		}
	}

	return facts.length || citations.length ? { facts, citations } : null;
} 
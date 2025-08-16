import OpenAI from 'openai';
import { createSupabaseServer } from './supabaseServer';

export type SearchResult = {
	id: string;
	document_id: string;
	title: string;
	content: string;
	score: number; // normalized [0,1]
	provenance: 'dense' | 'lexical';
	location?: string;
};

type DenseRow = { id?: string; document_id: string; title: string; content: string; distance?: number; score?: number; location?: string };
type LexRow = { id?: string; document_id: string; title: string; content: string; ts_rank?: number; location?: string };

type SupabaseClient = ReturnType<typeof createSupabaseServer>['supabase'];

export async function denseSearch(params: { supabase: SupabaseClient; queryEmbedding: number[]; topK?: number }): Promise<SearchResult[]> {
	const { supabase, queryEmbedding, topK = 50 } = params;
	// Ensure we have 3072 dimensions for text-embedding-3-large
	if (queryEmbedding.length !== 1536) {
		console.warn(`Expected 1536 dimensions, got ${queryEmbedding.length}`);
	}
	const { data, error } = await (supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: DenseRow[] | null; error: { message?: string } | null }> }).rpc('match_chunks', { query_embedding: queryEmbedding, match_count: topK });
	if (error) {
		console.error('denseSearch error:', error);
		return [];
	}
	return ((data as DenseRow[] | null) || [])
		.map((r) => {
			let score: number = 0.5;
			if (typeof r.score === 'number') score = Math.max(0, Math.min(1, r.score));
			else if (typeof r.distance === 'number') score = Math.max(0, Math.min(1, 1 - r.distance));
			const item: SearchResult = { id: r.id || r.document_id, document_id: r.document_id, title: r.title, content: r.content, score, provenance: 'dense', location: r.location };
			return item;
		});
}

export async function lexicalSearch(params: { supabase: SupabaseClient; queryText: string; languages: string[]; topK?: number }): Promise<SearchResult[]> {
	const { supabase, queryText, languages, topK = 50 } = params;
	const langs = (languages.length ? languages : ['sv','en']).slice(0,2);
	const runs = await Promise.all(langs.map(async (lng) => {
		const { data, error } = await (supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: LexRow[] | null; error: { message?: string } | null }> }).rpc('match_chunks_bm25', { query_text: queryText, lang: lng, match_count: topK });
		if (error) {
			console.error('lexicalSearch error:', error);
			return [] as SearchResult[];
		}
		return ((data as LexRow[] | null) || [])
			.map((r, idx) => {
				const item: SearchResult = { id: (r.id || r.document_id) + `:bm25:${lng}:${idx}`, document_id: r.document_id, title: r.title, content: r.content, score: Math.max(0, Math.min(1, (r.ts_rank ?? 0.5))), provenance: 'lexical', location: r.location };
				return item;
			});
	}));
	return runs.flat();
}

export function rrfFuse(lists: SearchResult[][], k: number = 60): SearchResult[] {
	const RRF_K = 60;
	const scores = new Map<string, { item: SearchResult; rrf: number }>();
	for (const list of lists) {
		for (let i = 0; i < list.length; i++) {
			const it = list[i];
			const add = 1 / (RRF_K + i + 1);
			const prev = scores.get(it.id);
			if (prev) prev.rrf += add; else scores.set(it.id, { item: it, rrf: add });
		}
	}
	return Array.from(scores.values())
		.sort((a,b)=>b.rrf - a.rrf)
		.slice(0, k)
		.map(({ item, rrf }) => ({ ...item, score: Math.min(1, item.score * 0.5 + rrf) }));
}

export async function hybridRetrieve(params: { supabase: SupabaseClient; openai: OpenAI; question: string; topK?: number }): Promise<{ merged: SearchResult[]; logs: Record<string, unknown> }> {
	const { supabase, openai, question, topK = 60 } = params;
	// detect language cheaply
	const q = (question || '').toLowerCase();
	const isSv = /(å|ä|ö|\boch\b|\bär\b|\bför\b)/.test(q);
	const languages = isSv ? ['sv','en'] : ['en','sv'];

	// obtain embeddings with configured model
	const emb = (await openai.embeddings.create({ model: process.env.EMBEDDING_MODEL || 'text-embedding-3-small', input: question })).data[0].embedding as number[];

	const [dense, lex] = await Promise.all([
		denseSearch({ supabase, queryEmbedding: emb, topK: Math.min(50, topK) }),
		lexicalSearch({ supabase, queryText: question, languages, topK: Math.min(50, topK) })
	]);
	const merged = rrfFuse([dense, lex], topK);
	const logs = { dense_top: dense.slice(0, 5).map(x=>x.id), lexical_top: lex.slice(0, 5).map(x=>x.id), rrf_merged: merged.slice(0, 10).map(x=>x.id) } as Record<string, unknown>;
	return { merged, logs };
}

export async function subqueryHybridRetrieve(params: { supabase: SupabaseClient; openai: OpenAI; original: string; translate: boolean; }): Promise<{ items: SearchResult[]; logs: Record<string, unknown> }>{
	const { supabase, openai, original, translate } = params;
	function splitQuestions(input: string): string[] {
		const text = input.trim().replace(/\s+/g, ' ');
		const parts = text.split(/(\?)/);
		let qs: string[] = [];
		for (let i=0;i<parts.length;i+=2) { const part = parts[i]; const qm = parts[i+1]; if (part && part.trim()) qs.push((part + (qm||'')).trim()); }
		if (qs.length <= 1) { const conj = /\s+(och|samt|plus|dessutom|även|också)\s+/gi; qs = text.split(conj).filter(q => q.trim() && !conj.test(q)).slice(0,4); }
		qs = qs.map(q=>q.trim()).filter(q=>q.length>8).slice(0,4);
		return qs.length ? qs : [text];
	}
	async function maybeTranslateToEnglish(input: string): Promise<string> {
		if (!translate) return input;
		try {
			const tr = await openai.chat.completions.create({ model: process.env.CHAT_MODEL || 'gpt-4o-mini', temperature: 0, messages: [ { role: 'system', content: 'Translate to English. Output only translation.' }, { role: 'user', content: input } ] });
			return tr.choices[0]?.message?.content?.trim() || input;
		} catch { return input; }
	}
	const subs = splitQuestions(original);
	const english = await maybeTranslateToEnglish(original);
	const subsEN = splitQuestions(english);
	const [origRun, enRun] = await Promise.all([
		Promise.all(subs.map(q => hybridRetrieve({ supabase, openai, question: q, topK: 30 }))),
		Promise.all(subsEN.map(q => hybridRetrieve({ supabase, openai, question: q, topK: 30 })))
	]);
	const mergedLists: SearchResult[][] = [];
	const logs: Record<string, unknown> = { };
	for (const r of origRun) { mergedLists.push(r.merged); }
	for (const r of enRun) { mergedLists.push(r.merged); }
	const merged = rrfFuse(mergedLists, 60);
	logs['rrf_merged'] = merged.slice(0, 12).map(x=>x.id);
	logs['dense_top'] = (origRun[0]?.merged || []).slice(0,5).map(x=>x.id);
	logs['lexical_top'] = [];
	return { items: merged, logs };
} 
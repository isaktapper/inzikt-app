import { GLOBAL_SYNONYMS, SynonymMap, normalizeHeader } from './synonyms';

export function norm(s: string): string { return s.normalize('NFKC').toLowerCase().trim(); }

// Config surface: can be overridden per org via DB in future; default no-op for V2 consumers
export const ORG_RANKING_RULES: { aliasBoostEnabled?: boolean; synonymsEnabled?: boolean } = { aliasBoostEnabled: false, synonymsEnabled: false };

export function expandQuery(q: string, docSyn?: SynonymMap): string[] {
	const base = norm(q);
	const variants = new Set<string>([base]);
	if (base.includes('-')) variants.add(base.replace(/-/g,' '));
	if (base.includes(' ')) variants.add(base.replace(/\s+/g,'-'));

	if (ORG_RANKING_RULES.synonymsEnabled) {
		const synMap: SynonymMap = { ...GLOBAL_SYNONYMS, ...(docSyn || {}) };
		for (const [canon, syns] of Object.entries(synMap)) {
			const canonNorm = normalizeHeader(canon);
			for (const s of syns) {
				const sNorm = normalizeHeader(s);
				if (base.includes(sNorm)) variants.add(base.replace(sNorm, canonNorm));
				if (base.includes(canonNorm)) variants.add(base.replace(canonNorm, sNorm));
			}
		}
	}
	return Array.from(variants).slice(0, 8);
}

export type RerankChunk = { id: string; document_id: string; content: string; title: string; distance: number; score: number; location?: string };

export function rerankWithAliasBoost(chunks: RerankChunk[], variants: string[], boost = 1.35): RerankChunk[] {
	if (!ORG_RANKING_RULES.aliasBoostEnabled) return chunks.sort((a,b)=>b.score-a.score);
	const qset = new Set(variants.map(norm));
	const out = chunks.map(ch => {
		let s = ch.score;
		const aliasBlock = ch.content.split(/\[Alias\]\s*/i)[1]?.toLowerCase() ?? '';
		if (aliasBlock) {
			const lines = aliasBlock.split('\n').map(x=>x.trim()).filter(Boolean);
			for (const a of lines) { if (qset.has(a)) { s *= boost; break; } }
		}
		const idBlock = ch.content.split(/\[Identifier\]\s*/i)[1]?.split(/\n/)[0] ?? '';
		for (const v of qset) { if (idBlock.toLowerCase().includes(v)) { s += 0.05; break; } }
		return { ...ch, score: s };
	});
	return out.sort((a,b)=>b.score-a.score);
}

export function extractAnswerFromKV(topChunkContent: string, question: string, docSyn?: SynonymMap) {
	const kv = topChunkContent.split(/\[KV\]\s*/i)[1]?.split(/\n/)[0] ?? '';
	const pairs = kv.split('|').map(p=>p.trim()).filter(Boolean).map(p=>p.split('=').map(s=>s.trim())) as [string,string][];
	const headers = pairs.map(([k])=>k);
	const q = norm(question);
	let targetHeader = headers.find(h => q.includes(h));
	if (ORG_RANKING_RULES.synonymsEnabled) {
		const synMap: SynonymMap = { ...GLOBAL_SYNONYMS, ...(docSyn || {}) };
		if (!targetHeader) {
			for (const [canon, syns] of Object.entries(synMap)){
				const cn = normalizeHeader(canon);
				if (q.includes(cn) || syns.some(s=>q.includes(normalizeHeader(s)))) {
					if (headers.includes(cn)) { targetHeader = cn; break; }
					const hit = headers.find(h => h.includes(cn));
					if (hit) { targetHeader = hit; break; }
				}
			}
		}
	}
	const value = pairs.find(([k])=>k===targetHeader)?.[1] ?? null;
	return { targetHeader: targetHeader || null, value, kvLine: kv };
} 
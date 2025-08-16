import OpenAI from 'openai';

export type RankedChunk = { id: string; document_id: string; title: string; content: string; score: number; location?: string };

function truncateForRerank(text: string, maxChars = 380): string {
	const t = (text || '').trim();
	if (t.length <= maxChars) return t;
	return t.slice(0, maxChars) + '…';
}

export async function rerankWithLLM(params: {
	openai: OpenAI;
	items: RankedChunk[];
	query: string;
	model?: string;
	topNIn?: number;
	topNOut?: number;
}): Promise<RankedChunk[]> {
	const { openai, items, query, model = 'gpt-4o-mini', topNIn = 30, topNOut = 12 } = params;
	const take = Math.min(topNIn, items.length);
	const candidates = items.slice(0, take).map((it, idx) => ({ id: it.id, idx, text: truncateForRerank(it.content) }));
	const prompt = `Du får en fråga och ett antal korta kandidatutdrag. Bedöm relevans 0–3 per kandidat (3 = högst).

UTDATAFORMAT (JSON-array, endast detta):
[{"id":"...","rel":0|1|2|3}, ...]

Fråga: ${query}

Kandidater:\n` + candidates.map(c => `[${c.id}] ${c.text}`).join('\n');
	let ratings: Array<{ id: string; rel: number }> = [];
	try {
		const resp = await openai.chat.completions.create({ model, temperature: 0, messages: [ { role: 'system', content: 'Du är en hjälpassistent.' }, { role: 'user', content: prompt } ] });
		const raw = resp.choices[0]?.message?.content || '[]';
		ratings = JSON.parse(raw);
	} catch (e) {
		return items.slice(0, Math.min(topNOut, items.length));
	}
	const byId = new Map<string, number>();
	for (const r of ratings) {
		const rel = Math.max(0, Math.min(3, Number(r.rel)));
		byId.set(String(r.id), rel);
	}
	const rescored = items.slice(0, take).map(it => ({ ...it, score: (byId.get(it.id) ?? 0) + it.score * 0.1 }));
	return rescored.sort((a,b)=>b.score - a.score).slice(0, Math.min(topNOut, rescored.length));
} 
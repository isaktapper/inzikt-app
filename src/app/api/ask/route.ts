import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseServer } from '@/lib/supabaseServer';
import { saveChatHistory } from '@/lib/chatHistory';
import OpenAI from 'openai';
import { expandQuery, rerankWithAliasBoost, extractAnswerFromKV } from '@/lib/retrieval';
import { KEY_ALIASES, normalizeKey } from '@/lib/synonyms';
import { kvLookup } from '@/lib/qa/kvLookup';
import { detectEntity } from '@/lib/qa/entityKey';
import { boostedScore } from '@/lib/qa/rerank';
import { hybridRetrieve, subqueryHybridRetrieve } from '@/lib/retrieval_v2';
import { rerankWithLLM as rerankWithLLM_V2 } from '@/lib/rerank_v2';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type MatchChunk = {
  id: string;
  document_id: string;
  title: string;
  content: string;
  distance: number;
  score: number;
  location?: string;
};

type SourceIndex = {
  [key: string]: {
    doc_id: string;
    title: string;
    part: string;
  };
};

// Type for similar questions returned from org_question_memory matching RPC
type SimilarQuestion = {
  id: string;
  helpful_count: number;
  unhelpful_count: number;
  similarity: number;
  answer_md: string;
  source_ids: unknown;
};

// Configuration constants
const MIN_SCORE = Number(process.env.MIN_SCORE || 0.5);
const TOP_K_PER_SUBQUESTION = Number(process.env.TOP_K_PER_SUBQUESTION || 8);
const MAX_TOTAL_CHUNKS = Number(process.env.MAX_TOTAL_CHUNKS || 6);
const RAG_MMR_K = Number(process.env.RAG_MMR_K || 25);
const RAG_MMR_LAMBDA = Number(process.env.RAG_MMR_LAMBDA || 0.5);

// Question splitting function
function splitQuestions(input: string): string[] {
  // Normalize text and remove extra whitespace
  const text = input.trim().replace(/\s+/g, ' ');
  
  // Split on question marks, but keep them
  const parts = text.split(/(\?)/);
  let questions: string[] = [];
  
  for (let i = 0; i < parts.length; i += 2) {
    const part = parts[i];
    const questionMark = parts[i + 1];
    if (part && part.trim()) {
      questions.push((part + (questionMark || '')).trim());
    }
  }
  
  // If no questions with ? found, try splitting on conjunctions
  if (questions.length <= 1) {
    const conjunctionPattern = /\s+(och|samt|plus|dessutom|även|också)\s+/gi;
    questions = text.split(conjunctionPattern).filter(q => q.trim() && !conjunctionPattern.test(q));
  }
  
  // Clean up and limit
  questions = questions
    .map(q => q.trim())
    .filter(q => q.length > 10) // Filter out very short fragments
    .slice(0, 4); // Max 4 questions
  
  // Always return at least the original question
  return questions.length > 0 ? questions : [text];
}

// MMR Algorithm Implementation
function cosineSimilarity(a: number[], b: number[]): number {
  const dotProduct = a.reduce((sum, val, i) => sum + val * b[i], 0);
  const normA = Math.sqrt(a.reduce((sum, val) => sum + val * val, 0));
  const normB = Math.sqrt(b.reduce((sum, val) => sum + val * val, 0));
  return dotProduct / (normA * normB);
}

type RPCMatch = { id?: string; document_id: string; title: string; content: string; distance?: number; score?: number; location?: string };
function applyMMR(chunks: MatchChunk[], queryEmbedding: number[], k: number, lambda: number): MatchChunk[] {
  const selected: MatchChunk[] = [];
  const remaining = [...chunks];
  
  while (selected.length < k && remaining.length > 0) {
    let bestIdx = 0;
    let bestScore = -Infinity;
    
    for (let i = 0; i < remaining.length; i++) {
      const chunk = remaining[i];
      const querySim = 1 - chunk.distance; // Convert distance to similarity
      
      // Calculate max similarity to already selected chunks
      let maxSimToSelected = 0;
      if (selected.length > 0) {
        // For simplicity, we'll use the distance as a proxy for diversity
        maxSimToSelected = selected.reduce((max, selectedChunk) => {
          // Simple diversity score based on different documents
          const diversityScore = selectedChunk.document_id === chunk.document_id ? 0.8 : 0.1;
          return Math.max(max, diversityScore);
        }, 0);
      }
      
      // MMR score: lambda * query_similarity - (1-lambda) * max_similarity_to_selected
      const mmrScore = lambda * querySim - (1 - lambda) * maxSimToSelected;
      
      if (mmrScore > bestScore) {
        bestScore = mmrScore;
        bestIdx = i;
      }
    }
    
    // Convert to our MatchChunk format
    const selectedChunk = remaining[bestIdx];
    selected.push({
      id: selectedChunk.id || selectedChunk.document_id || `chunk_${selected.length}`,
      document_id: selectedChunk.document_id,
      title: selectedChunk.title,
      content: selectedChunk.content,
      distance: selectedChunk.distance,
      score: 1 - selectedChunk.distance,
      location: selectedChunk.location || `Del ${selected.length + 1}`
    });
    
    remaining.splice(bestIdx, 1);
  }
  
  return selected;
}

function extractEntity(question: string): string | null {
  // 1) försök hitta fras efter "för" eller "hos" eller "om"
  const m = question.match(/(?:för|hos|om)\s+([A-ZÅÄÖ][\wÅÄÖåäö\- ]{1,50})/);
  if (m) return m[1].trim().toLowerCase();
  // 2) ord med versal i början (enkelt antagande)
  const cap = question.match(/([A-ZÅÄÖ][\wÅÄÖåäö\-]{1,50})(?:\s+[A-ZÅÄÖ][\wÅÄÖåäö\-]{1,50})?/);
  if (cap) return cap[0].trim().toLowerCase();
  // 3) fallback på "Vad har (X) för ..."
  const m2 = question.match(/vad\s+har\s+([^?]+?)\s+för\b/i);
  if (m2) return m2[1].trim().toLowerCase();
  return null;
}

function extractKey(question: string): { canonical: string, aliases: string[] } | null {
  const q = question.toLowerCase();
  let best: { canonical: string, aliases: string[], hits: number } | null = null;
  for (const [canon, list] of Object.entries(KEY_ALIASES)) {
    const aliases = Array.from(new Set([canon, ...list])).map(s => s.toLowerCase());
    let hits = 0;
    for (const a of aliases) {
      if (q.includes(a)) hits++;
      // enkel fuzzy: ta bort mellanslag/underscore och jämför
      const comp = a.replace(/[ _-]+/g, '');
      if (q.replace(/[ _-]+/g, '').includes(comp)) hits++;
    }
    if (hits > 0) {
      if (!best || hits > best.hits) best = { canonical: canon, aliases, hits };
    }
  }
  return best ? { canonical: best.canonical, aliases: best.aliases } : null;
}

async function lookupStructuredFact(params: { orgId: string, entity: string, keyAliases: string[], limit?: number }, supabase: ReturnType<typeof createSupabaseServer>['supabase']) {
  const { orgId, entity, keyAliases, limit = 5 } = params;
  const entityLike = `%${entity}%`;
  const normalizedAliases = keyAliases.map(k => normalizeKey(k));
  const { data, error } = await supabase
    .from('doc_kv_index')
    .select('entity,key,value,sheet,row_no,document_id,documents(title)')
    .eq('org_id', orgId)
    .ilike('entity', entityLike)
    .in('key', normalizedAliases)
    .limit(limit);
  if (error) {
    console.error('lookupStructuredFact error:', error);
    return [] as Array<{ entity: string; key: string; value: string; sheet: string|null; row_no: number|null; document_id: string; title: string }>;
  }
  type Row = { entity: string; key: string; value: string; sheet: string|null; row_no: number|null; document_id: string; documents?: { title?: string } };
  return (data as Row[] | null || []).map((r) => ({
    entity: r.entity,
    key: r.key,
    value: r.value,
    sheet: r.sheet,
    row_no: r.row_no,
    document_id: r.document_id,
    title: r.documents?.title || ''
  }));
}

/*
TESTCASE för förbättrad how-to hantering:

Fråga: "Hur döljer jag en leverantör i admin?"
Kontext (engelska): innehåller rubrik "Hide suppliers" + steg med "Unpublished".
Förväntat beteende efter fix:
- LLM ska ge kort punktlista på svenska med minst used_sources=["S1"]
- Rescue mode ska trigga om LLM nekar
- Deterministisk extraktion ska hitta steg som backup

Exempel kontext som ska ge svar:
"[S1] Hide suppliers: Go to admin panel, select supplier, click Unpublished status"
-> Ska ge: "För att dölja en leverantör: - Gå till adminpanelen - Välj leverantören - Klicka på 'Unpublished' status"
*/

export async function POST(req: NextRequest) {
	const { supabase, res } = createSupabaseServer(req);
	try {
		const { data: { user } } = await supabase.auth.getUser();
		if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: res.headers });

		// Hämta användarens org_id via memberships (ta första träffen om flera finns)
		const { data: memberships, error: membershipError } = await supabase
			.from('memberships')
			.select('org_id')
			.eq('user_id', user.id)
			.limit(1);
		
		const membership = memberships?.[0];
		
		console.log('User ID:', user.id);
		console.log('Membership data:', membership);
		console.log('Membership error:', membershipError);
		
		let orgId = membership?.org_id;
		
		if (!orgId) {
			// Fallback: försök hämta från profiles tabellen
			const { data: profile, error: profileError } = await supabase
				.from('profiles')
				.select('organization_id')
				.eq('id', user.id)
				.single();
			
			console.log('Profile fallback:', profile);
			console.log('Profile error:', profileError);
			
			if (profile?.organization_id) {
				orgId = profile.organization_id;
				console.log('Using fallback org_id from profile:', orgId);
			} else {
				return NextResponse.json({ 
					error: 'Användare saknar organisation', 
					debug: { 
						userId: user.id, 
						membership, 
						membershipError: membershipError?.message,
						profile,
						profileError: profileError?.message
					} 
				}, { status: 400, headers: res.headers });
			}
		}

		const body = await req.json().catch(() => ({}));
		const question = body?.question?.toString?.().trim?.();
		if (!question) {
			return NextResponse.json({ error: 'Fråga saknas' }, { status: 400, headers: res.headers });
		}

		const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY! });

		// KV-lookup före RAG via feature flag (only if RAG_V2 is off, to keep v2 agnostic)
		const RAG_V2 = String(process.env.RAG_V2 || 'false').toLowerCase() === 'true';
		const ENABLE_KV = !RAG_V2 && String(process.env.ENABLE_KV_LOOKUP || 'true').toLowerCase() === 'true';
 		const USE_HYBRID = String(process.env.USE_HYBRID || 'true').toLowerCase() === 'true';
 		const HYBRID_RRF_K = Number(process.env.HYBRID_RRF_K || 60);
 		const HYBRID_MATCH_COUNT = Number(process.env.HYBRID_MATCH_COUNT || 30);
		if (ENABLE_KV) {
			const kv = await kvLookup(orgId!, question, supabase);
			if (kv && kv.facts && kv.facts.length > 0) {
				// Bygg kompakt svar. Gruppa per entity och nyckel i punktlista.
				const lines = kv.facts
					.filter(f => f.value !== undefined)
					.map(f => `${f.entity ? (f.entity[0]?.toUpperCase() + f.entity.slice(1)) : ''} — ${f.key.replace(/_/g,' ')}: ${String(f.value).trim()}.`);
				const answer = lines.length === 1 ? lines[0] : lines.join('\n');

				const sources = kv.citations.slice(0, 4).map((c, i) => ({ idx: i + 1, title: c.title, documentId: c.documentId, preview: '', location: c.location }));

				const { data: savedQuestion } = await supabase
					.from('org_question_memory')
					.insert({
						org_id: orgId,
						created_by: user.id,
						question_text: question,
						answer_md: answer + (sources.length ? `\n\nKällor:\n` + sources.map(s=>`- ${s.title}${s.location?`, ${s.location}`:''}`).join('\n') : ''),
						source_ids: sources.map(s=>({ idx: s.idx, title: s.title, documentId: s.documentId, location: s.location })),
						embedding: null,
						helpful_count: 0,
						unhelpful_count: 0
					})
					.select('id')
					.single();

				await saveChatHistory({
					userId: user.id,
					orgId: orgId!,
					question,
					normalizedQuestion: question,
					answer,
					sourceRefs: sources.map(s=>({ idx: s.idx, title: s.title, documentId: s.documentId, location: s.location }))
				}, req);

				const kvResponse = { answer, sources, answerId: savedQuestion?.id, isReused: false };
				console.log("KV LOOKUP RESPONSE:", kvResponse);
				
				return NextResponse.json(kvResponse, { headers: res.headers });
			}
		}

		// V2 branch: fully new hybrid retrieval + LLM rerank
		if (RAG_V2) {
			// Subquery + hybrid retrieval with configurable parameters
			const { items: hybridItems, logs: hybridLogs } = await subqueryHybridRetrieve({ 
				supabase, 
				openai, 
				original: question, 
				translate: true,
				matchCount: HYBRID_MATCH_COUNT,
				rrfK: HYBRID_RRF_K
			});
			const rankedInput = hybridItems.slice(0, 30).map(it => ({ id: it.id, document_id: it.document_id, title: it.title, content: it.content, score: it.score, location: it.location }));
			const reranked = await rerankWithLLM_V2({ openai, items: rankedInput, query: question, model: process.env.CHAT_MODEL || 'gpt-4o-mini', topNIn: 30, topNOut: 12 });

			// Build final list and enrich with chunk metadata (page/row/heading)
			const finalChunks = reranked.slice(0, Math.max(8, Math.min(12, reranked.length)));
			const chunkIds = finalChunks.map(c => c.id);
			const { data: mdRows } = await supabase.from('chunks').select('id, metadata').in('id', chunkIds as string[]);
			const mdById: Record<string, Record<string, unknown>> = {};
			(mdRows as Array<{ id: string; metadata: Record<string, unknown> } | null> || []).forEach(r => { if (r) mdById[r.id] = (r.metadata as Record<string, unknown>) || {}; });
			const sourcesIndex: SourceIndex = {};
			const context = finalChunks.map((chunk, i) => {
				const md = mdById[chunk.id] || {};
				const page = typeof (md.page as unknown) === 'number' ? (md.page as number) : undefined;
				const rowNo = typeof (md.row_no as unknown) === 'number' ? (md.row_no as number) : undefined;
				const heading = typeof (md.heading as unknown) === 'string' ? String(md.heading) : undefined;
				const part = rowNo ? `Rad ${rowNo}` : (page ? `Sida ${page}` : (chunk.location || `Del ${i + 1}`));
				const sourceId = `S${i + 1}`;
				sourcesIndex[sourceId] = { doc_id: chunk.document_id, title: chunk.title, part };
				const headerBits = [`${sourceId}`, `doc_id=${chunk.document_id}`, `title="${chunk.title}"`];
				if (typeof page === 'number') headerBits.push(`page=${page}`);
				if (typeof rowNo === 'number') headerBits.push(`row=${rowNo}`);
				if (heading) headerBits.push(`heading="${heading.replace(/"/g,'\\"')}"`);
				return `[${headerBits.join('|')}]
 ${chunk.content.slice(0, 2000)}`;
			}).join('\n\n');

			const allowedIds = Object.keys(sourcesIndex);
			const sys = `Svara på samma språk som frågan. Använd ENDAST informationen i kontexten. Hitta aldrig på innehåll.\n\nUTDATAFORMAT (strikt JSON):\n{\n  "answer_md": "string",\n  "used_sources": ["S1"],\n  "confidence": "Säker"|"Osäker"\n}\n\nREGLER:\n- used_sources måste vara en delmängd av: ${allowedIds.join(', ')}\n- Om kontext finns måste used_sources ha minst ett ID.\n- Om du anger någon källa i used_sources, sätt confidence till "Säker"; annars "Osäker".\n- Returnera enbart JSON.`;

			const resp = await openai.chat.completions.create({
				model: process.env.CHAT_MODEL || 'gpt-4o-mini',
				temperature: 0.2,
				messages: [
					{ role: 'system', content: sys },
					{ role: 'user', content: `Fråga: ${question}\n\nKontext:\n${context}` }
				]
			});
			const raw = resp.choices[0]?.message?.content || '';
			let parsed: { answer_md?: string; used_sources?: string[]; confidence?: string } = {};
			try { parsed = JSON.parse(raw); } catch { parsed = {}; }
			const allAllowed = new Set<string>(Object.keys(sourcesIndex));
			const requested = Array.isArray(parsed.used_sources) ? parsed.used_sources.filter(id => typeof id === 'string') : [];
			let validUsed = requested.filter(id => allAllowed.has(id));
			let answerText = typeof parsed.answer_md === 'string' ? parsed.answer_md : '';
			let confidenceStr: 'Säker' | 'Osäker' = validUsed.length > 0 ? 'Säker' : (parsed.confidence === 'Osäker' ? 'Osäker' : 'Osäker');

			// Guard: forced-citation if context exists but used_sources empty
			if (finalChunks.length >= 1 && validUsed.length === 0) {
				const rescueContext = finalChunks.slice(0, 3).map((chunk, i) => `[S${i + 1}] ${chunk.content.slice(0, 1200)}`).join('\n\n');
				const rescueAllowed = finalChunks.slice(0, 3).map((_, i) => `S${i + 1}`);
				const guardPrompt = `Extrahera svaret endast från kontexten. Returnera strikt JSON. Om något är relevant, välj minst "S1" i used_sources.\n\nSchema:\n{"answer_md":"string","used_sources":["S1"],"confidence":"Osäker"}`;
				try {
					const g = await openai.chat.completions.create({ model: process.env.CHAT_MODEL || 'gpt-4o-mini', temperature: 0, messages: [ { role: 'system', content: guardPrompt }, { role: 'user', content: `Fråga: ${question}\n\nKontext:\n${rescueContext}` } ] });
					const gRaw = g.choices[0]?.message?.content || '';
					const gParsed = JSON.parse(gRaw);
					if (gParsed?.answer_md && Array.isArray(gParsed?.used_sources) && gParsed.used_sources.length > 0) {
						answerText = gParsed.answer_md;
						validUsed = gParsed.used_sources.filter((id: string) => rescueAllowed.includes(id));
						confidenceStr = 'Osäker';
					}
				} catch {}
				if (validUsed.length === 0) {
					// deterministic minimal extraction
					const keyPatterns = [/(how|hur|steg|step|guide|instruktion)/i, /(click|klicka|select|välj|gå till|go to)/i];
					const sentences: string[] = [];
					for (const ch of finalChunks.slice(0, 2)) {
						for (const s of ch.content.split(/[.!?]\s+/)) {
							if (s.length > 20 && keyPatterns.some(r=>r.test(s))) { sentences.push(s.trim()); if (sentences.length >= 4) break; }
						}
						if (sentences.length >= 4) break;
					}
					if (sentences.length) {
						answerText = `(osäkert)\n` + sentences.map(s=>`- ${s}`).join('\n');
						validUsed = ['S1'];
						confidenceStr = 'Osäker';
					}
				}
			}

			// Build sources output (ensure row/page when available)
			let sources = (validUsed.length ? validUsed : (Object.keys(sourcesIndex).length ? ['S1'] : [])).slice(0, 4).map((sid, i) => {
				const s = sourcesIndex[sid];
				return { idx: i + 1, title: s.title, documentId: s.doc_id, preview: '', location: s.part };
			});
			if (sources.length === 0 && Object.keys(sourcesIndex).length > 0) {
				const firstId = Object.keys(sourcesIndex)[0]; const s = sourcesIndex[firstId];
				sources = [{ idx: 1, title: s.title, documentId: s.doc_id, preview: '', location: s.part }];
				confidenceStr = 'Osäker';
				if (!(answerText||'').trim()) answerText = '(osäkert) Hittade relevant källa, men svaret kunde inte genereras.';
			}

			const apiResponse = { answer: answerText, sources, confidence: (validUsed.length>0 ? 'Säker' : confidenceStr), answerId: undefined, isReused: false, metrics: { ...hybridLogs, rerank_in: rankedInput.slice(0,5).map(r=>r.id), rerank_out: finalChunks.map(c=>c.id), final_used_sources: sources.map(s=>s.idx), guard_mode: validUsed.length ? 'hit' : 'deterministic' } } as const;
			return NextResponse.json(apiResponse, { headers: res.headers });
		}

		// Step 1: Skapa embeddings för frågan med konfigurerad modell
		const questionEmbResp = await openai.embeddings.create({ model: process.env.EMBEDDING_MODEL || 'text-embedding-3-small', input: question });
		const questionEmb = questionEmbResp.data[0].embedding as number[];
		// Vi lagrar large embeddings i org-minnet (DB kolumn vector(3072))
		const memoryEmbeddingVec: number[] = questionEmb;

		// Step 2: Sök efter liknande frågor i org_question_memory
		let similarQuestions: SimilarQuestion[] | null = null;
		const result = await supabase.rpc('match_org_questions', {
			query_embedding: questionEmb,
			org_id_param: orgId,
			match_count: 3,
			min_similarity: 0.8
		}) as { data: SimilarQuestion[] | null; error: { message?: string } | null };
		if (result.error) {
			console.error('match_org_questions error:', result.error);
		}
		similarQuestions = result.data;

		// Step 3: Kontrollera om vi har ett bra tidigare svar att återanvända
		if (similarQuestions && similarQuestions.length > 0) {
			const bestMatch = similarQuestions[0];
			// Återanvänd svar om det har bra feedback-score (fler helpful än unhelpful)
			if (bestMatch.helpful_count > bestMatch.unhelpful_count && bestMatch.similarity > 0.85) {
				console.log(`Återanvänder tidigare svar för liknande fråga. Similarity: ${bestMatch.similarity}`);
				// Uppdatera last_used på originalet
				await supabase.from('org_question_memory').update({ last_used: new Date().toISOString() }).eq('id', bestMatch.id);
				// Skapa en ny post för denna fråga-instans (så användaren kan ge ny feedback)
				const { data: newQuestion } = await supabase
					.from('org_question_memory')
					.insert({
						org_id: orgId,
						created_by: user.id,
						question_text: question,
						answer_md: bestMatch.answer_md,
						source_ids: bestMatch.source_ids || [],
						embedding: memoryEmbeddingVec,
						helpful_count: 0,
						unhelpful_count: 0
					})
					.select('id')
					.single();
				const reusedSourceRefs: unknown[] = Array.isArray(bestMatch.source_ids) ? (bestMatch.source_ids as unknown[]) : [];
				await saveChatHistory({ userId: user.id, orgId: orgId, question, normalizedQuestion: question, answer: bestMatch.answer_md, sourceRefs: reusedSourceRefs }, req);
				
				const reusedResponse = { answer: bestMatch.answer_md, sources: reusedSourceRefs, answerId: newQuestion?.id, isReused: true, confidence: (Array.isArray(reusedSourceRefs) && reusedSourceRefs.length > 0) ? 'Säker' : 'Osäker' };
				console.log("REUSED RESPONSE:", reusedResponse);
				
				return NextResponse.json(reusedResponse, { headers: res.headers });
			}
		}

		// Step 4: Generera nytt svar om inget tidigare svar var lämpligt
		// Split question into sub-questions
		const subQuestions = splitQuestions(question);
		console.log('Sub-questions:', subQuestions);

		// Translate the question to English to improve cross-language retrieval
		async function translateToEnglish(input: string): Promise<string> {
			try {
				const tr = await openai.chat.completions.create({
					model: process.env.CHAT_MODEL || 'gpt-4o-mini',
					temperature: 0,
					messages: [
						{ role: 'system', content: 'Translate the user question to English. Output only the translation text.' },
						{ role: 'user', content: input }
					]
				});
				return tr.choices[0]?.message?.content?.trim() || input;
			} catch {
				return input;
			}
		}

		const questionEN = await translateToEnglish(question);
		const subQuestionsEN = splitQuestions(questionEN);

		// Helpers
		type RpcChunksResult = { data: RPCMatch[] | null; error: { message?: string } | null };

		async function rpcMatchChunks(embeddingVec: number[], queryText: string): Promise<RpcChunksResult> {
			if (USE_HYBRID) {
				// Hybrid RPC combines dense + FTS, fallback to legacy if empty/error
				const { data: hybrid, error: hybridErr } = await supabase.rpc('hybrid_match_chunks', {
					query_text: queryText,
					query_embedding: embeddingVec,
					match_count: HYBRID_MATCH_COUNT,
					rrf_k: HYBRID_RRF_K
				}) as unknown as { data: Array<{ id?: string; document_id: string; title: string; content: string; distance?: number; ts_rank?: number; fused_score?: number }> | null; error: { message?: string } | null };
				if (hybridErr) {
					console.warn('hybrid_match_chunks RPC error, falling back to match_chunks:', hybridErr);
				} else if ((hybrid || []).length > 0) {
					// Map to RPCMatch-like with distance approximated if missing; include fused_score in logs downstream via score
					const mapped = (hybrid || []).map((r) => ({ id: r.id, document_id: r.document_id, title: r.title, content: r.content, distance: typeof r.distance === 'number' ? r.distance : 0.5, score: typeof r.fused_score === 'number' ? Math.max(0, Math.min(1, r.fused_score)) : (typeof r.ts_rank === 'number' ? Math.max(0, Math.min(1, r.ts_rank)) : 0.5) }));
					return { data: mapped as unknown as RPCMatch[], error: null } as RpcChunksResult;
				}
			}
			const result = await supabase.rpc('match_chunks', { query_embedding: embeddingVec, match_count: RAG_MMR_K }) as RpcChunksResult;
			return result;
		}

		async function retrieveFor(subQs: string[], originalText: string): Promise<{ allChunks: MatchChunk[]; bestRaw: MatchChunk | null; bestScore: number }>{
			const localAll: MatchChunk[] = [];
			const seen = new Set<string>();
			let bestRaw: MatchChunk | null = null;
			let bestScore = -Infinity;

			for (let i = 0; i < subQs.length; i++) {
				// Use configured embedding model
				const subEmb = (await openai.embeddings.create({ model: process.env.EMBEDDING_MODEL || 'text-embedding-3-small', input: subQs[i] })).data[0].embedding as number[];
				const { data: subMatches, error: rpcErr } = await rpcMatchChunks(subEmb, originalText || subQs[i]);
				if (rpcErr) { console.error(`match_chunks RPC error for sub-question ${i}:`, rpcErr); }
				if (!subMatches || subMatches.length === 0) continue;

				// Normalize scores/distances
				const normalizedMatches = (subMatches as RPCMatch[]).map((match: RPCMatch, idx: number): MatchChunk => {
					let score: number; let distance: number;
					if (USE_HYBRID && match.score !== undefined) { // when hybrid, score represents fused_score normalized above
						score = match.score;
						distance = (match.distance !== undefined) ? match.distance : (1 - Math.min(0.95, Math.max(0.05, score)));
					} else if (match.score !== undefined) { // legacy path
						score = match.score;
						distance = 1 - match.score;
					} else if (match.distance !== undefined) {
						distance = match.distance;
						score = Math.max(0, 1 - match.distance);
					} else {
						console.warn('No score or distance found, using fallback');
						score = 0.6; distance = 0.4;
					}
					return { id: match.id || match.document_id || `chunk_${i}_${idx}`, document_id: match.document_id, title: match.title, content: match.content, distance, score, location: match.location };
				});

				// Track best raw
				const localBest = normalizedMatches.reduce((a: MatchChunk, b: MatchChunk) => a.score >= b.score ? a : b);
				if (localBest && localBest.score > bestScore) { bestScore = localBest.score; bestRaw = localBest; }

				// Fetch mime types to adjust thresholds
				const docIds = Array.from(new Set(normalizedMatches.map((m: MatchChunk) => m.document_id)));
				const { data: docInfos } = await supabase.from('documents').select('id,mime_type').in('id', docIds as string[]);
				const mimeByDoc: Record<string, string> = {};
				(docInfos as Array<{ id: string; mime_type: string }> | null || []).forEach((d: { id: string; mime_type: string }) => { mimeByDoc[d.id] = d.mime_type || ''; });
				const isCSVMime = (mt: string) => (mt || '').toLowerCase().includes('csv');
				const isDOCXPDFMime = (mt: string) => {
					const lower = (mt || '').toLowerCase();
					return lower.includes('pdf') || lower.includes('docx') || lower.includes('word') || lower.includes('document');
				};
				const hasAnyCSV = (docIds as string[]).some((id: string) => isCSVMime(mimeByDoc[id] || ''));
				const hasAnyDOCXPDF = (docIds as string[]).some((id: string) => isDOCXPDFMime(mimeByDoc[id] || ''));
				
				// Check if this is a how-to question
				const isHowToQuestion = /hur|how|steg|step|guide|manual|instruktion|instruction|procedure/i.test(subQs[i]);
				
				// Adjust topK for how-to questions with DOCX/PDF
				let topKLocal = TOP_K_PER_SUBQUESTION;
				if (hasAnyCSV) {
					topKLocal = Math.min(TOP_K_PER_SUBQUESTION + 4, 12);
				} else if (hasAnyDOCXPDF && isHowToQuestion) {
					topKLocal = Math.min(TOP_K_PER_SUBQUESTION + 2, 10); // Increase for how-to in DOCX/PDF
				}

				// Dynamic thresholding: adjusted for how-to questions
				const filteredHigh = normalizedMatches
					.filter((chunk: MatchChunk) => {
						const mt = mimeByDoc[chunk.document_id] || '';
						let localMin = 0.5;
						if (isCSVMime(mt)) {
							localMin = 0.4;
						} else if (isDOCXPDFMime(mt) && isHowToQuestion) {
							localMin = 0.45; // Lower threshold for how-to in DOCX/PDF
						}
						return chunk.score >= localMin;
					})
					.sort((a: MatchChunk, b: MatchChunk) => b.score - a.score)
					.slice(0, topKLocal);

				const filteredLow = filteredHigh.length > 0 ? filteredHigh : normalizedMatches
					.filter((chunk: MatchChunk) => {
						const mt = mimeByDoc[chunk.document_id] || '';
						let localMinLow = 0.3;
						if (isCSVMime(mt)) {
							localMinLow = 0.2;
						} else if (isDOCXPDFMime(mt) && isHowToQuestion) {
							localMinLow = 0.25; // Lower fallback threshold for how-to
						}
						return chunk.score >= localMinLow;
					})
					.sort((a: MatchChunk, b: MatchChunk) => b.score - a.score)
					.slice(0, topKLocal);

				const pickedChunks = (filteredLow.length > 0 ? filteredLow : normalizedMatches.sort((a: MatchChunk, b: MatchChunk) => b.score - a.score).slice(0, Math.min(3, topKLocal)));
				pickedChunks.forEach((chunk: MatchChunk) => { if (!seen.has(chunk.id)) { seen.add(chunk.id); localAll.push(chunk); } });
			}

			return { allChunks: localAll, bestRaw, bestScore };
		}

		const originalSet = await retrieveFor(subQuestions, question);
		const englishSet = await retrieveFor(subQuestionsEN, questionEN);
		const useEnglish = englishSet.bestScore > originalSet.bestScore;
		const chosenAll = useEnglish ? englishSet.allChunks : originalSet.allChunks;
		const chosenBestRaw = useEnglish ? englishSet.bestRaw : originalSet.bestRaw;

		console.log('Total merged chunks before rerank:', chosenAll.length);

		if (chosenAll.length === 0) {
			const noResultAnswer = 'Det finns ingen information i dina dokument om detta.';
			const { data: savedQuestion } = await supabase
				.from('org_question_memory')
				.insert({ org_id: orgId, created_by: user.id, question_text: question, answer_md: noResultAnswer, source_ids: [], embedding: memoryEmbeddingVec, helpful_count: 0, unhelpful_count: 0 })
				.select('id')
				.single();
			await saveChatHistory({ userId: user.id, orgId: orgId, question: question, normalizedQuestion: question, answer: noResultAnswer, sourceRefs: [] }, req);
			
			const noResultResponse = { answer: noResultAnswer, sources: [], answerId: savedQuestion?.id, isReused: false, confidence: 'Osäker' };
			console.log("NO RESULTS RESPONSE:", noResultResponse);
			
			return NextResponse.json(noResultResponse, { headers: res.headers });
		}

		// Step 4: Group by document and apply caps
		const docGroups = new Map<string, MatchChunk[]>();
		chosenAll.forEach(chunk => {
			if (!docGroups.has(chunk.document_id)) {
				docGroups.set(chunk.document_id, []);
			}
			docGroups.get(chunk.document_id)!.push(chunk);
		});

		// Hämta doc-level synonymer per dokument för query-expansion i rerank + mime types
		const docMetaByDoc: Record<string, { synonyms: Record<string,string[]>; mime_type?: string }> = {};
		for (const docId of docGroups.keys()) {
			const { data: docRow } = await supabase
				.from('documents')
				.select('extra_metadata,mime_type')
				.eq('id', docId)
				.single();
			const syn = (docRow?.extra_metadata?.synonyms) || {};
			docMetaByDoc[docId] = { synonyms: syn, mime_type: docRow?.mime_type };
		}

		// Expandera query mot doc-synonymer och boost:a alias i rerank per dokument
		const rerankedPerDoc: MatchChunk[] = [];
		for (const [docId, chunksArr] of docGroups.entries()) {
			const variants = expandQuery(question, docMetaByDoc[docId]?.synonyms || {});
			const aliasBoosted = rerankWithAliasBoost(chunksArr as unknown as MatchChunk[], variants);
			// Extra boost för entity+key match
			const withEntityBoost = aliasBoosted.map(ch => ({ ...ch, score: boostedScore(ch.score, ch.content, question) }));
			const isCSV = (docMetaByDoc[docId]?.mime_type || '').includes('csv');
			const perDocCap = Math.max(1, Math.ceil(MAX_TOTAL_CHUNKS / docGroups.size) + (isCSV ? 1 : 0));
			rerankedPerDoc.push(...withEntityBoost.slice(0, perDocCap));
		}

		// Fortsätt med befintlig fördelning men utgå från boostad lista
		let finalChunks: MatchChunk[] = rerankedPerDoc
			.sort((a, b) => b.score - a.score)
			.slice(0, MAX_TOTAL_CHUNKS);

		// Entity-filtering for citations and context
		const detectedEntity = detectEntity(question);
		let entityFilteredOut = false;
		if (detectedEntity) {
			const el = detectedEntity.toLowerCase();
			const filtered = finalChunks.filter(c => (c.content || '').toLowerCase().includes(el));
			if (filtered.length >= 1) {
				finalChunks = filtered;
			} else {
				entityFilteredOut = true; // we will append a note later
			}
		}

		// NEW: Minimum chunk guarantee — ensure at least one chunk
		let lowConfidence = false;
		if (finalChunks.length === 0 && chosenBestRaw) {
			finalChunks = [chosenBestRaw];
			lowConfidence = true;
		}

		// NEW: Adjacency expansion — if few chunks, pull neighbor chunks by index to provide full context
		async function expandWithNeighbors(inputChunks: MatchChunk[], maxExtra: number): Promise<MatchChunk[]> {
			const out: MatchChunk[] = [...inputChunks];
			const seen = new Set<string>(out.map(c => c.id));
			for (const base of inputChunks) {
				if (out.length >= MAX_TOTAL_CHUNKS || maxExtra <= 0) break;
				// Fetch chunk_index for the base chunk
				const { data: baseRow } = await supabase
					.from('chunks')
					.select('chunk_index')
					.eq('id', base.id)
					.single();
				const idx: number | undefined = (baseRow as { chunk_index?: number } | null)?.chunk_index;
				if (typeof idx !== 'number') continue;
				const neighborIdxs = [idx - 1, idx + 1].filter(n => n >= 0);
				if (neighborIdxs.length === 0) continue;
				const { data: neighborRows } = await supabase
					.from('chunks')
					.select('id, document_id, content, documents(title)')
					.eq('document_id', base.document_id)
					.in('chunk_index', neighborIdxs as number[])
					.limit(2);
				for (const row of (neighborRows as Array<{ id: string; document_id: string; content: string; documents?: { title?: string } }> | null) || []) {
					if (out.length >= MAX_TOTAL_CHUNKS || maxExtra <= 0) break;
					if (seen.has(row.id)) continue;
					seen.add(row.id);
					out.push({
						id: row.id,
						document_id: row.document_id,
						title: row.documents?.title || base.title,
						content: row.content,
						distance: base.distance ?? 0.5,
						score: Math.max(0, (base.score ?? 0.5) - 0.01),
						location: base.location
					});
					maxExtra -= 1;
				}
			}
			return out;
		}

		if (finalChunks.length < Math.min(3, MAX_TOTAL_CHUNKS)) {
			finalChunks = await expandWithNeighbors(finalChunks, Math.min(MAX_TOTAL_CHUNKS - finalChunks.length, 2));
		}

		console.log('Final chunks after rerank:', finalChunks.length);

		// Step 5: Create source markers and index
		const sourcesIndex: SourceIndex = {};
		const context = finalChunks.map((chunk: MatchChunk, i: number) => {
			const sourceId = `S${i + 1}`;
			sourcesIndex[sourceId] = {
				doc_id: chunk.document_id,
				title: chunk.title,
				part: chunk.location || `Del ${i + 1}`
			};
			return `[${sourceId}|doc_id=${chunk.document_id}|title="${chunk.title}"|part="${chunk.location || `Del ${i + 1}`}" ]\n${chunk.content}`;
		}).join('\n\n');

		console.log('Sources index:', sourcesIndex);

		// NEW: Strict JSON output requirement to ensure citations are machine-readable
		const allowedIds = Object.keys(sourcesIndex);
		const hasChunks = finalChunks.length >= 1;
		const sys = `Du är en svensk assistent. Använd ENDAST informationen i kontexten. Hitta aldrig på innehåll.

		UTDATAFORMAT (obligatoriskt JSON, inget annat innehåll):
		{
		  "answer_md": "string (markdown)",
		  "used_sources": ["S1","S3"],
		  "confidence": "Säker"|"Osäker"
		}

		KRITISKA REGLER:
		- Svara på svenska i fältet answer_md.
		- used_sources MÅSTE vara en delmängd av följande tillåtna ID:n: ${allowedIds.join(', ')}.
		- ${hasChunks ? 'OBLIGATORISKT: Det finns kontext tillgänglig, därför MÅSTE used_sources innehålla minst ett S-id (ex. ["S1"]). Välj den mest relevanta källan.' : 'Om ingen kontext finns, lämna used_sources som tom lista.'}
		- Om kontext innehåller instruktioner/steg som rimligen besvarar frågan: svara kort och konkret med punktlista, och ange minst en källa. Ange INTE att information saknas om kontexten uppenbart täcker frågan.
		- Skriv aldrig att information saknas om du hittar tydliga instruktioner i kontexten.
		- Sätt "confidence" till "Säker" när du anger minst en källa i used_sources, annars "Osäker".
		- Returnera ENDAST valid JSON enligt schemat ovan. Ingen extra text, inga code fences.

		EXEMPEL:
		Fråga: "Hur döljer jag en leverantör?"
		Kontext: "[S1] Hide suppliers: Go to admin panel, select supplier, click Unpublished status"
		Svar: {"answer_md": "För att dölja en leverantör:\n- Gå till adminpanelen\n- Välj leverantören\n- Klicka på 'Unpublished' status", "used_sources": ["S1"], "confidence": "Säker"}`;

		const resp = await openai.chat.completions.create({
			model: process.env.CHAT_MODEL || 'gpt-4o-mini',
			temperature: 0.2,
			messages: [
				{ role: 'system', content: sys },
				{ role: 'user', content: `Originalfråga: ${question}\n\nTillåtna käll-ID:n: ${allowedIds.join(', ')}\n\nDelfrågor: ${subQuestions.join('; ')}\n\nTextutdrag:\n${context}` },
			],
		});

		// NEW: Parse strict JSON and validate citations
		const raw = resp.choices[0]?.message?.content || '';
		console.log("RAW LLM RESPONSE:", raw);
		
		let parsed: { answer_md?: string; used_sources?: string[]; confidence?: string } = {};
		try {
			parsed = JSON.parse(raw);
		} catch {
			parsed = {};
		}

		const allAllowed = new Set<string>(Object.keys(sourcesIndex));
		const requested = Array.isArray(parsed.used_sources) ? parsed.used_sources.filter(id => typeof id === 'string') : [];
		// Guard: only keep valid allowed IDs
		let validUsed = requested.filter(id => allAllowed.has(id));
		let answerText = typeof parsed.answer_md === 'string' ? parsed.answer_md : '';
		let confidenceStr: 'Säker' | 'Osäker' = validUsed.length > 0 ? 'Säker' : (parsed.confidence === 'Osäker' ? 'Osäker' : 'Osäker');

		// RESCUE MODE: Check if LLM denied answering despite having chunks
		const isDenialPattern = /ingen information|hittar inte|kan inte besvara|inte tillräckligt|otydlig|kan inte hitta|information saknas/i;
		const isLikelyDenial = isDenialPattern.test(answerText) && finalChunks.length >= 1 && validUsed.length === 0;
		
		if (isLikelyDenial) {
			console.log("RESCUE MODE TRIGGERED: LLM denied answer despite having chunks. Attempting forced citation...");
			
			// Forced Citation QA with top 3 chunks only
			const topChunks = finalChunks.slice(0, 3);
			const rescueContext = topChunks.map((chunk, i) => {
				const sourceId = `S${i + 1}`;
				return `[${sourceId}] ${chunk.content}`;
			}).join('\n\n');

			const rescueAllowedIds = topChunks.map((_, i) => `S${i + 1}`);
			const rescueSystemPrompt = `Du är en svensk assistent. Extrahera ENDAST konkreta steg som besvarar frågan från kontexten.

		UTDATAFORMAT (obligatoriskt JSON):
		{
		  "answer_md": "string",
		  "used_sources": ["S1"],
		  "confidence": "Osäker"
		}

		STRIKT REGEL: Om några steg/instruktioner finns i kontexten, skriv dem som punktlista på svenska och sätt used_sources till minst ["S1"]. Tillåtna ID:n: ${rescueAllowedIds.join(', ')}.`;

			try {
				const rescueResp = await openai.chat.completions.create({
					model: process.env.CHAT_MODEL || 'gpt-4o-mini',
					temperature: 0.0,
					messages: [
						{ role: 'system', content: rescueSystemPrompt },
						{ role: 'user', content: `Fråga: ${question}\n\nKontext:\n${rescueContext}` }
					]
				});

				const rescueRaw = rescueResp.choices[0]?.message?.content || '';
				console.log("RESCUE MODE RESPONSE:", rescueRaw);
				
				let rescueParsed: { answer_md?: string; used_sources?: string[] } = {};
				try {
					rescueParsed = JSON.parse(rescueRaw);
					if (rescueParsed.answer_md && rescueParsed.used_sources && rescueParsed.used_sources.length > 0) {
						answerText = rescueParsed.answer_md;
						validUsed = rescueParsed.used_sources.filter(id => rescueAllowedIds.includes(id));
						confidenceStr = 'Osäker';
						console.log("RESCUE MODE SUCCESS: Used forced citation response");
					}
				} catch {
					// Fallback to deterministic extraction
					console.log("RESCUE MODE: Forced citation failed, trying deterministic extraction...");
				}
			} catch (e) {
				console.log("RESCUE MODE: API call failed, trying deterministic extraction...", e);
			}

			// Deterministic extraction as last resort
			if (validUsed.length === 0 && finalChunks.length >= 1) {
				console.log("RESCUE MODE: Attempting deterministic extraction...");
				const keywordPatterns = [
					/(hide|unpublish|visibility|publish|dölja|gömma|synlighet|leverantör|supplier)/i,
					/step \d+|steg \d+|\d+\./i,
					/(click|klicka|select|välj|go to|gå till)/i
				];
				
				const extractedSteps: string[] = [];
				for (const chunk of finalChunks.slice(0, 2)) {
					const sentences = chunk.content.split(/[.!?]\s+/).filter(s => s.trim().length > 10);
					for (const sentence of sentences) {
						if (keywordPatterns.some(pattern => pattern.test(sentence))) {
							extractedSteps.push(sentence.trim());
							if (extractedSteps.length >= 3) break;
						}
					}
					if (extractedSteps.length >= 3) break;
				}

				if (extractedSteps.length > 0) {
					answerText = `(osäkert) Baserat på tillgänglig information:\n${extractedSteps.map(step => `- ${step}`).join('\n')}`;
					validUsed = ['S1'];
					confidenceStr = 'Osäker';
					console.log("RESCUE MODE SUCCESS: Used deterministic extraction");
				}
			}
		}

		// Guard behavior per spec
		let finalAnswer = answerText;
		let sources = validUsed
			.slice(0, 4)
			.map((sourceId, i) => {
				const source = sourcesIndex[sourceId];
				return {
					idx: i + 1,
					title: source.title,
					documentId: source.doc_id,
					preview: '',
					location: source.part,
				};
			});

		if (requested.length > 0 && validUsed.length < requested.length) {
			console.warn('Some requested sources were invalid and removed.');
		}

		// Improved fallback: if we have context chunks but no valid sources from the model, auto-attach S1
		if (sources.length === 0 && Object.keys(sourcesIndex).length > 0) {
			console.log("FALLBACK TRIGGERED: No valid sources, but chunks available. Auto-attaching S1");
			const firstId = Object.keys(sourcesIndex)[0]; // 'S1'
			const s = sourcesIndex[firstId];
			sources = [{ idx: 1, title: s.title, documentId: s.doc_id, preview: '', location: s.part }];
			confidenceStr = 'Osäker';
			if (!(finalAnswer || '').trim()) {
				finalAnswer = '(osäkert) Hittade relevant källa, men svaret kunde inte genereras.';
			}
		}

		// Ensure we always have an answer text if we have sources
		if (sources.length > 0 && !(finalAnswer || '').trim()) {
			finalAnswer = '(osäkert) Relevant information hittades, men svaret kunde inte formuleras korrekt.';
			confidenceStr = 'Osäker';
		}

		console.log('Final chunks count:', finalChunks.length);
		console.log('Final sources count:', sources.length);
		console.log("POST-GUARD RESPONSE:", { answer: finalAnswer, sources, validUsed, requested });
		
		// Step 8: Spara nytt svar i org_question_memory
		const sourceIds = sources.map(source => ({
			idx: source.idx,
			title: source.title,
			documentId: source.documentId,
			location: source.location
		}));
		
		const { data: savedQuestion, error: saveError } = await supabase
			.from('org_question_memory')
			.insert({
				org_id: orgId,
				created_by: user.id,
				question_text: question,
				answer_md: finalAnswer,
				source_ids: sourceIds,
				embedding: memoryEmbeddingVec,
				helpful_count: 0,
				unhelpful_count: 0
			})
			.select('id')
			.single();
		
		if (saveError) {
			console.error('Error saving question to memory:', saveError);
		}

		// Logga nytt svar till chat_history
		await saveChatHistory({
			userId: user.id,
			orgId: orgId,
			question: question,
			normalizedQuestion: question,
			answer: finalAnswer,
			sourceRefs: sourceIds
		}, req);
		
		const apiResponse = { 
			answer: finalAnswer, 
			sources,
			answerId: savedQuestion?.id,
			isReused: false,
			confidence: (sources.length > 0 && validUsed.length > 0) ? 'Säker' : confidenceStr
		};
		
		// Validation check
		if (!apiResponse.answer || typeof apiResponse.answer !== 'string') {
			console.error("WARNING: Invalid answer in response:", apiResponse.answer);
			apiResponse.answer = 'Ett tekniskt fel uppstod vid generering av svaret.';
		}
		
		if (!Array.isArray(apiResponse.sources)) {
			console.error("WARNING: Invalid sources in response:", apiResponse.sources);
			apiResponse.sources = [];
		}
		
		console.log("API OUTBOUND RESPONSE:", apiResponse);
		console.log("Response structure validation:", {
			hasAnswer: !!apiResponse.answer,
			answerType: typeof apiResponse.answer,
			sourcesCount: apiResponse.sources?.length || 0,
			sourcesIsArray: Array.isArray(apiResponse.sources)
		});
		
		// Check if client wants streaming
		const isStreamRequest = req.headers.get('accept')?.includes('text/stream');
		
		if (isStreamRequest) {
			// Create a streaming response
			const encoder = new TextEncoder();
			const stream = new ReadableStream({
				start(controller) {
					// Send the answer in chunks to simulate streaming
					const answer = apiResponse.answer;
					const chunkSize = Math.max(1, Math.floor(answer.length / 20)); // Split into ~20 chunks
					let currentIndex = 0;
					
					const sendChunk = () => {
						if (currentIndex >= answer.length) {
							// Send final metadata
							const finalData = {
								sources: apiResponse.sources,
								answerId: apiResponse.answerId,
								isReused: apiResponse.isReused,
								confidence: apiResponse.confidence,
								complete: true
							};
							controller.enqueue(encoder.encode(`data: ${JSON.stringify(finalData)}\n\n`));
							controller.close();
							return;
						}
						
						const chunk = answer.slice(currentIndex, currentIndex + chunkSize);
						currentIndex += chunkSize;
						
						const data = {
							chunk,
							complete: false
						};
						
						controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
						
						// Schedule next chunk with a small delay to simulate real streaming
						setTimeout(sendChunk, 50);
					};
					
					// Start sending chunks
					sendChunk();
				}
			});
			
			return new Response(stream, {
				headers: {
					...res.headers,
					'Content-Type': 'text/stream',
					'Cache-Control': 'no-cache',
					'Connection': 'keep-alive'
				}
			});
		}
		
		return NextResponse.json(apiResponse, { headers: res.headers });
	} catch (e: unknown) {
		const error = e as Error;
		console.error('Ask error:', error?.message || e);
		return NextResponse.json({ error: error?.message ?? 'Ask failed' }, { status: 500, headers: res.headers });
	}
} 
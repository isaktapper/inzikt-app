import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseServer } from '@/lib/supabaseServer';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { extractTextFromFile } from '@/lib/text';
import { chunkText, chunkCsvRows } from '@/lib/chunking';
import OpenAI from 'openai';
import Papa from 'papaparse';
import { profileDocument } from '@/lib/csvProfiler';
import { buildRecordText } from '@/lib/csvNarrative';
import { normalizeHeader, normalizeKey, expand } from '@/lib/synonyms';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isCSVFile(mime: string, filename: string): boolean {
  const lower = mime.toLowerCase();
  const lowerFilename = filename.toLowerCase();
  return lower.includes('csv') || lowerFilename.endsWith('.csv');
}

function guessEntityColumn(headers: string[]): string | null {
  const candidates = ['company','kund','leverantör','client','customer','namn','name','organisation','org','företag','bolag'];
  const normHeaders = headers.map(h => normalizeHeader(h));
  for (const c of candidates) {
    const cc = normalizeHeader(c);
    const hit = normHeaders.find(h => h.includes(cc));
    if (hit) return hit;
  }
  return null;
}

function remapHeaders(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[normalizeHeader(k)] = typeof v === 'string' ? v.trim() : v;
  }
  return out;
}

async function parseCSVToRows(file: Buffer): Promise<Record<string, unknown>[]> {
  const csvText = file.toString('utf8');
  const results = Papa.parse(csvText, { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim() });
  return (results.data as Record<string, unknown>[]).map(r => remapHeaders(r));
}

export async function POST(req: NextRequest) {
  const { supabase, res } = createSupabaseServer(req);
  try {
    const { data: { user }, error: userErr } = await supabase.auth.getUser();
    if (userErr) {
      console.error('Auth getUser error:', userErr);
    }
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: res.headers });
    }

    const form = await req.formData();
    const file = form.get('file') as File | null;
    const titleFromForm = (form.get('title') as string) || '';
    if (!file) {
      return NextResponse.json({ error: 'Missing file' }, { status: 400, headers: res.headers });
    }
    if (file.size > 15 * 1024 * 1024) {
      return NextResponse.json({ error: 'Filen är större än 15 MB' }, { status: 400, headers: res.headers });
    }
    const title = titleFromForm || file.name || 'Uppladdat dokument';
    const mime = file.type || 'application/octet-stream';

    const admin = getSupabaseAdmin();
    const { data: doc, error: docErr } = await admin
      .from('documents')
      .insert({
        user_id: user.id,
        title,
        mime_type: mime,
        size_bytes: file.size,
        status: 'processing',
      })
      .select('*')
      .single();
    if (docErr) {
      console.error('Insert document error:', docErr);
      return NextResponse.json({ error: 'Insert document failed: ' + docErr.message }, { status: 500, headers: res.headers });
    }

    try {
      const buf = Buffer.from(await file.arrayBuffer());
      
      // Check if this is a CSV file for special handling
      if (isCSVFile(mime, file.name)) {
        const rows = await parseCSVToRows(buf);
        
        // Profile the CSV structure
        const sheets = { Sheet1: rows };
        const docProfile = profileDocument(sheets);
        await admin
          .from('documents')
          .update({ extra_metadata: docProfile as unknown })
          .eq('id', doc.id);

        // Create chunks with structured metadata and KV index
        const chunkPayloads: Array<{ content: string; metadata: Record<string, unknown> }> = [];
        const kvRows: Array<{ org_id: string; document_id: string; sheet?: string; row_no: number; entity: string|null; key: string; value: string; norm: Record<string, unknown> }> = [];

        for (const sheet of docProfile.sheets) {
          const sheetRows = sheets[sheet.name as keyof typeof sheets] || [];
          const headers = sheetRows.length > 0 ? Object.keys(sheetRows[0]) : [];
          const entityCol = guessEntityColumn(headers);

          const { chunks } = chunkCsvRows(sheetRows as Array<Record<string, unknown>>, { sheet: sheet.name });
          chunks.forEach((c) => {
            const meta = { ...(c.metadata || {}), sheet: sheet.name } as Record<string, unknown>;
            chunkPayloads.push({ content: c.content, metadata: meta });
          });
          // Build KV index entries from rows (preserve per-row alignment)
          sheetRows.forEach((row: Record<string, unknown>, idx: number) => {
            const kv: Record<string, string> = {};
            for (const [k, v] of Object.entries(row)) {
              kv[normalizeKey(k)] = String(v ?? '').trim();
            }
            const entityVal = entityCol ? String((row as Record<string, unknown>)[entityCol] ?? '').trim().toLowerCase() : '';
            const entity = entityVal || null;
            for (const [k, v] of Object.entries(kv)) {
              const syns = expand(k);
              kvRows.push({
                org_id: '',
                document_id: doc.id,
                sheet: sheet.name,
                row_no: idx + 1,
                entity,
                key: k,
                value: String(v ?? ''),
                norm: { key_synonyms: syns }
              });
            }
          });
        }

        if (chunkPayloads.length === 0) {
          await admin.from('documents').update({ status: 'error' }).eq('id', doc.id);
          return NextResponse.json({ error: 'Kunde inte extrahera data från CSV-filen' }, { status: 400, headers: res.headers });
        }

        // NEW: Standardize embedding model here
        const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY! });
        const rowContents = chunkPayloads.map(c => c.content);
        const embResp = await openai.embeddings.create({ model: process.env.EMBEDDING_MODEL || 'text-embedding-3-small', input: rowContents });
        const embeddings = embResp.data.map(d => d.embedding as number[]);

        // Insert chunks with per-row metadata alignment
        const rowsToInsert = rowContents.map((content, i) => ({
          document_id: doc.id,
          user_id: user.id,
          chunk_index: i,
          content,
          embedding: embeddings[i] as unknown,
          metadata: chunkPayloads[i]?.metadata || null
        }));
        const { error: insErr } = await admin.from('chunks').insert(rowsToInsert);
        if (insErr) {
          console.error('Insert chunks error:', insErr);
          await admin.from('documents').update({ status: 'error' }).eq('id', doc.id);
          return NextResponse.json({ error: 'Insert chunks failed: ' + insErr.message }, { status: 500, headers: res.headers });
        }

        // Insert KV index (try to get org_id from profiles)
        let org_id: string | null = null;
        const { data: userProfile } = await admin.from('profiles').select('organization_id').eq('id', user.id).single();
        org_id = userProfile?.organization_id ?? null;
        if (org_id) {
          const kvRowsWithOrg = kvRows.map(r => ({ ...r, org_id }));
          if (kvRowsWithOrg.length > 0) {
            await admin.from('doc_kv_index').insert(kvRowsWithOrg);
          }
        }

        await admin.from('documents').update({ status: 'ready' }).eq('id', doc.id);
        return NextResponse.json({ ok: true, id: doc.id, title, chunksCreated: chunkPayloads.length }, { headers: res.headers });

      } else {
        // Regular file processing (PDF, DOCX, TXT)
        const { text } = await extractTextFromFile(buf, mime, file.name);
        const { chunks } = chunkText({ text, targetTokens: 400, overlapTokens: 80, preserveHeadings: true });
        if (!chunks?.length) {
          await admin.from('documents').update({ status: 'error' }).eq('id', doc.id);
          return NextResponse.json({ error: 'Kunde inte extrahera text från filen' }, { status: 400, headers: res.headers });
        }
        const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY! });
        const contents = chunks.map(c => c.content);
        const embResp = await openai.embeddings.create({ model: process.env.EMBEDDING_MODEL || 'text-embedding-3-small', input: contents });
        const embeddings = embResp.data.map(d => d.embedding as number[]);

        const rows = chunks.map((ch, i) => ({
          document_id: doc.id,
          user_id: user.id,
          chunk_index: i,
          content: ch.content,
          embedding: embeddings[i] as unknown,
          metadata: ch.metadata as unknown
        }));
        const { error: insErr } = await admin.from('chunks').insert(rows);
        if (insErr) {
          console.error('Insert chunks error:', insErr);
          await admin.from('documents').update({ status: 'error' }).eq('id', doc.id);
          return NextResponse.json({ error: 'Insert chunks failed: ' + insErr.message }, { status: 500, headers: res.headers });
        }

        await admin.from('documents').update({ status: 'ready' }).eq('id', doc.id);
        return NextResponse.json({ ok: true, id: doc.id, title }, { headers: res.headers });
      }

    } catch (e: unknown) {
      const error = e as Error;
      console.error('Process (extract/embed) error:', error?.message || e, error?.stack);
      await admin.from('documents').update({ status: 'error' }).eq('id', doc.id);
      return NextResponse.json({ error: 'Process failed: ' + (error?.message || 'unknown') }, { status: 500, headers: res.headers });
    }

  } catch (e: unknown) {
    const error = e as Error;
    console.error('Upload top-level error:', error?.message || e, error?.stack);
    return NextResponse.json({ error: error?.message ?? 'Upload failed' }, { status: 500, headers: res.headers });
  }
} 
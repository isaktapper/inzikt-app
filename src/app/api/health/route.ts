import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseServer } from '@/lib/supabaseServer';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type HealthCheck = {
  ok: boolean;
  checks: Record<string, unknown>;
};

export async function GET(req: NextRequest) {
  const out: HealthCheck = { ok: true, checks: {} };
  const { supabase, res } = createSupabaseServer(req);

  // 1) Session (serverside)
  const u = await supabase.auth.getUser();
  out.checks.session = !!u.data.user;

  // 2) RLS SELECT documents
  try {
    const { data, error } = await supabase
      .from('documents')
      .select('id,title,status,created_at')
      .limit(1);
    out.checks.documents_select = { ok: !error, error: error?.message || null, rows: data?.length ?? 0 };
  } catch (e: unknown) {
    const error = e as Error;
    out.checks.documents_select = { ok: false, error: error?.message };
  }

  // 3) RLS SELECT chunks
  try {
    const { data, error } = await supabase
      .from('chunks')
      .select('document_id,chunk_index')
      .limit(1);
    out.checks.chunks_select = { ok: !error, error: error?.message || null, rows: data?.length ?? 0 };
  } catch (e: unknown) {
    const error = e as Error;
    out.checks.chunks_select = { ok: false, error: error?.message };
  }

  // 4) Service role sanity (admin-klient kan läsa räknare)
  try {
    const admin = getSupabaseAdmin();
    const { error, count } = await admin
      .from('documents')
      .select('id', { head: true, count: 'exact' });
    out.checks.service_role = { ok: !error, error: error?.message ?? null, count: count ?? null };
  } catch (e: unknown) {
    const error = e as Error;
    out.checks.service_role = { ok: false, error: error?.message };
  }

  // 5) Env
  out.checks.env = {
    hasAnon: !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    hasService: !!process.env.SUPABASE_SERVICE_ROLE_KEY,
    hasOpenAI: !!process.env.OPENAI_API_KEY,
  };

  return NextResponse.json(out, { headers: res.headers });
} 
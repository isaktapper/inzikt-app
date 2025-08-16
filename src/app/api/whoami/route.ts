import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseServer } from '@/lib/supabaseServer';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
	const { supabase, res } = createSupabaseServer(req);
	const { data, error } = await supabase.auth.getUser();
	return NextResponse.json({ user: data?.user ?? null, error: error?.message ?? null }, { headers: res.headers });
} 
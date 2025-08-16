import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';

export const runtime = 'nodejs';

type AuthEvent = 'SIGNED_IN' | 'SIGNED_OUT' | 'TOKEN_REFRESHED' | string;

type SessionPayload = {
	access_token: string;
	refresh_token?: string | null;
};

export async function POST(req: NextRequest) {
	const { event, session } = (await req.json()) as { event: AuthEvent; session?: SessionPayload };
	const res = NextResponse.json({ ok: true });

	const supabase = createServerClient(
		process.env.NEXT_PUBLIC_SUPABASE_URL!,
		process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
		{
			cookies: {
				getAll() {
					return req.cookies.getAll();
				},
				setAll(cookiesToSet) {
					cookiesToSet.forEach(({ name, value, options }) => {
						res.cookies.set(name, value, options);
					});
				},
			},
		}
	);

	try {
		if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.access_token) {
			const refresh = session?.refresh_token ?? '';
			await supabase.auth.setSession({
				access_token: session.access_token,
				refresh_token: refresh,
			});
		}
		if (event === 'SIGNED_OUT') {
			await supabase.auth.signOut();
		}
		return res;
	} catch (e) {
		const message = e instanceof Error ? e.message : 'Unknown error';
		return NextResponse.json({ error: message }, { status: 500 });
	}
} 
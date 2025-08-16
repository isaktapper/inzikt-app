import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseServer } from '@/lib/supabaseServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
	try {
		const { supabase, res } = createSupabaseServer(req);
		const { data: userData } = await supabase.auth.getUser();
		const user = userData.user;
		if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: res.headers });

		const { data, error } = await supabase
			.from('documents')
			.select('id,title,status,created_at,size_bytes')
			.order('created_at', { ascending: false });

		if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: res.headers });
		return NextResponse.json(data, { headers: res.headers });
	} catch (e) {
		const message = e instanceof Error ? e.message : 'Unknown error';
		// res ej tillgänglig här, returnera utan headers
		return NextResponse.json({ error: message }, { status: 500 });
	}
}

export async function DELETE(req: NextRequest) {
	try {
		const { supabase, res } = createSupabaseServer(req);
		const { data: userData } = await supabase.auth.getUser();
		const user = userData.user;
		if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: res.headers });

		const url = new URL(req.url);
		const documentId = url.searchParams.get('id');
		
		if (!documentId) {
			return NextResponse.json({ error: 'Document ID required' }, { status: 400, headers: res.headers });
		}

		// First delete related chunks
		const { error: chunksError } = await supabase
			.from('chunks')
			.delete()
			.eq('document_id', documentId);

		if (chunksError) {
			return NextResponse.json({ error: chunksError.message }, { status: 500, headers: res.headers });
		}

		// Then delete the document
		const { error: docError } = await supabase
			.from('documents')
			.delete()
			.eq('id', documentId)
			.eq('user_id', user.id); // Ensure user can only delete their own documents

		if (docError) {
			return NextResponse.json({ error: docError.message }, { status: 500, headers: res.headers });
		}

		return NextResponse.json({ success: true }, { headers: res.headers });
	} catch (e) {
		const message = e instanceof Error ? e.message : 'Unknown error';
		return NextResponse.json({ error: message }, { status: 500 });
	}
} 
'use client';

import { useEffect } from 'react';
import { supabase } from '@/lib/supabase';

export default function AuthListener() {
	useEffect(() => {
		const { data: { subscription } } = supabase.auth.onAuthStateChange(
			async (event, session) => {
				try {
					await fetch('/api/auth/set', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ event, session }),
					});
				} catch (e) {
					console.warn('Auth sync failed', e);
				}
			}
		);
		return () => subscription.unsubscribe();
	}, []);
	return null;
} 
export async function fetchJson<T = unknown>(input: RequestInfo, init?: RequestInit): Promise<T> {
	const res = await fetch(input, init);
	const text = await res.text();
	let data: unknown = null;
	try {
		data = text ? JSON.parse(text) : null;
	} catch {
		data = { error: text } as { error?: string };
	}
	if (!res.ok) {
		const maybe = data as { error?: unknown } | null;
		const message = typeof maybe?.error === 'string' ? maybe.error : res.statusText || 'Okänt fel';
		throw new Error(message);
	}
	return data as T;
} 
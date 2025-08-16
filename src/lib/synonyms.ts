export type SynonymMap = Record<string, string[]>;

// Global, neutral sv/eng patterns; safe for general use
export const GLOBAL_SYNONYMS: SynonymMap = {
	quantity: ['qty', 'quantity', 'antal', 'mängd'],
	price: ['price', 'amount', 'belopp', 'kostnad', 'pris'],
	email: ['email', 'e-post', 'mail'],
	name: ['name', 'namn', 'titel'],
	city: ['city', 'stad', 'ort'],
	date: ['date', 'datum', 'created_at', 'datum/tid', 'tid'],
	id: ['id', 'identifier', 'identifierare', 'nummer', 'no'],
	sku: ['sku', 'artikel', 'artikelnummer', 'product_code'],
};

// Deprecated domain synonyms; kept for backward compatibility (V1)
export const SYNONYMS: Record<string, string[]> = {};

// Key-aliaser for legacy KV; V2 does not use this
export const KEY_ALIASES: Record<string, string[]> = {};

export function normalizeHeader(header: string): string {
	return header
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[_\s]+/g, ' ')
		.trim()
		.toLowerCase();
}

export function normalizeKey(k: string): string {
	const base = k
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.trim()
		.replace(/\s+/g, '_');
	return base;
}

export function expand(term: string): string[] {
	// No-op default
	const t = normalizeHeader(term);
	return [t];
}

export function buildDocumentSynonyms(headers: string[]): SynonymMap {
	// No-op default
	return {};
} 
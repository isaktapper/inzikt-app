export type InferredType = 'text'|'numeric'|'boolean'|'date'|'unknown';
export type ColumnMeta = {
	name: string;
	type: InferredType;
	cardinalityRatio: number;
	nullRatio: number;
	examples: string[];
};
export type SheetProfile = { name: string; columns: ColumnMeta[]; identifierCandidates: string[] };
export type DocProfile = { sheets: SheetProfile[]; synonyms: Record<string,string[]> };

import { buildDocumentSynonyms } from './synonyms';

function inferType(values: string[]): InferredType {
	let num = 0, bool = 0, date = 0; 
	const n = values.length || 1;
	for (const v of values) {
		const t = v.trim().toLowerCase();
		if (t === '' || t === 'null' || t === 'undefined') continue;
		if (!Number.isNaN(Number(t))) num++;
		if (t === 'true' || t === 'false' || t === 'ja' || t === 'nej') bool++;
		if (/^\d{4}-\d{1,2}-\d{1,2}/.test(t) || /\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}/.test(t)) date++;
	}
	if (num/n > 0.7) return 'numeric';
	if (bool/n > 0.6) return 'boolean';
	if (date/n > 0.5) return 'date';
	return 'text';
}

export function profileSheet(name: string, rows: Record<string, unknown>[]): SheetProfile {
	const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
	const columns: ColumnMeta[] = headers.map(h => {
		const vals = rows.map(r => String((r as Record<string, unknown>)[h] ?? '').trim());
		const total = vals.length || 1;
		const empties = vals.filter(v => v === '').length;
		const uniques = new Set(vals.filter(v => v !== '')).size;
		const examples = Array.from(new Set(vals.filter(v => v !== ''))).slice(0, 3);
		return {
			name: h,
			type: inferType(vals),
			cardinalityRatio: uniques / total,
			nullRatio: empties / total,
			examples,
		};
	});

	// Rangordna och välj identifierarkandidater
	const sorted = [...columns].sort((a, b) => {
		// hög unikhet, låg null, prefer text
		const aScore = a.cardinalityRatio * 2 - a.nullRatio + (a.type === 'text' ? 0.2 : 0);
		const bScore = b.cardinalityRatio * 2 - b.nullRatio + (b.type === 'text' ? 0.2 : 0);
		return bScore - aScore;
	});
	const identifierCandidates = sorted
		.filter(c => c.cardinalityRatio >= 0.9 && c.nullRatio <= 0.2)
		.slice(0, 3)
		.map(c => c.name);

	// fallback om inga starka kandidater
	const fallback = sorted
		.filter(c => c.nullRatio <= 0.3)
		.slice(0, 2)
		.map(c => c.name);

	const ids = identifierCandidates.length > 0 ? identifierCandidates : fallback;

	return { name, columns, identifierCandidates: ids };
}

export function profileDocument(sheets: Record<string, Record<string, unknown>[]>): DocProfile {
	const profiles: SheetProfile[] = [];
	const allHeaders = new Set<string>();
	for (const [name, rows] of Object.entries(sheets)) {
		const p = profileSheet(name, rows);
		profiles.push(p);
		p.columns.forEach(c => allHeaders.add(c.name));
	}
	// synonymer per dokument (baserat på alla headers)
	const synonyms = buildDocumentSynonyms(Array.from(allHeaders));
	return { sheets: profiles, synonyms };
} 
import { normalizeHeader } from './synonyms';

export function buildRecordText(row: Record<string, unknown>, idCols: string[]): string {
	const normIdCols = idCols.map(c => c.toLowerCase());
	const entries = Object.entries(row || {})
		.map(([k, v]) => [normalizeHeader(k), String(v ?? '').trim()] as const);

	const idPairs = entries
		.filter(([k, v]) => normIdCols.includes(k) && v !== '')
		.slice(0, 3)
		.map(([k, v]) => `${k}=${v}`);

	const kvPairs = entries.map(([k, v]) => `${k}=${v}`);
	const aliases = makeAliasesFromIds(Object.fromEntries(entries) as Record<string, unknown>, normIdCols);

	return [
		'[Identifier]',
		idPairs.join(' | ') || '(saknar starka identifierare)',
		'',
		'[KV]',
		kvPairs.join(' | '),
		'',
		aliases.length ? '[Alias]' : '',
		...aliases
	].filter(Boolean).join('\n');
}

export function makeAliasesFromIds(row: Record<string, unknown>, idCols: string[]): string[] {
	const values = idCols
		.map(c => String((row as Record<string, unknown>)[c] ?? '').trim())
		.filter(Boolean)
		.map(v => v.normalize('NFKC').toLowerCase());
	const combos = new Set<string>();
	for (const v of values) { combos.add(v); combos.add(v.replace(/\s+/g,'-')); combos.add(v.replace(/[^a-z0-9]+/g,'')); }
	for (let i=0;i<values.length;i++){
		for (let j=i+1;j<values.length;j++){
			const a = `${values[i]} ${values[j]}`;
			combos.add(a);
			combos.add(a.replace(/\s+/g,'-'));
			combos.add((values[i] + values[j]).replace(/\s+/g,''));
		}
	}
	return Array.from(combos);
} 
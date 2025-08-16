export type CanonicalKey = 'betaldagar' | 'service_fee' | 'po_marking' | 'your_reference';

const ENTITIES: string[] = [
	'volvo', 'vattenfall', 'pwc', 'skanska', 'peab', 'swerock', 'skr', 'tetra pak', 'alleima', 'kanthal', 'beiersdorf', 'eucerin'
];

const KEY_ALIASES: Record<CanonicalKey, string[]> = {
	betaldagar: [ 'betaldagar', 'betalningsdagar', 'payment terms', 'terms', 'net terms', 'nettodagar', 'förfallodagar' ],
	service_fee: [ 'service fee', 'servicefee', 'service_fee', 'avgift', 'serviceavgift' ],
	po_marking: [ 'po/customer marking', 'po marking', 'customer marking', 'kodsträng', 'markning', 'markering', 'po', 'ebd', 'sap' ],
	your_reference: [ 'your reference', 'referens', 'reference', 'referensperson', 'att' ]
};

function normalize(input: string): string {
	return input.normalize('NFKC').toLowerCase().trim();
}

function levenshtein(a: string, b: string): number {
	const m = a.length; const n = b.length;
	if (m === 0) return n; if (n === 0) return m;
	const dp: number[] = Array(n + 1).fill(0);
	for (let j = 0; j <= n; j++) dp[j] = j;
	for (let i = 1; i <= m; i++) {
		let prev = i - 1;
		dp[0] = i;
		for (let j = 1; j <= n; j++) {
			const temp = dp[j];
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			dp[j] = Math.min(
				dp[j] + 1,
				dp[j - 1] + 1,
				prev + cost
			);
			prev = temp;
		}
	}
	return dp[n];
}

export function detectEntity(_question: string): string | null {
	return null;
}

export function detectKey(_question: string): CanonicalKey | null {
	return null;
}

export const ENTITY_LIST = ENTITIES.slice();
export const KEYWORDS = KEY_ALIASES; 
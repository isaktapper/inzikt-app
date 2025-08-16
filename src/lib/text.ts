import mammoth from "mammoth";
import Papa from "papaparse";
import OpenAI from "openai";

export async function extractTextFromFile(file: Buffer | File, mime: string, _filename?: string): Promise<{ text: string }> {
	
	const lower = (mime || '').toLowerCase();
	const filename = (_filename || '').toLowerCase();
	const buffer = file instanceof Buffer ? file : Buffer.from(await (file as File).arrayBuffer());

	// PDF files
	if (lower.includes("pdf") || filename.endsWith('.pdf')) {
		try {
			const { extractText } = await import('unpdf');
			const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
			const merged = Array.isArray(text) ? text.join('\n\n') : text;
			return { text: normalizeWhitespace(merged) };
		} catch (_e) {
			// Fallback to pdf-parse if unpdf fails
			const pdfParse = (await import("pdf-parse")).default;
			const data = await pdfParse(buffer);
			return { text: normalizeWhitespace(data.text) };
		}
	}

	// Word documents (.docx)
	if (lower.includes("wordprocessingml") || lower.includes("officedocument") || filename.endsWith('.docx')) {
		const result = await mammoth.extractRawText({ buffer });
		return { text: normalizeWhitespace(result.value) };
	}

	// Legacy MS Word (.doc) is not supported by mammoth; provide clear error
	if (lower.includes('msword') || filename.endsWith('.doc')) {
		throw new Error("Stöder inte .doc (Word 97-2003). Spara om som .docx och ladda upp igen.");
	}

	// Plain text files
	if (lower.includes("text") || lower === "text/plain" || filename.endsWith('.txt')) {
		const text = buffer.toString("utf-8");
		return { text: normalizeWhitespace(text) };
	}

	// CSV files
	if (lower.includes("csv") || lower === "text/csv" || filename.endsWith('.csv')) {
		const csvText = buffer.toString("utf-8");
		const results = Papa.parse(csvText, { header: true, skipEmptyLines: true });
		
		if (results.errors.length > 0) {
			console.warn("CSV parsing errors:", results.errors);
		}

		const textChunks: string[] = [];
		const data = results.data as Record<string, unknown>[];

		data.forEach((row, index) => {
			const rowText = Object.entries(row)
				.filter(([_, value]) => value !== null && value !== undefined && String(value).trim() !== '')
				.map(([key, value]) => `${key}: ${value}`)
				.join(', ');
			
			if (rowText.trim()) {
				textChunks.push(`Rad ${index + 1}: ${rowText}`);
			}
		});

		return { text: textChunks.join('\n\n') };
	}

	throw new Error("mime not supported");
}

function normalizeWhitespace(text: string): string {
	return text
		.replace(/\r\n/g, '\n')
		.replace(/\r/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

export function splitIntoChunks(text: string): { chunks: string[] } {
	const maxChars = 3000;
	const minChars = 2500;
	// NEW: Overlap window to retain tail context (kept between 400–600 chars)
	const overlapMin = 400;
	const overlapMax = 600;
	const normalized = normalizeWhitespace(text);
	if (normalized.length === 0) return { chunks: [] };

	const paragraphs = normalized.split(/\n\n+/);
	const chunks: string[] = [];
	let current: string[] = [];
	let currentLength = 0;
	let lastTail: string = '';

	function getTail(src: string): string {
		if (!src) return '';
		const start = Math.max(0, src.length - overlapMax);
		let tail = src.slice(start);
		if (tail.length < overlapMin && src.length > overlapMin) {
			// If too short, extend to at least overlapMin
			tail = src.slice(Math.max(0, src.length - overlapMin));
		}
		return tail;
	}

	function flush() {
		if (current.length > 0) {
			const block = current.join("\n\n");
			chunks.push(block);
			// Prepare tail for next chunk to create overlap
			lastTail = getTail(block);
			current = [];
			currentLength = 0;
		}
	}

	for (const para of paragraphs) {
		const sentences = para.split(/(?<=[\.!?])\s+(?=[A-ZÅÄÖ]|\d)/);
		for (const sentence of sentences) {
			const prefix = current.length === 0 && lastTail ? `${lastTail}\n\n` : (current.length === 0 ? '' : `${current.join("\n\n")}\n\n`);
			const tentative = `${prefix}${sentence}`;
			if (tentative.length <= maxChars) {
				if (current.length === 0 && lastTail) {
					// NEW: Start new chunk with tail overlap, then clear tail so it won't keep growing
					current.push(lastTail);
					lastTail = '';
				}
				current.push(sentence);
				currentLength = (current.join("\n\n")).length;
			} else {
				if (currentLength >= minChars) {
					flush();
					// After flush, start with potential tail already handled above on next loop
					current.push(sentence);
					currentLength = sentence.length;
				} else if (sentence.length > maxChars) {
					// Hard split long sentence
					let start = 0;
					while (start < sentence.length) {
						const end = Math.min(start + maxChars, sentence.length);
						const part = sentence.slice(start, end);
						if (currentLength + part.length > maxChars && currentLength >= minChars) {
							flush();
						}
						if (current.length === 0 && lastTail) {
							current.push(lastTail);
							lastTail = '';
						}
						current.push(part);
						currentLength = (current.join("\n\n")).length;
						if (currentLength >= maxChars) flush();
						start = end;
					}
				} else {
					flush();
					if (current.length === 0 && lastTail) {
						current.push(lastTail);
						lastTail = '';
					}
					current.push(sentence);
					currentLength = sentence.length;
				}
			}
		}
		// Paragraph boundary encourages flush if large enough
		if (currentLength >= minChars) {
			flush();
		}
	}

	flush();
	return { chunks };
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
	if (!Array.isArray(texts) || texts.length === 0) return [];
	const model = process.env.EMBEDDING_MODEL;
	if (!model) throw new Error("Missing EMBEDDING_MODEL env");
	const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY! });
	const response = await openai.embeddings.create({ model, input: texts });
	return response.data.map((d: { embedding: number[] }) => d.embedding);
} 
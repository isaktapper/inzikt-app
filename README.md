This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

# RAG V2

- Feature flag: set `RAG_V2=true` in environment to enable the new retrieval pipeline.
- Modules:
  - `src/lib/chunking.ts`: token-based chunking with overlap, heading detection, CSV per-row chunking, lightweight language detection stored in metadata.
  - `src/lib/retrieval_v2.ts`: hybrid retrieval (dense via `match_chunks`, lexical via `match_chunks_bm25`), language-aware, RRF fusion, subquery handling.
  - `src/lib/rerank_v2.ts`: lightweight LLM-based reranker returning top-N chunks.
- API:
  - Upload (`/api/upload/route.ts`) uses `chunking.ts` and standardizes on `text-embedding-3-large` for embeddings.
  - Ask (`/api/ask/route.ts`) branches on `RAG_V2` and uses strict JSON answer contract with citations guard.
- Supabase migrations:
  - `supabase/migrations/20250818_bm25_chunks.sql` adds tsvector columns, indexes, and RPC `match_chunks_bm25`.
- Logging (RAG_V2): `dense_top`, `lexical_top`, `rrf_merged`, `rerank_in`, `rerank_out`, `final_used_sources`, `guard_mode`.

## Hybrid Search (dense + FTS)

Env flags:
- USE_HYBRID=true
- HYBRID_RRF_K=60
- HYBRID_MATCH_COUNT=30

Database changes (see `supabase/migrations/20250819_hybrid_search.sql`):
- `chunks.tsv` tsvector column + trigger and GIN index
- RPC `public.hybrid_match_chunks(query_text text, query_embedding vector, match_count int default 20, rrf_k int default 60)`

API:
- `/api/ask` uses hybrid RPC when `USE_HYBRID=true` with fallback to `match_chunks`.
- Output remains structured JSON with `answer`, `sources`, `confidence` (Säker|Osäker).

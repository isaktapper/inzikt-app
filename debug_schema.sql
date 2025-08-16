-- Debug script to check current database schema
-- Run this in Supabase SQL editor to see what dimensions are actually configured

-- Check chunks table embedding column
SELECT 
    column_name, 
    data_type, 
    character_maximum_length,
    udt_name
FROM information_schema.columns 
WHERE table_name = 'chunks' 
    AND column_name = 'embedding';

-- Check org_question_memory table embedding column
SELECT 
    column_name, 
    data_type, 
    character_maximum_length,
    udt_name
FROM information_schema.columns 
WHERE table_name = 'org_question_memory' 
    AND column_name = 'embedding';

-- Check if match_chunks function exists and its signature
SELECT 
    p.proname as function_name,
    pg_get_function_arguments(p.oid) as arguments,
    pg_get_function_result(p.oid) as return_type
FROM pg_proc p
JOIN pg_namespace n ON p.pronamespace = n.oid
WHERE n.nspname = 'public' 
    AND p.proname = 'match_chunks';

-- Check if match_org_questions function exists and its signature
SELECT 
    p.proname as function_name,
    pg_get_function_arguments(p.oid) as arguments,
    pg_get_function_result(p.oid) as return_type
FROM pg_proc p
JOIN pg_namespace n ON p.pronamespace = n.oid
WHERE n.nspname = 'public' 
    AND p.proname = 'match_org_questions';

-- Check existing indexes
SELECT 
    schemaname,
    tablename,
    indexname,
    indexdef
FROM pg_indexes 
WHERE tablename IN ('chunks', 'org_question_memory') 
    AND indexname LIKE '%embedding%';

-- Check chunks table stats
SELECT 
    COUNT(*) as total_chunks,
    COUNT(embedding) as chunks_with_embeddings
FROM public.chunks;

-- Check a single embedding type from chunks
SELECT 
    pg_typeof(embedding) as embedding_type
FROM public.chunks 
WHERE embedding IS NOT NULL
LIMIT 1;

-- Check org_question_memory stats
SELECT 
    COUNT(*) as total_questions,
    COUNT(embedding) as questions_with_embeddings
FROM public.org_question_memory;

-- Check a single embedding type from org_question_memory
SELECT 
    pg_typeof(embedding) as embedding_type
FROM public.org_question_memory 
WHERE embedding IS NOT NULL
LIMIT 1;

-- Get column type info more directly
SELECT 
    table_name,
    column_name,
    data_type,
    character_maximum_length,
    numeric_precision,
    numeric_scale,
    udt_name
FROM information_schema.columns 
WHERE table_name IN ('chunks', 'org_question_memory')
    AND column_name = 'embedding'; 
-- Simple test to see what dimensions are expected
-- This will show us the actual error messages

-- Test 1: Try to create a 1536-dimensional vector and see what happens
DO $$
BEGIN
    -- Try to insert a 1536-dimensional vector into chunks
    INSERT INTO public.chunks (id, document_id, user_id, chunk_index, content, embedding) 
    VALUES (
        gen_random_uuid(), 
        gen_random_uuid(), 
        auth.uid(), 
        999, 
        'test content', 
        array_fill(0.1, ARRAY[1536])::vector
    );
    RAISE NOTICE 'SUCCESS: 1536-dimensional vector inserted into chunks';
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'ERROR inserting 1536-dim into chunks: %', SQLERRM;
END $$;

-- Test 2: Try to create a 3072-dimensional vector and see what happens  
DO $$
BEGIN
    -- Try to insert a 3072-dimensional vector into chunks
    INSERT INTO public.chunks (id, document_id, user_id, chunk_index, content, embedding) 
    VALUES (
        gen_random_uuid(), 
        gen_random_uuid(), 
        auth.uid(), 
        999, 
        'test content', 
        array_fill(0.1, ARRAY[3072])::vector
    );
    RAISE NOTICE 'SUCCESS: 3072-dimensional vector inserted into chunks';
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'ERROR inserting 3072-dim into chunks: %', SQLERRM;
END $$;

-- Clean up test data
DELETE FROM public.chunks WHERE content = 'test content';

-- Check what the match_chunks function expects
DO $$
BEGIN
    -- Try to call match_chunks with 1536-dimensional vector
    PERFORM * FROM public.match_chunks(array_fill(0.1, ARRAY[1536])::vector, 1);
    RAISE NOTICE 'SUCCESS: match_chunks accepts 1536-dimensional vectors';
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'ERROR calling match_chunks with 1536-dim: %', SQLERRM;
END $$;

DO $$
BEGIN
    -- Try to call match_chunks with 3072-dimensional vector
    PERFORM * FROM public.match_chunks(array_fill(0.1, ARRAY[3072])::vector, 1);
    RAISE NOTICE 'SUCCESS: match_chunks accepts 3072-dimensional vectors';
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'ERROR calling match_chunks with 3072-dim: %', SQLERRM;
END $$; 
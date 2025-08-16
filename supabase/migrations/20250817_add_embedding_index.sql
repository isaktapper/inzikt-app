-- Lägg till embedding-index för org_question_memory
-- Kör denna EFTER att det finns några frågor sparade i systemet

-- Kontrollera att vi har tillräckligt med data innan vi skapar indexet
-- ivfflat-index fungerar bäst med åtminstone 1000+ rader
do $$
declare
    row_count integer;
begin
    select count(*) into row_count from public.org_question_memory;
    
    if row_count >= 10 then  -- Lägre tröskel för test
        -- Skapa embedding-index för snabbare sökning
        create index if not exists idx_org_question_memory_embedding 
        on public.org_question_memory 
        using ivfflat (embedding vector_cosine_ops)
        with (lists = 100);  -- Mindre antal listor för mindre dataset
        
        raise notice 'Embedding index skapad med % rader', row_count;
    else
        raise notice 'Hoppar över embedding index - bara % rader (behöver minst 10)', row_count;
    end if;
end
$$; 
import { useState, useEffect } from 'react';
import { tryGetSupabaseClient } from '@/lib/supabase';

export interface ChatHistoryItem {
  id: string;
  user_id: string;
  org_id: string;
  question: string;
  normalized_question: string;
  answer: string;
  source_refs: unknown[];
  created_at: string;
}

export function useChatHistory() {
  const [data, setData] = useState<ChatHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchChatHistory = async () => {
    const supabase = tryGetSupabaseClient();
    
    if (!supabase) {
      setError('Supabase ej konfigurerat');
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);

      // Hämta inloggad användare
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      
      if (userError || !user) {
        setError('Inte inloggad');
        setLoading(false);
        return;
      }

      // Hämta chat history för användaren
      const { data: chatHistory, error: historyError } = await supabase
        .from('chat_history')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(20);

      if (historyError) {
        setError('Kunde inte hämta historik');
        console.error('Chat history error:', historyError);
        setLoading(false);
        return;
      }

      setData(chatHistory || []);
    } catch (err) {
      setError('Något gick fel');
      console.error('useChatHistory error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchChatHistory();
  }, []);

  return {
    data,
    loading,
    error,
    refetch: fetchChatHistory
  };
} 
import { createSupabaseServer } from '@/lib/supabaseServer';
import { NextRequest } from 'next/server';

export interface SaveChatHistoryParams {
  userId: string;
  orgId: string;
  question: string;
  normalizedQuestion?: string;
  answer: string;
  sourceRefs: unknown[];
}

export async function saveChatHistory(
  params: SaveChatHistoryParams,
  req: NextRequest
) {
  try {
    // Use server-side client with the provided request
    const { supabase } = createSupabaseServer(req);

    const { data, error } = await supabase
      .from('chat_history')
      .insert({
        user_id: params.userId,
        org_id: params.orgId,
        question: params.question,
        normalized_question: params.normalizedQuestion || params.question,
        answer: params.answer,
        source_refs: params.sourceRefs
      })
      .select('id')
      .single();

    if (error) {
      console.error('Error saving chat history:', error);
      throw error;
    }

    console.log('Chat history saved successfully:', data?.id);
    return data;
  } catch (error) {
    console.error('Failed to save chat history:', error);
    // Don't throw error to avoid breaking the main flow
    return null;
  }
} 
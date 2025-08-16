import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseServer } from '@/lib/supabaseServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const { supabase, res } = createSupabaseServer(req);
  
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: res.headers });
    }

    // Hämta användarens org_id via memberships (ta första träffen om flera finns)
    const { data: memberships, error: membershipError } = await supabase
      .from('memberships')
      .select('org_id')
      .eq('user_id', user.id)
      .limit(1);
    
    const membership = memberships?.[0];
    
    console.log('Feedback - User ID:', user.id);
    console.log('Feedback - Membership data:', membership);
    console.log('Feedback - Membership error:', membershipError);
    
    let orgId = membership?.org_id;
    
    if (!orgId) {
      // Fallback: försök hämta från profiles tabellen
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('organization_id')
        .eq('id', user.id)
        .single();
      
      console.log('Feedback - Profile fallback:', profile);
      console.log('Feedback - Profile error:', profileError);
      
      if (profile?.organization_id) {
        orgId = profile.organization_id;
        console.log('Feedback - Using fallback org_id from profile:', orgId);
      } else {
        return NextResponse.json({ 
          error: 'Användare saknar organisation', 
          debug: { 
            userId: user.id, 
            membership, 
            membershipError: membershipError?.message,
            profile,
            profileError: profileError?.message
          } 
        }, { status: 400, headers: res.headers });
      }
    }

    const body = await req.json().catch(() => ({}));
    const { answer_id, helpful, reason, comment, question, source_refs } = body;

    // Validera required fields
    if (!answer_id || typeof helpful !== 'boolean') {
      return NextResponse.json({ 
        error: 'answer_id och helpful (boolean) krävs' 
      }, { status: 400, headers: res.headers });
    }

    // Verifiera att answer_id tillhör samma organisation
    const { data: questionMemory, error: questionError } = await supabase
      .from('org_question_memory')
      .select('id, question_text, org_id')
      .eq('id', answer_id)
      .eq('org_id', orgId)
      .single();

    if (questionError || !questionMemory) {
      return NextResponse.json({ 
        error: 'Ogiltigt answer_id eller svar tillhör ej din organisation' 
      }, { status: 404, headers: res.headers });
    }

    // Kontrollera om användaren redan gett feedback på detta svar
    const { data: existingFeedback } = await supabase
      .from('answer_feedback')
      .select('id')
      .eq('answer_id', answer_id)
      .eq('user_id', user.id)
      .single();

    if (existingFeedback) {
      return NextResponse.json({ 
        error: 'Du har redan gett feedback på detta svar' 
      }, { status: 400, headers: res.headers });
    }

    const feedbackQuestion = question || questionMemory.question_text;

    // Spara feedback (normalized_question är auto-genererad så vi hoppar över den)
    const { error: feedbackError } = await supabase
      .from('answer_feedback')
      .insert({
        org_id: orgId,
        user_id: user.id,
        question: feedbackQuestion,
        answer_id: answer_id,
        helpful: helpful,
        reason: reason || null,
        source_refs: source_refs || null,
        comment: comment || null
      });

    if (feedbackError) {
      console.error('Error saving feedback:', feedbackError);
      return NextResponse.json({ 
        error: 'Kunde inte spara feedback' 
      }, { status: 500, headers: res.headers });
    }

    // Uppdatera counters i org_question_memory
    const updateField = helpful ? 'helpful_count' : 'unhelpful_count';
    const { error: updateError } = await supabase.rpc('increment_feedback_count', {
      question_id: answer_id,
      is_helpful: helpful
    });

    // Om RPC-funktionen inte finns, gör det manuellt
    if (updateError && updateError.message?.includes('function')) {
      const { data: currentMemory } = await supabase
        .from('org_question_memory')
        .select('helpful_count, unhelpful_count')
        .eq('id', answer_id)
        .single();

      if (currentMemory) {
        const newCount = helpful 
          ? currentMemory.helpful_count + 1 
          : currentMemory.unhelpful_count + 1;
        
        await supabase
          .from('org_question_memory')
          .update({
            [updateField]: newCount
          })
          .eq('id', answer_id);
      }
    } else if (updateError) {
      console.error('Error updating feedback count:', updateError);
      // Fortsätt ändå eftersom feedback är sparad
    }

    return NextResponse.json({ 
      message: 'Feedback sparad',
      helpful: helpful
    }, { headers: res.headers });

  } catch (e: unknown) {
    const error = e as Error;
    console.error('Feedback error:', error?.message || e);
    return NextResponse.json({ 
      error: error?.message ?? 'Feedback failed' 
    }, { status: 500, headers: res.headers });
  }
} 
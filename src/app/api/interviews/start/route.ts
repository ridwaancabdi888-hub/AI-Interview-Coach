import { NextRequest, NextResponse } from 'next/server';
import { generateQuestions } from '@/lib/ai/openai';
import { fallbackQuestions } from '@/lib/ai/normalize.mjs';
import { interviewConfigError } from '@/lib/interviews/validation.mjs';
import { enforceRateLimit } from '@/lib/rate-limit/distributed';
import { createClient } from '@/lib/supabase/server';
import type { InterviewConfig } from '@/lib/interviews/types';

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  if (!supabase) {
    return NextResponse.json({ error: 'Authentication is temporarily unavailable.' }, { status: 503 });
  }

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const limited = await enforceRateLimit(
    supabase,
    'interview:start',
    'Too many interview requests. Try again shortly.',
  );
  if (limited) return limited;

  let config: InterviewConfig;
  try {
    config = await request.json() as InterviewConfig;
  } catch {
    return NextResponse.json({ error: 'Invalid interview settings.' }, { status: 400 });
  }

  try {
    const validationError = interviewConfigError(config);
    if (validationError) return NextResponse.json({ error: validationError }, { status: 400 });

    let questions: string[];
    let usingFallback: boolean;

    try {
      ({ questions, usedFallback: usingFallback } = await generateQuestions(config));
    } catch (error) {
      console.error('AI question generation failed; using fallback questions', error);
      usingFallback = true;
      questions = fallbackQuestions(config.type, config.questionCount);
    }

    return NextResponse.json({
      id: crypto.randomUUID(),
      questions,
      createdAt: new Date().toISOString(),
      usingFallback,
    });
  } catch (error) {
    console.error('start interview error', error);
    return NextResponse.json({ error: 'The interview settings could not be processed. Please check the fields and retry.' }, { status: 500 });
  }
}

import type { AnswerFeedback, InterviewConfig } from '@/lib/interviews/types';
import { normalizeAnswerFeedback, normalizeGeneratedQuestions } from '@/lib/ai/normalize.mjs';

async function callOpenAI(messages: Array<{ role: 'system' | 'user'; content: string }>): Promise<unknown> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: process.env.OPENAI_MODEL || 'gpt-4.1-mini', messages, response_format: { type: 'json_object' }, temperature: 0.6 }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`AI service returned ${response.status}`);
  const data = await response.json();
  return JSON.parse(data.choices?.[0]?.message?.content || '{}');
}

export interface GeneratedQuestions {
  questions: string[];
  /** True when some or all questions came from the built-in bank instead of the AI. */
  usedFallback: boolean;
}

export async function generateQuestions(config: InterviewConfig): Promise<GeneratedQuestions> {
  const result = await callOpenAI([
    { role: 'system', content: 'You are a professional interview coach. Return strict JSON with a questions array only.' },
    { role: 'user', content: `Create ${config.questionCount} ${config.difficulty} ${config.type} interview questions for a ${config.experienceLevel} ${config.jobRole}. Focus areas: ${config.focusAreas.join(', ') || 'balanced fundamentals'}. Avoid duplicates.` },
  ]);
  return normalizeGeneratedQuestions(result, config);
}

export async function evaluateAnswer(question: string, answer: string, config: InterviewConfig): Promise<AnswerFeedback> {
  const result = await callOpenAI([
    { role: 'system', content: 'Evaluate interview answers fairly. Return strict JSON: score 0-100, summary, strengths array, improvements array, improvedAnswer, optional followUpQuestion.' },
    { role: 'user', content: `Role: ${config.jobRole}. Level: ${config.experienceLevel}. Type: ${config.type}. Question: ${question}\nAnswer: ${answer}` },
  ]);
  return normalizeAnswerFeedback(result, answer, config);
}

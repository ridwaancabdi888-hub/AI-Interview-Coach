'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { VoiceRecorder } from './voice-recorder';
import type { AnswerFeedback, InterviewConfig } from '@/lib/interviews/types';
import { readInterviewFeedbackResponse } from '@/lib/interviews/api-response.mjs';
import { loadInterviewSession, saveInterviewSession } from '@/lib/interviews/session.mjs';

type Session = { id: string; questions: string[]; config: InterviewConfig; answers: Array<{ question: string; answer: string; feedback: AnswerFeedback }> };

export function InterviewRoom({ id }: { id: string }) {
  const router = useRouter();
  const feedbackHeadingRef = useRef<HTMLHeadingElement>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [answer, setAnswer] = useState(''); const [loading, setLoading] = useState(false); const [error, setError] = useState(''); const [feedback, setFeedback] = useState<AnswerFeedback | null>(null);
  useEffect(() => {
    const storageKey = `interview:${id}`;
    const stored = loadInterviewSession(sessionStorage, storageKey, id) as Session | null;
    if (stored) setSession(stored);
  }, [id]);
  useEffect(() => {
    if (!session || session.answers.length < session.questions.length) return;
    router.replace(`/interviews/${id}/results`);
  }, [id, router, session]);
  useEffect(() => {
    if (feedback) feedbackHeadingRef.current?.focus();
  }, [feedback]);
  if (!session) return <div className="card p-8 text-center"><h2 className="text-xl font-bold">Interview session not found</h2><p className="mt-2 text-slate-600">Start a new interview to continue.</p><button onClick={() => router.push('/interviews/new')} className="btn btn-primary mt-5">Create interview</button></div>;
  const index = session.answers.length; const question = session.questions[index]; const complete = index >= session.questions.length;
  if (complete) return <p role="status">Preparing your results…</p>;

  async function submit() {
    if (answer.trim().length < 10) { setError('Please provide a more complete answer.'); return; }
    setLoading(true); setError('');
    try { const response = await fetch('/api/interviews/answer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, answer, config: session!.config }) }); const data = await readInterviewFeedbackResponse(response, 'Unable to evaluate answer'); setFeedback(data.feedback as AnswerFeedback); }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to evaluate answer'); }
    finally { setLoading(false); }
  }
  function next() {
    if (!feedback) return;
    const updated = { ...session!, answers: [...session!.answers, { question, answer, feedback }] };
    if (!saveInterviewSession(sessionStorage, `interview:${id}`, updated)) {
      setError('Your browser could not save this answer. Free some storage or allow site data, then try again.');
      return;
    }
    setError('');
    setSession(updated);
    setAnswer('');
    setFeedback(null);
  }

  const progress = Math.round((index / session.questions.length) * 100);

  return <div className="mx-auto max-w-4xl"><div className="mb-6 flex items-center justify-between gap-4"><div><span className="badge capitalize">{session.config.type} · {session.config.mode}</span><p role="status" aria-live="polite" className="mt-3 text-sm font-semibold text-slate-500">Question {index + 1} of {session.questions.length}</p></div><div role="progressbar" aria-label="Interview progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-valuetext={`${index} of ${session.questions.length} questions completed`} className="h-2 w-40 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-indigo-600" style={{ width: `${progress}%` }} /></div></div>
    <section className="card shadow-soft p-6 md:p-9"><h1 className="text-2xl font-extrabold leading-snug md:text-3xl">{question}</h1>{session.config.mode === 'voice' && <div className="mt-6"><VoiceRecorder value={answer} onChange={setAnswer} /></div>}<label htmlFor="interview-answer" className="mt-6 block text-sm font-semibold">Your answer</label><textarea id="interview-answer" value={answer} onChange={(e) => setAnswer(e.target.value)} className="input mt-2 min-h-56 resize-y" placeholder="Use a clear structure, specific actions, and measurable outcomes." maxLength={8000} aria-describedby={`answer-help answer-count${error ? ' answer-error' : ''}`} /><p id="answer-help" className="mt-2 text-xs text-slate-500">Write at least 10 characters before submitting.</p><div id="answer-count" className="mt-2 text-right text-xs text-slate-500">{answer.length}/8000</div>{error && <p id="answer-error" role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-red-700">{error}</p>}{!feedback && <button type="button" onClick={submit} disabled={loading} className="btn btn-primary mt-5">{loading ? 'Analyzing answer…' : 'Submit answer'}</button>}
      {feedback && <div className="mt-7 rounded-2xl border border-indigo-100 bg-indigo-50 p-6"><div className="flex items-center justify-between"><h2 ref={feedbackHeadingRef} tabIndex={-1} className="text-xl font-bold outline-none">Instant feedback</h2><span className="text-2xl font-extrabold text-indigo-700" aria-label={`Score ${feedback.score} out of 100`}>{feedback.score}/100</span></div><p className="mt-3 leading-7 text-slate-700">{feedback.summary}</p><div className="mt-5 grid gap-5 md:grid-cols-2"><div><h3 className="font-bold text-emerald-700">Strengths</h3><ul className="mt-2 space-y-2 text-sm">{feedback.strengths.map((item) => <li key={item}>✓ {item}</li>)}</ul></div><div><h3 className="font-bold text-amber-700">Improve next</h3><ul className="mt-2 space-y-2 text-sm">{feedback.improvements.map((item) => <li key={item}>→ {item}</li>)}</ul></div></div>{feedback.followUpQuestion && <p className="mt-5 rounded-xl bg-white p-4 text-sm"><strong>Coach follow-up:</strong> {feedback.followUpQuestion}</p>}<button type="button" onClick={next} className="btn btn-primary mt-6">{index + 1 === session.questions.length ? 'View final results' : 'Next question →'}</button></div>}
    </section></div>;
}

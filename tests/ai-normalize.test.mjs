import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FALLBACK_QUESTION_BANK,
  fallbackQuestions,
  heuristicFeedback,
  normalizeAnswerFeedback,
  normalizeGeneratedQuestions,
  parseScore,
} from '../src/lib/ai/normalize.mjs';
import { readInterviewFeedbackResponse, readInterviewStartResponse } from '../src/lib/interviews/api-response.mjs';
import { isAnswerFeedback } from '../src/lib/interviews/session.mjs';

const config = { type: 'technical', questionCount: 5 };
const answer = 'I led the migration of our billing service and cut errors by half.';

function okResponse(payload) {
  return { ok: true, json: async () => payload };
}

/** The same check the setup form runs before opening the interview. */
async function clientAcceptsQuestions(questions, questionCount) {
  await readInterviewStartResponse(okResponse({ id: 'abc', questions }), 'Unable to start interview', {
    expectedQuestionCount: questionCount,
  });
  return true;
}

test('fallback bank has enough distinct questions for the largest interview', () => {
  for (const [type, bank] of Object.entries(FALLBACK_QUESTION_BANK)) {
    assert.equal(new Set(bank).size, bank.length, `${type} bank has duplicates`);
    const questions = fallbackQuestions(type, 10);
    assert.equal(questions.length, 10);
    assert.equal(new Set(questions).size, 10, `${type} interview of 10 repeats a question`);
  }
  assert.deepEqual(fallbackQuestions('unknown', 5), FALLBACK_QUESTION_BANK.general.slice(0, 5));
});

test('keeps clean AI questions as-is', () => {
  const ai = ['Q1?', 'Q2?', 'Q3?', 'Q4?', 'Q5?'];
  assert.deepEqual(normalizeGeneratedQuestions({ questions: ai }, config), { questions: ai, usedFallback: false });
});

test('tops up a short AI question list so the client accepts it', async () => {
  const { questions, usedFallback } = normalizeGeneratedQuestions({ questions: ['Only one question?'] }, config);
  assert.equal(usedFallback, true);
  assert.equal(questions.length, 5);
  assert.equal(questions[0], 'Only one question?');
  assert.deepEqual(questions.slice(1), FALLBACK_QUESTION_BANK.technical.slice(0, 4));
  assert.equal(await clientAcceptsQuestions(questions, 5), true);
});

test('drops blank, non-string, oversized and duplicate questions and trims to the requested count', async () => {
  const raw = {
    questions: [
      '  Explain closures.  ',
      '',
      42,
      null,
      'x'.repeat(2_001),
      'explain   closures',
      { question: 'What is a race condition?' },
      { text: 'How does HTTP caching work?' },
      'Q4?', 'Q5?', 'Q6?', 'Q7?',
    ],
  };
  const { questions, usedFallback } = normalizeGeneratedQuestions(raw, config);
  assert.deepEqual(questions, [
    'Explain closures.',
    'What is a race condition?',
    'How does HTTP caching work?',
    'Q4?',
    'Q5?',
  ]);
  assert.equal(usedFallback, false);
  assert.equal(await clientAcceptsQuestions(questions, 5), true);
});

test('falls back completely when the AI output has no question list', () => {
  for (const raw of [null, {}, { questions: 'one long string' }, [], { questions: [] }]) {
    const result = normalizeGeneratedQuestions(raw, { type: 'behavioral', questionCount: 8 });
    assert.equal(result.usedFallback, true);
    assert.deepEqual(result.questions, FALLBACK_QUESTION_BANK.behavioral.slice(0, 8));
  }
});

test('the old handling of short or object question lists was rejected by the client', async () => {
  // Before: result.questions.slice(0, count) was returned unchanged.
  await assert.rejects(clientAcceptsQuestions(['Only one question?'], 5), /Unable to start interview/);
  await assert.rejects(
    clientAcceptsQuestions([{ question: 'A' }, { question: 'B' }, { question: 'C' }, { question: 'D' }, { question: 'E' }], 5),
    /Unable to start interview/,
  );
});

test('parses numeric and common string scores and rejects unusable ones', () => {
  assert.equal(parseScore(82), 82);
  assert.equal(parseScore(82.6), 83);
  assert.equal(parseScore('82'), 82);
  assert.equal(parseScore(' 82% '), 82);
  assert.equal(parseScore('82/100'), 82);
  assert.equal(parseScore(140), 100);
  assert.equal(parseScore(-5), 0);
  for (const bad of ['N/A', '8/10', 'eighty', '', null, undefined, Number.NaN, Infinity, {}, []]) {
    assert.equal(parseScore(bad), null, `expected ${String(bad)} to be rejected`);
  }
});

test('clean AI feedback is passed through', () => {
  const feedback = normalizeAnswerFeedback({
    score: 76,
    summary: 'Solid answer.',
    strengths: ['Specific example'],
    improvements: ['Quantify the impact'],
    improvedAnswer: 'Better answer.',
    followUpQuestion: 'How did you measure it?',
  }, answer, config);
  assert.deepEqual(feedback, {
    score: 76,
    summary: 'Solid answer.',
    strengths: ['Specific example'],
    improvements: ['Quantify the impact'],
    improvedAnswer: 'Better answer.',
    followUpQuestion: 'How did you measure it?',
  });
});

test('repairs malformed AI feedback fields so the client accepts it', async () => {
  const feedback = normalizeAnswerFeedback({
    score: '85/100',
    summary: '   ',
    strengths: ['  Clear  ', '', 7, 'clear', { text: 'Uses numbers' }],
    improvements: 'Add a measurable result',
    improvedAnswer: '',
    followUpQuestion: '',
  }, answer, config);

  assert.equal(feedback.score, 85);
  assert.equal(feedback.summary, heuristicFeedback(answer, config).summary);
  assert.deepEqual(feedback.strengths, ['Clear', 'Uses numbers']);
  assert.deepEqual(feedback.improvements, ['Add a measurable result']);
  assert.equal(feedback.improvedAnswer, answer);
  assert.equal(feedback.followUpQuestion, undefined);
  assert.equal(isAnswerFeedback(feedback), true);
  await readInterviewFeedbackResponse(okResponse({ feedback }), 'Unable to evaluate answer');
});

test('uses heuristic feedback when the AI score is missing or unusable', () => {
  for (const raw of [null, {}, { summary: 'No score' }, { score: 'N/A', summary: 'x' }, ['score', 90]]) {
    const feedback = normalizeAnswerFeedback(raw, answer, { type: 'behavioral' });
    assert.deepEqual(feedback, heuristicFeedback(answer, { type: 'behavioral' }));
    assert.equal(isAnswerFeedback(feedback), true);
  }
});

test('caps list sizes from the AI', () => {
  const feedback = normalizeAnswerFeedback({
    score: 50,
    summary: 'ok',
    strengths: Array.from({ length: 20 }, (_, index) => `Strength ${index}`),
    improvements: [],
  }, answer, config);
  assert.equal(feedback.strengths.length, 6);
  assert.deepEqual(feedback.improvements, []);
  assert.equal(isAnswerFeedback(feedback), true);
});

test('the old score/summary handling produced feedback the client rejected', () => {
  // Before: score = clamp(Number(result.score)), summary = String(result.summary || '').
  const oldScore = Math.max(0, Math.min(100, Number('N/A')));
  const old = { score: oldScore, summary: '', strengths: [], improvements: [], improvedAnswer: answer };
  assert.equal(isAnswerFeedback(old), false);
  assert.equal(isAnswerFeedback({ ...old, score: 80 }), false);
});

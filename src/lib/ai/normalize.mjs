/**
 * Turn raw model output into the exact shapes the interview UI accepts.
 *
 * The browser validates responses strictly (see lib/interviews/api-response.mjs
 * and isAnswerFeedback in lib/interviews/session.mjs): the question list must
 * have exactly the requested length and contain non-empty strings, and
 * feedback needs a finite 0-100 score and a non-empty summary. Models do not
 * always follow the requested JSON shape, so everything coming back from the
 * AI is cleaned up here before it is sent to the client.
 */

const MAX_QUESTION_LENGTH = 2_000;
const MAX_LIST_ITEMS = 6;
const MAX_LIST_ITEM_LENGTH = 1_000;
const MAX_SUMMARY_LENGTH = 2_000;
const MAX_IMPROVED_ANSWER_LENGTH = 10_000;

/** Ten distinct questions per type so the largest interview (10) never repeats one. */
export const FALLBACK_QUESTION_BANK = Object.freeze({
  technical: Object.freeze([
    'Explain a recent technical project and the architecture decisions you made.',
    'How do you debug a production issue that you cannot reproduce locally?',
    'Describe how you would improve the performance and reliability of a web application.',
    'How do you balance delivery speed with code quality and security?',
    'Walk me through how you would design a scalable feature for many concurrent users.',
    'How do you decide what to cover with automated tests, and at which level?',
    'Tell me about a time you had to learn a new technology quickly to deliver a task.',
    'How would you review a teammate’s pull request that works but is hard to maintain?',
    'Describe how you would design the data model and API for a feature you have built.',
    'What steps do you take before and after deploying a change to production?',
  ]),
  behavioral: Object.freeze([
    'Tell me about a time you handled a difficult challenge.',
    'Describe a disagreement with a teammate and how you resolved it.',
    'Give an example of a mistake you made and what you learned.',
    'Tell me about a time you demonstrated leadership without formal authority.',
    'Describe a situation where priorities changed suddenly.',
    'Tell me about a time you received critical feedback and how you responded.',
    'Describe a time you had to meet a tight deadline with limited resources.',
    'Give an example of how you helped a struggling teammate or classmate.',
    'Tell me about a goal you set for yourself and how you achieved it.',
    'Describe a time you had to explain something complex to a non-expert.',
  ]),
  general: Object.freeze([
    'Tell me about yourself and why this role interests you.',
    'What are your greatest professional strengths?',
    'What is one area you are actively improving?',
    'Why should we choose you for this opportunity?',
    'Where do you hope to grow over the next three years?',
    'What kind of work environment helps you do your best work?',
    'How do you organise your time when you have several tasks at once?',
    'What achievement are you most proud of so far, and why?',
    'How do you keep learning outside of work or school?',
    'What questions would you ask us about this role?',
  ]),
});

function isRecord(candidate) {
  return Boolean(candidate) && typeof candidate === 'object' && !Array.isArray(candidate);
}

/**
 * @param {unknown} value
 * @param {number} maxLength
 * @returns {string}
 */
function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  return text.length <= maxLength ? text : text.slice(0, maxLength).trimEnd();
}

function questionKey(question) {
  return question.toLowerCase().replace(/\s+/g, ' ').replace(/[?.!\s]+$/, '');
}

/**
 * Fallback questions for an interview type, without repeats when possible.
 *
 * @param {string} type
 * @param {number} count
 * @returns {string[]}
 */
export function fallbackQuestions(type, count) {
  const bank = FALLBACK_QUESTION_BANK[type] || FALLBACK_QUESTION_BANK.general;
  return Array.from({ length: count }, (_, index) => bank[index % bank.length]);
}

/**
 * Read one question from a model item. Models sometimes return objects such as
 * `{ "question": "..." }` instead of plain strings.
 *
 * @param {unknown} item
 * @returns {string}
 */
function questionText(item) {
  if (typeof item === 'string') return item.trim();
  if (isRecord(item)) {
    for (const key of ['question', 'text', 'prompt']) {
      if (typeof item[key] === 'string') return item[key].trim();
    }
  }
  return '';
}

/**
 * Build exactly `count` usable, distinct questions from the model output,
 * topping up from the fallback bank when the model returned too few.
 *
 * @param {unknown} raw parsed model JSON (expected `{ questions: string[] }`)
 * @param {{ type: string, questionCount: number }} config
 * @returns {{ questions: string[], usedFallback: boolean }}
 */
export function normalizeGeneratedQuestions(raw, config) {
  const count = config.questionCount;
  const items = isRecord(raw) && Array.isArray(raw.questions) ? raw.questions : [];
  const seen = new Set();
  const questions = [];

  for (const item of items) {
    if (questions.length === count) break;
    const question = questionText(item);
    if (!question || question.length > MAX_QUESTION_LENGTH) continue;
    const key = questionKey(question);
    if (seen.has(key)) continue;
    seen.add(key);
    questions.push(question);
  }

  const usedFallback = questions.length < count;
  if (usedFallback) {
    const bank = FALLBACK_QUESTION_BANK[config.type] || FALLBACK_QUESTION_BANK.general;
    for (const question of bank) {
      if (questions.length === count) break;
      const key = questionKey(question);
      if (seen.has(key)) continue;
      seen.add(key);
      questions.push(question);
    }
    // Only reachable if the bank is smaller than the requested count.
    const filler = fallbackQuestions(config.type, count);
    while (questions.length < count) questions.push(filler[questions.length]);
  }

  return { questions, usedFallback };
}

/**
 * Parse a model score. Accepts numbers and strings like "82", "82%" or
 * "82/100"; anything else (including "8/10" or "N/A") is rejected.
 *
 * @param {unknown} value
 * @returns {number | null} integer 0-100, or null when unusable
 */
export function parseScore(value) {
  let score = Number.NaN;
  if (typeof value === 'number') {
    score = value;
  } else if (typeof value === 'string') {
    const match = value.trim().match(/^(-?\d+(?:\.\d+)?)\s*(?:%|\/\s*100)?$/);
    if (match) score = Number(match[1]);
  }
  if (!Number.isFinite(score)) return null;
  return Math.round(Math.min(100, Math.max(0, score)));
}

/**
 * @param {unknown} value
 * @returns {string[] | null} null when the model did not return a list
 */
function cleanList(value) {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? [value] : null;
  if (!items) return null;
  const seen = new Set();
  const list = [];
  for (const item of items) {
    if (list.length === MAX_LIST_ITEMS) break;
    const text = cleanText(questionText(item) || (isRecord(item) ? item.point : ''), MAX_LIST_ITEM_LENGTH);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    list.push(text);
  }
  return list;
}

/**
 * Basic feedback used when no AI service is configured or its answer is unusable.
 *
 * @param {string} answer
 * @param {{ type: string }} config
 * @returns {import('../interviews/types').AnswerFeedback}
 */
export function heuristicFeedback(answer, config) {
  const words = answer.trim().split(/\s+/).filter(Boolean).length;
  const score = Math.max(40, Math.min(88, 42 + Math.round(words * 0.55)));
  return {
    score,
    summary: words < 40
      ? 'Your answer has a clear starting point but needs more evidence and structure.'
      : 'Your answer communicates relevant experience with a useful level of detail.',
    strengths: ['Directly addresses the question', 'Uses clear and understandable language'],
    improvements: words < 40
      ? ['Add a specific example', 'Explain your actions and measurable result']
      : ['Make the result more measurable', 'Tighten the opening sentence'],
    improvedAnswer: answer,
    followUpQuestion: config.type === 'behavioral' ? 'What measurable result came from your actions?' : undefined,
  };
}

/**
 * Convert model feedback into a valid AnswerFeedback. Without a usable score
 * the whole result falls back to heuristic feedback; otherwise only missing
 * or malformed fields are filled in.
 *
 * @param {unknown} raw parsed model JSON
 * @param {string} answer the candidate's answer
 * @param {{ type: string }} config
 * @returns {import('../interviews/types').AnswerFeedback}
 */
export function normalizeAnswerFeedback(raw, answer, config) {
  const fallback = heuristicFeedback(answer, config);
  if (!isRecord(raw)) return fallback;
  const score = parseScore(raw.score);
  if (score === null) return fallback;

  const strengths = cleanList(raw.strengths);
  const improvements = cleanList(raw.improvements);
  const followUpQuestion = cleanText(raw.followUpQuestion, MAX_QUESTION_LENGTH);

  return {
    score,
    summary: cleanText(raw.summary, MAX_SUMMARY_LENGTH) || fallback.summary,
    strengths: strengths ?? fallback.strengths,
    improvements: improvements ?? fallback.improvements,
    improvedAnswer: cleanText(raw.improvedAnswer, MAX_IMPROVED_ANSWER_LENGTH) || answer,
    followUpQuestion: followUpQuestion || undefined,
  };
}

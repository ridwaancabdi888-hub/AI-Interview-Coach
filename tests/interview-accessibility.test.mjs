import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const setupForm = await readFile(new URL('../src/components/interview/setup-form.tsx', import.meta.url), 'utf8');
const interviewRoom = await readFile(new URL('../src/components/interview/interview-room.tsx', import.meta.url), 'utf8');

test('interview setup supports native form submission and role constraints', () => {
  assert.match(setupForm, /<form[^>]+onSubmit=\{start\}/);
  assert.match(setupForm, /type="submit"/);
  assert.match(setupForm, /id="job-role"/);
  assert.match(setupForm, /minLength=\{2\}/);
  assert.match(setupForm, /maxLength=\{120\}/);
  assert.match(setupForm, /aria-describedby="job-role-help"/);
});

test('interview room exposes progress, answer guidance, and focused feedback', () => {
  assert.match(interviewRoom, /role="progressbar"/);
  assert.match(interviewRoom, /aria-valuenow=\{progress\}/);
  assert.match(interviewRoom, /aria-valuetext=/);
  assert.match(interviewRoom, /id="interview-answer"/);
  assert.match(interviewRoom, /aria-describedby=/);
  assert.match(interviewRoom, /feedbackHeadingRef\.current\?\.focus\(\)/);
  assert.match(interviewRoom, /tabIndex=\{-1\}/);
});

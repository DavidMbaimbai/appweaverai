import { describe, expect, it } from 'vitest';

import { classifyReplyIntent, deterministicReplyDraft } from './reply-intelligence';

describe('reply intelligence', () => {
  it.each([
    ['Please unsubscribe me', 'unsubscribe'],
    ['I am out of office until Monday', 'out_of_office'],
    ['This is the wrong person', 'wrong_person'],
    ['How does pricing work?', 'question'],
    ['This is too expensive for us', 'objection'],
    ['No thanks', 'negative'],
    ['Sounds good, let us talk', 'positive'],
  ] as const)('classifies %s', (body, intent) => {
    expect(classifyReplyIntent(undefined, body)).toBe(intent);
  });

  it('creates an unsent deterministic draft', () => {
    expect(deterministicReplyDraft('positive', 'Sam')).toMatchObject({ subject: 'Re: your message' });
  });
});

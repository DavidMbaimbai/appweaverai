import { describe, expect, it } from 'vitest';
import { classifyDeliverabilityEvent, withinSendWindow } from './deliverability';

describe('deliverability gates', () => {
  it('classifies provider bounce and complaint events', () => {
    expect(classifyDeliverabilityEvent({ type: 'hard_bounce' })).toBe('bounce');
    expect(classifyDeliverabilityEvent({ reason: 'spam complaint' })).toBe('complaint');
  });

  it('enforces a timezone-aware quiet window', () => {
    expect(withinSendWindow(new Date('2026-12-02T10:00:00Z'), 'UTC', 8, 18)).toBe(true);
    expect(withinSendWindow(new Date('2026-12-02T20:00:00Z'), 'UTC', 8, 18)).toBe(false);
  });
});

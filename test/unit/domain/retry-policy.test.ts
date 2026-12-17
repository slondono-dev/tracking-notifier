import { expect, test } from 'vitest';
import { nextRetryDelayMs } from '../../../src/domain/retry-policy';

const policy = { maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 60_000 };

test('the wait doubles after each failed attempt', () => {
  expect(nextRetryDelayMs(1, policy)).toBe(1000);
  expect(nextRetryDelayMs(2, policy)).toBe(2000);
  expect(nextRetryDelayMs(3, policy)).toBe(4000);
  expect(nextRetryDelayMs(4, policy)).toBe(8000);
});

test('after the last allowed attempt there is no next retry', () => {
  expect(nextRetryDelayMs(5, policy)).toBeNull();
});

test('max attempts and base delay are configurable', () => {
  const shortPolicy = { maxAttempts: 2, baseDelayMs: 10, maxDelayMs: 60_000 };

  expect(nextRetryDelayMs(1, shortPolicy)).toBe(10);
  expect(nextRetryDelayMs(2, shortPolicy)).toBeNull();
});

test('the wait never exceeds the maximum delay', () => {
  const cappedPolicy = { maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 5000 };

  expect(nextRetryDelayMs(3, cappedPolicy)).toBe(4000);
  expect(nextRetryDelayMs(4, cappedPolicy)).toBe(5000);
});
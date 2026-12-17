import { expect, test } from 'vitest';
import { signBody } from '../../../src/infrastructure/webhook/signature';

test('the same secret and body always give the same signature', () => {
  expect(signBody('secret', '{"a":1}')).toBe(signBody('secret', '{"a":1}'));
  expect(signBody('secret', '{"a":1}')).toMatch(/^sha256=[0-9a-f]{64}$/);
});

test('a different body or a different secret gives a different signature', () => {
  const original = signBody('secret', '{"a":1}');

  expect(signBody('secret', '{"a":2}')).not.toBe(original);
  expect(signBody('other-secret', '{"a":1}')).not.toBe(original);
});
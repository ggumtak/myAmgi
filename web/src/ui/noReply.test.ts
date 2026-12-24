import { expect, it } from 'vitest';
import { noReply } from './noReply';

it('knows a lost reply from a real answer', () => {
  expect(noReply('Failed to fetch')).toBe(true);
  expect(noReply('설정을 저장하지 못했습니다: Failed to fetch')).toBe(true);
  expect(noReply('NetworkError when attempting to fetch resource.')).toBe(true);
  expect(noReply('덱을 찾지 못했습니다.')).toBe(false);
  expect(noReply('')).toBe(false);
});

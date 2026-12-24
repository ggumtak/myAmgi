import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { expect, it } from 'vitest';
import { ErrorState } from './ErrorState';
import { readable } from './noReply';

it('replaces only the English words of a lost reply', () => {
  expect(readable('Failed to fetch')).toMatch(/^앱이 응답하지 않아/);
  expect(readable('NetworkError when attempting to fetch resource.')).toMatch(/^앱이 응답하지 않아/);
  expect(readable('설정을 저장하지 못했습니다: Failed to fetch')).toBe('설정을 저장하지 못했습니다: 앱이 응답하지 않았어요.');
  for (const text of ['덱을 찾지 못했습니다.', 'Failed to fetch dynamically imported module', '']) expect(readable(text)).toBe(text);
});

it('says on an error screen only that reading failed', () => {
  const html = renderToStaticMarkup(createElement(ErrorState, { message: 'Failed to fetch' }));
  expect(html).toContain('불러오지 못했어요');
  expect(html).not.toContain('fetch');
});

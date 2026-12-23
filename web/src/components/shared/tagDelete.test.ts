import { expect, it } from 'vitest';
import { childTags } from './tagDelete';

it('counts the tags that go with their parent', () => {
  expect(childTags(['책', '책::1과', '책::1과::복습', '책장', '책장::1과'], '책')).toEqual(['책::1과', '책::1과::복습']);
  expect(childTags(['JLPT::n3', 'jlpt::N2'], 'jlpt')).toHaveLength(2);
});

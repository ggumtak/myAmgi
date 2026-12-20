import { expect, it, vi } from 'vitest';
import { rows } from '../../anki/noteFields';
import { previewFields, previewNote } from './notetypePreview';

vi.mock('../../anki/noteFields', () => ({ rows: vi.fn() }));

it('reads one sample in a bound query and preserves both large ids', async () => {
  const query = vi.mocked(rows).mockResolvedValue([['9007199254740995', 'sample', 11, 0, ' one two ', 'A\u001fB']]);
  const { signal } = new AbortController();
  const sample = await previewNote('9007199254740993', signal);
  expect(query).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^select cast\(id as text\).*limit 1$/is),
    ['9007199254740993'], signal);
  expect(sample?.id?.toString()).toBe('9007199254740995');
  expect(sample?.notetypeId?.toString()).toBe('9007199254740993');
  expect(sample?.tags).toEqual(['one', 'two']);
  expect(sample?.fields).toEqual(['A', 'B']);
});

it('fills the stored positions even after a pending reorder, deletion or replacement', () => {
  const sample = ['A', 'B', 'C'];
  const stored = sample.map((name, val) => ({ name, ord: { val } }));
  expect(previewFields(sample, stored, [stored[2], stored[0], stored[1]])).toEqual(sample);
  expect(previewFields(sample, stored, [stored[2], stored[0]])).toEqual(['A', '', 'C']);
  expect(previewFields(sample, stored, [stored[0], { name: 'D' }, stored[2]])).toEqual(['A', '', 'C']);
});

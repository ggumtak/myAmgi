import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getNotetypeNames } from '../anki/notetypes';
import { searchNotes } from '../anki/search';
import { hasMaterial } from './availability';
import { detectMaterial, groupsFor } from './scope';

vi.mock('../anki/notetypes', () => ({ getNotetypeNames: vi.fn() }));
vi.mock('../anki/search', () => ({ searchNotes: vi.fn() }));
beforeEach(() => vi.resetAllMocks());

describe('JLPT material and target scope', () => {
  it('ignores unrelated note types without searching a sample collection', async () => {
    vi.mocked(getNotetypeNames).mockResolvedValue([{ name: 'Test' }, { name: 'JLPT 기초한자' }]);
    expect(await detectMaterial()).toBe(false);
    expect(searchNotes).not.toHaveBeenCalled();
  });

  it('requires scoped cards even when an empty note type is installed', async () => {
    vi.mocked(getNotetypeNames).mockResolvedValue([{ name: 'JLPT MAX덱 문법' }]);
    vi.mocked(searchNotes).mockResolvedValue([]);
    expect(await detectMaterial()).toBe(false);
  });

  it('checks names and level evidence once per collection revision, retrying failed reads', async () => {
    vi.mocked(getNotetypeNames).mockResolvedValue([{ name: 'JLPT MAX덱 어휘' }]);
    vi.mocked(searchNotes).mockResolvedValueOnce([123]).mockRejectedValueOnce(new Error('busy'))
      .mockResolvedValue([]);
    expect(await Promise.all([hasMaterial(1), hasMaterial(1)])).toEqual([true, true]);
    expect(getNotetypeNames).toHaveBeenCalledTimes(1);
    expect(searchNotes).toHaveBeenCalledTimes(1);
    await expect(hasMaterial(2)).rejects.toThrow('busy');
    expect(await hasMaterial(2)).toBe(false);
  });

  it('adds higher levels in order without merging N5 child decks into the basic group', () => {
    const labels = (target: 'N5' | 'N3' | 'N2' | 'N1') => groupsFor(target, 'words').map(g => g.label);
    expect(labels('N5')).toEqual(['N5 기본', 'N5 추가']);
    expect(labels('N3')).toEqual(['N5 기본', 'N5 추가', 'N4', 'N3']);
    expect(labels('N2')).toEqual([...labels('N3'), 'N2']);
    expect(labels('N1')).toEqual([...labels('N2'), 'N1']);
    expect(groupsFor('N3', 'grammar').map(g => g.label)).toEqual(['N5', 'N4', 'N3']);
  });
});

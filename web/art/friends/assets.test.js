import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { figureName } from '../../src/components/study/FriendArt';
import { FRIENDS } from '../../src/components/study/hatching';

// Transparent WebPs use an extended header. Check the atlas grid without a native decoder.
function size(name) {
  const file = readFileSync(new URL(`../../public/friends/${name}.webp`, import.meta.url));
  expect(file.toString('ascii', 8, 16)).toBe('WEBPVP8X');
  expect(file.readUInt32LE(4) + 8).toBe(file.length);
  return [file.readUIntLE(24, 3) + 1, file.readUIntLE(27, 3) + 1];
}

describe('collectible renders', () => {
  const names = FRIENDS.flatMap(friend => [false, true].map(crowned => figureName({ friend, crowned })));
  it('uses a different render for every look', () => {
    expect(new Set(names).size).toBe(FRIENDS.length * 2);
  });
  it.each([...names, 'reader', 'cheer'])('has a still and a 20-frame atlas for %s', name => {
    expect(size(name)).toEqual([512, 512]);
    const side = ['reader', 'cheer'].includes(name) ? 192 : 224;
    expect(size(name + '-wave')).toEqual([5 * side, 4 * side]);
  });
  it('keeps both the full set and a single egg opening within the WebP budgets', () => {
    const bytes = name => statSync(new URL(`../../public/friends/${name}.webp`, import.meta.url)).size;
    const pair = name => bytes(name) + bytes(name + '-wave');
    const shell = bytes('egg') + bytes('cracked') + bytes('split-wave');
    const day = bytes('garden');
    const night = bytes('night');
    const total = [...names, 'reader', 'cheer'].reduce((sum, name) => sum + pair(name), shell + day + night);
    expect(total).toBeLessThan(2_900_000);
    // A crown unlock can switch the stage from day to night.
    for (const name of names) expect(shell + day + night + pair(name)).toBeLessThan(450_000);
  });
  it('includes both shell states, the opening and both stages', () => {
    expect(size('egg')).toEqual([480, 480]);
    expect(size('cracked')).toEqual(size('egg'));
    expect(size('split-wave')).toEqual([5 * 288, 4 * 288]);
    expect(size('garden')).toEqual([1100, 440]);
    expect(size('night')).toEqual(size('garden'));
  });
});

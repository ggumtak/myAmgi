import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import catalog from './friends.json';

const root = new URL('../../public/friends/', import.meta.url);
const file = name => new URL(`${name}.webp`, root);
const bytes = name => statSync(file(name)).size;
const total = names => names.reduce((sum, name) => sum + bytes(name), 0);
const looks = animals => animals.flatMap(name => [name, name + '-star']);
const pairs = names => names.flatMap(name => [name, name + '-wave']);
const original = Object.keys(catalog.original);
const additions = Object.values(catalog.additions).flatMap(tier => Object.keys(tier));
const animals = [...original, ...additions];
const names = looks(animals);
const extras = ['reader', 'cheer'];
const stages = ['egg', 'cracked', 'split-wave', 'garden', 'night'];
const legacy = [...pairs([...looks(original), ...extras]), ...stages];
const costumes = animals.flatMap(name => catalog.wear.map(item => `${name}-wear-${item}`));
const files = [...legacy, ...pairs(looks(additions)), ...costumes];

// Transparent WebPs use an extended header. Check the atlas grid without a native decoder.
function size(name) {
  const data = readFileSync(file(name));
  expect(data.toString('ascii', 0, 4)).toBe('RIFF');
  expect(data.toString('ascii', 8, 16)).toBe('WEBPVP8X');
  expect(data.readUInt32LE(4) + 8).toBe(data.length);
  expect(data[20] & 0x10).toBe(0x10); // Alpha
  expect(data[20] & 0x02).toBe(0); // Static image, including each atlas
  return [data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1];
}

describe('collectible renders', () => {
  it('matches the complete art catalog, independently of the UI release', () => {
    expect(original).toHaveLength(6);
    expect(additions).toHaveLength(24);
    const tiers = Object.entries(catalog.additions);
    expect(Object.fromEntries(tiers.map(([tier, group]) => [tier, Object.keys(group).length])))
      .toEqual({ 흔함: 6, 드묾: 10, 특별: 6, 전설: 2 });
    const labels = [catalog.original, ...Object.values(catalog.additions)].flatMap(group => Object.values(group));
    expect(new Set(labels).size).toBe(30);
    expect(labels.every(label => /^[가-힣]+$/.test(label))).toBe(true);
    expect(catalog.wear).toEqual(['ribbon', 'scarf', 'hat', 'cape', 'wings']);
    expect(files).toHaveLength(279);
    expect(readdirSync(root).sort()).toEqual(files.map(name => name + '.webp').sort());
  });

  it('preserves the original 33 files byte for byte', () => {
    const hash = createHash('sha256');
    for (const filename of legacy.map(name => name + '.webp').sort()) {
      hash.update(filename).update(readFileSync(new URL(filename, root)));
    }
    expect(hash.digest('hex')).toBe('fed7ee99863a7a69e46b8ba93c4e2f1c43d3018a1aa366c67b864ed59ec1563e');
  });

  it('uses distinct stills, animations and individually fitted costumes', () => {
    expect(new Set(names).size).toBe(animals.length * 2);
    const hashes = files.map(name => createHash('sha256').update(readFileSync(file(name))).digest('hex'));
    expect(new Set(hashes).size).toBe(files.length);
  });

  it.each([...names, ...extras])('has a still and a 20-frame atlas for %s', name => {
    expect(size(name)).toEqual([512, 512]);
    const side = extras.includes(name) ? 192 : 224;
    expect(size(name + '-wave')).toEqual([5 * side, 4 * side]);
  });

  it.each(costumes)('has a transparent, full-resolution overlay for %s', name => {
    expect(size(name)).toEqual([512, 512]);
    expect(bytes(name)).toBeLessThan(25_000);
  });

  it('keeps the original and expanded sets within their WebP budgets', () => {
    expect(total(legacy)).toBeLessThan(2_900_000);
    expect(total(pairs(looks(additions)))).toBeLessThanOrEqual(260_000 * additions.length);
    expect(total(files)).toBeLessThanOrEqual(12_000_000);
    // A crown unlock can switch the stage from day to night.
    for (const name of names) expect(total(stages) + total(pairs([name]))).toBeLessThan(450_000);
  });

  it('includes both shell states, the opening and both stages', () => {
    expect(size('egg')).toEqual([480, 480]);
    expect(size('cracked')).toEqual(size('egg'));
    expect(size('split-wave')).toEqual([5 * 288, 4 * 288]);
    expect(size('garden')).toEqual([1100, 440]);
    expect(size('night')).toEqual(size('garden'));
  });
});

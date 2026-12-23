import { expect, it } from 'vitest';
import { configsForSave } from './deckOptionsLogic';

const options = (configId: number, limits: Record<number, number>) => ({
  currentDeck: { configId },
  allConfig: Object.entries(limits).map(([id, newPerDay]) => ({ config: { id: Number(id), config: { newPerDay, reviewsPerDay: 200 } } })),
});
const edit = (inner: object) => ({ ...inner, reviewsPerDay: 50 });

it('sends the presets as they are stored now, with only the edit on top', () => {
  const saved = configsForSave(options(1, { 1: 20, 2: 20 }), options(1, { 1: 15, 2: 9, 3: 5 }), 1, edit);
  expect(saved!.map(c => [c.id, c.config!.newPerDay, c.config!.reviewsPerDay])).toEqual([[2, 9, 200], [3, 5, 200], [1, 15, 50]]);
});

it('refuses when the preset is gone or the deck was moved to another one', () => {
  expect(configsForSave(options(1, { 1: 20, 2: 20 }), options(2, { 2: 20 }), 1, edit)).toBeNull();
  expect(configsForSave(options(1, { 1: 20, 2: 20 }), options(2, { 1: 20, 2: 20 }), 1, edit)).toBeNull();
  // Choosing a preset on this screen still counts.
  expect(configsForSave(options(1, { 1: 20, 2: 20 }), options(2, { 1: 20, 2: 20 }), 2, edit)?.at(-1)?.id).toBe(2);
});

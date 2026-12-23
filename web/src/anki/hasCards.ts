import { rows } from './noteFields';

/** On a device without cards Anki turns a normal sync into a full download. */
export async function hasCards() {
  return (await rows<[number]>('select 1 from cards limit 1', [])).length > 0;
}

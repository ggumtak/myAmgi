import anki, { type AnkiTypes } from '../../anki/generated';
import type { ProtoMessageCodec } from '../../anki/rpc';
import { changesSchema, withKeys, type FieldItem, type Keyed, type TemplateItem } from './notetypeItems';

type Notetype = AnkiTypes.notetypes.Notetype.$Properties;
type Item = FieldItem | TemplateItem;
export interface Draft { fields: Keyed<FieldItem>[]; templates: Keyed<TemplateItem>[]; css: string }
export type Merge =
  /** `joined`: something changed elsewhere is part of the draft now. `stored`: the engine already has all of it. */
  | (Draft & { joined: boolean; stored: boolean; conflict?: undefined })
  /** `same`: both changed one part. `structure`: positions moved elsewhere, so this draft must not be written. */
  | { conflict: 'same' | 'structure' };

// Compared as the engine stores them: an absent value and its default are the same.
type Codec = ProtoMessageCodec<object, object>;
const plain = (codec: unknown, item: object | null | undefined) => {
  const { encode, decode, toObject } = codec as Required<Codec>;
  const value = toObject.call(codec, decode.call(codec, encode.call(codec, item ?? {}).finish()),
    { defaults: true, longs: String, bytes: String, enums: String });
  delete value.id;
  return value;
};
const { Field, Template } = anki.notetypes.Notetype;
const parts = {
  field: (item: FieldItem) => ({ name: item.name ?? '', config: JSON.stringify(plain(Field.Config, item.config)) }),
  template: (item: TemplateItem) => {
    const { qFormat, aFormat, ...rest } = plain(Template.Config, item.config);
    return { name: item.name ?? '', qFormat: qFormat as string, aFormat: aFormat as string, rest: JSON.stringify(rest) };
  },
};
const text = <T extends Item>(read: (item: T) => object, items: readonly T[]) => JSON.stringify(items.map(read));

/** Whether positions no longer mean the same field or card as when the editor opened. */
function moved(base: readonly Item[], now: readonly Item[]) {
  return base.length !== now.length || now.some((item, i) => {
    const [was, is] = [String(base[i].config?.id ?? 0), String(item.config?.id ?? 0)];
    if (was !== '0' && is !== '0') return was !== is;
    // Older types carry no ids. A name found at another place now is a move, not a rename.
    return item.name !== base[i].name && (base.some(b => b.name === item.name) || now.some(n => n.name === base[i].name));
  });
}

/**
 * Puts edits made since `base` was read on top of `now`, what the engine holds at the moment of
 * saving. `updateNotetype` replaces the whole type and moves note contents by position, so an old
 * copy must never be written over a newer one. `mine` settles parts that both changed.
 */
export function mergeNotetype(base: Notetype, draft: Draft, now: Notetype, mine = false): Merge {
  let conflict = false;
  let joined = false;
  const pick = <V>(was: V, own: V, theirs: V): 'own' | 'theirs' => {
    if (theirs === was || own === theirs) return 'own';
    if (own !== was) {
      conflict = true;
      return 'own';
    }
    joined = true;
    return 'theirs';
  };
  const was = { fields: base.fields ?? [], templates: base.templates ?? [], css: base.config?.css ?? '' };
  const is = { fields: now.fields ?? [], templates: now.templates ?? [], css: now.config?.css ?? '' };
  // A save whose reply was lost: sending it again would move note contents a second time.
  if (text(parts.field, draft.fields) === text(parts.field, is.fields)
    && text(parts.template, draft.templates) === text(parts.template, is.templates) && draft.css === is.css) {
    return { ...draft, joined: false, stored: true };
  }
  const css = pick(was.css, draft.css, is.css) === 'own' ? draft.css : is.css;
  const own = {
    fields: changesSchema(was.fields, draft.fields) || text(parts.field, draft.fields) !== text(parts.field, was.fields as FieldItem[]),
    templates: changesSchema(was.templates, draft.templates) || text(parts.template, draft.templates) !== text(parts.template, was.templates as TemplateItem[]),
  };
  if (moved(was.fields, is.fields) || moved(was.templates, is.templates)) {
    if (own.fields || own.templates) return { conflict: 'structure' };
    if (conflict && !mine) return { conflict: 'same' };
    return { fields: withKeys(is.fields), templates: withKeys(is.templates), css, joined: true, stored: false };
  }

  function section<T extends Item, P extends Record<string, string>>(before: readonly T[], edited: Keyed<T>[],
    latest: readonly T[], read: (item: T) => P, build: (own: Keyed<T>, theirs: T, from: (part: keyof P) => T) => Keyed<T>): Keyed<T>[] {
    if (text(read, before) === text(read, latest)) return edited;
    if (changesSchema(before, edited)) {
      conflict = true;
      return edited;
    }
    return edited.map((item, i) => {
      const [a, b, c] = [read(before[i]), read(item), read(latest[i])];
      const from = Object.fromEntries(Object.keys(a).map(key => [key, pick(a[key], b[key], c[key])]));
      return build(item, latest[i], part => from[part as string] === 'own' ? item : latest[i]);
    });
  }
  const fields = section<FieldItem, ReturnType<typeof parts.field>>(was.fields, draft.fields, is.fields, parts.field,
    (item, _, from) => ({ ...item, name: from('name').name, config: { ...from('config').config } }));
  const templates = section<TemplateItem, ReturnType<typeof parts.template>>(was.templates, draft.templates, is.templates, parts.template,
    (item, theirs, from) => ({ ...item, mtimeSecs: theirs.mtimeSecs, usn: theirs.usn, name: from('name').name,
      config: { ...from('rest').config, qFormat: from('qFormat').config?.qFormat, aFormat: from('aFormat').config?.aFormat } }));
  if (conflict && !mine) return { conflict: 'same' };
  return { fields, templates, css, joined, stored: false };
}

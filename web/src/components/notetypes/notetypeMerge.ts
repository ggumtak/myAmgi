import anki, { type AnkiTypes } from '../../anki/generated';
import type { ProtoMessageCodec } from '../../anki/rpc';
import { changesSchema, withKeys, type FieldItem, type Keyed, type TemplateItem } from './notetypeItems';

type Notetype = AnkiTypes.notetypes.Notetype.$Properties;
type Item = FieldItem | TemplateItem;
export interface Draft { fields: Keyed<FieldItem>[]; templates: Keyed<TemplateItem>[]; css: string }
export type Merge =
  /** `joined`: something changed elsewhere is part of the draft now. */
  | (Draft & { joined: boolean; conflict?: undefined })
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

const idOf = (item: Item) => String(item.config?.id ?? 0);

/**
 * Whether positions may no longer mean the same field or card as when the editor opened. The
 * engine gives no id to items added in this app, and names alone prove nothing: a field can be
 * deleted and added again under its old name. So a draft that moves contents itself (`structural`)
 * is safe only where every item has an id. It may also be stored already, when its reply was lost.
 */
function moved(base: readonly Item[], now: readonly Item[], structural: boolean) {
  if (base.length !== now.length || now.some((item, i) => idOf(item) !== idOf(base[i]))) return true;
  const bare = now.map((_, i) => i).filter(i => idOf(now[i]) === '0');
  if (structural) return bare.length > 0;
  const changed = bare.filter(i => now[i].name !== base[i].name);
  // One new name is a rename. Two can be a swap, and a known name at a new place is a move.
  return changed.length > 1 || changed.some(i => base.some(b => b.name === now[i].name));
}

/** Template text with `{{field}}` references carried over to names given elsewhere. */
function renamed(templates: readonly TemplateItem[], names: ReadonlyMap<string, string>) {
  if (!names.size) return templates;
  const text = (value?: string | null) => value?.replace(/\{\{([^{}]*)\}\}/g, (all, inner: string) => {
    // `{{#field}}`, `{{filter:field}}`. Written back without spaces, like the engine does.
    const [, sigil, rest] = /^([#^/]?)([^]*)$/.exec(inner.trim())!;
    const at = rest.lastIndexOf(':') + 1;
    const name = names.get(rest.slice(at).trim());
    return name === undefined ? all : `{{${sigil}${rest.slice(0, at).trim()}${name}}}`;
  });
  return templates.map(item => ({ ...item, config: { ...item.config, qFormat: text(item.config?.qFormat), aFormat: text(item.config?.aFormat) } }));
}

/**
 * Puts edits made since `base` was read on top of `now`, what the engine holds at the moment of
 * saving. `updateNotetype` replaces the whole type and moves note contents by position, so an old
 * copy must never be written over a newer one. `mine` settles parts that both changed.
 */
export function mergeNotetype(base: Notetype, draft: Draft, now: Notetype, mine = false): Merge {
  const was = { fields: base.fields ?? [], templates: base.templates ?? [], css: base.config?.css ?? '' };
  const is = { fields: now.fields ?? [], templates: now.templates ?? [], css: now.config?.css ?? '' };
  const same = (a: readonly Item[], b: readonly Item[], read: (item: any) => object) => text(read, a) === text(read, b)
    && a.every((item, i) => idOf(item) === idOf(b[i]));
  if (String(base.mtimeSecs ?? 0) === String(now.mtimeSecs ?? 0) && was.css === is.css
    && same(was.fields, is.fields, parts.field) && same(was.templates, is.templates, parts.template)) {
    return { ...draft, joined: false };
  }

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
  const css = pick(was.css, draft.css, is.css) === 'own' ? draft.css : is.css;
  const structural = { fields: changesSchema(was.fields, draft.fields), templates: changesSchema(was.templates, draft.templates) };
  const touched = structural.fields || structural.templates
    || text(parts.field, draft.fields) !== text(parts.field, was.fields)
    || text(parts.template, draft.templates) !== text(parts.template, was.templates);
  if (moved(was.fields, is.fields, structural.fields)
    || moved(was.templates, is.templates, structural.templates)) {
    if (touched) return { conflict: 'structure' };
    if (conflict && !mine) return { conflict: 'same' };
    return { fields: withKeys(is.fields), templates: withKeys(is.templates), css, joined: true };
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
  // The engine rewrites templates along with a renamed field and refuses names it no longer knows.
  const names = new Map(was.fields.flatMap((f, i) => f.name && is.fields[i].name && f.name !== is.fields[i].name
    ? [[f.name, is.fields[i].name!] as const] : []));
  const templates = section<TemplateItem, ReturnType<typeof parts.template>>(renamed(was.templates, names),
    renamed(draft.templates, names) as Keyed<TemplateItem>[], is.templates, parts.template,
    (item, theirs, from) => ({ ...item, mtimeSecs: theirs.mtimeSecs, usn: theirs.usn, name: from('name').name,
      config: { ...from('rest').config, qFormat: from('qFormat').config?.qFormat, aFormat: from('aFormat').config?.aFormat } }));
  if (conflict && !mine) return { conflict: 'same' };
  return { fields, templates, css, joined };
}

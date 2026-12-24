import { expect, it } from 'vitest';
import { mergeNotetype, type Draft, type Merge } from './notetypeMerge';
import { newFieldItem, newTemplateItem, withKeys } from './notetypeItems';

const type = (change: (t: ReturnType<typeof make>) => void = () => {}) => { const t = make(); change(t); return t; };
const make = () => ({
  id: 1, name: '단어', mtimeSecs: 100, config: { css: '.card {}' },
  fields: ['앞', '뒤', '메모'].map((name, i) => ({ name, ord: { val: i }, config: { id: 10 + i, fontName: 'Arial', fontSize: 20, sticky: false } })),
  templates: ['정방향', '역방향'].map((name, i) => ({ name, ord: { val: i }, mtimeSecs: 5, usn: 1, config: { id: 20 + i, qFormat: 'Q' + i, aFormat: 'A' + i } })),
});
const draft = (change: (t: ReturnType<typeof make>) => void = () => {}): Draft => {
  const t = type(change);
  return { fields: withKeys(t.fields), templates: withKeys(t.templates), css: t.config.css };
};
const done = (m: Merge) => { if (m.conflict) throw Error(m.conflict); return m; };

it('writes the draft as it is when nothing else changed', () => {
  const mine = draft(t => { t.fields[0].name = '낱말'; });
  expect(mergeNotetype(type(), mine, type())).toEqual({ ...mine, joined: false });
});

it('keeps both when different parts changed', () => {
  const mine = draft(t => { t.fields[0].name = '낱말'; t.templates[0].config.qFormat = '내 앞면'; });
  const m = done(mergeNotetype(type(), mine, type(t => {
    t.config.css = '새 스타일'; t.fields[2].name = '설명'; t.fields[0].config.fontSize = 30;
    t.templates[0].config.aFormat = '새 뒷면'; t.templates[1].name = '거꾸로';
  })));
  expect(m.joined).toBe(true);
  expect(m.css).toBe('새 스타일');
  expect(m.fields.map(f => [f.name, f.config?.fontSize, f.ord?.val])).toEqual([['낱말', 30, 0], ['뒤', 20, 1], ['설명', 20, 2]]);
  expect(m.templates.map(t => [t.name, t.config?.qFormat, t.config?.aFormat])).toEqual([['정방향', '내 앞면', '새 뒷면'], ['거꾸로', 'Q1', 'A1']]);
  expect(m.fields.map(f => f.clientKey)).toEqual(mine.fields.map(f => f.clientKey));
});

it('asks when one part changed in both, and then keeps mine there and theirs elsewhere', () => {
  const mine = draft(t => { t.config.css = '내 것'; });
  const now = type(t => { t.config.css = '남의 것'; t.fields[1].name = '뜻'; });
  expect(mergeNotetype(type(), mine, now)).toEqual({ conflict: 'same' });
  const m = done(mergeNotetype(type(), mine, now, true));
  expect([m.css, m.fields[1].name]).toEqual(['내 것', '뜻']);
});

it('does not ask when both made the same change', () => {
  const same = (t: ReturnType<typeof make>) => { t.config.css = '같음'; };
  expect(mergeNotetype(type(), draft(t => { same(t); t.fields[0].name = '낱말'; }), type(same)).conflict).toBeUndefined();
});

it('never writes old positions over fields or cards that moved', () => {
  const rename = draft(t => { t.fields[2].name = '설명'; });
  for (const now of [
    type(t => { t.fields.splice(0, 1); }),
    type(t => { t.fields.reverse(); }),
    type(t => { t.fields.reverse(); t.fields.forEach(f => { f.config.id = 0; }); }),
    type(t => { t.templates.reverse(); }),
    type(t => { t.fields[1] = { ...t.fields[1], name: '새 필드', config: { ...t.fields[1].config, id: 99 } }; }),
  ]) for (const mine of [false, true]) expect(mergeNotetype(type(), rename, now, mine)).toEqual({ conflict: 'structure' });
  const style = done(mergeNotetype(type(), draft(t => { t.config.css = '내 것'; }), type(t => { t.fields.reverse(); })));
  expect([style.css, style.fields.map(f => f.name)]).toEqual(['내 것', ['메모', '뒤', '앞']]);
});

it('asks before my own move meets another change in the same list', () => {
  const mine = draft(t => { t.fields.reverse(); });
  expect(mergeNotetype(type(), mine, type(t => { t.fields[0].name = '낱말'; }))).toEqual({ conflict: 'same' });
  const m = done(mergeNotetype(type(), mine, type(t => { t.templates[0].config.qFormat = '새 앞면'; })));
  expect(m.fields.map(f => f.ord?.val)).toEqual([2, 1, 0]);
  expect(m.templates[0].config?.qFormat).toBe('새 앞면');
});

// The engine gives no id to items added in the app, so the id stays 0 after a save.
const bare = (t: ReturnType<typeof make>) => { for (const x of [...t.fields, ...t.templates]) x.config.id = 0; };
const applied = (d: Draft) => type(t => {
  t.mtimeSecs = 101;
  t.fields = d.fields.map((f, i) => ({ ...structuredClone(f), ord: { val: i }, config: { id: 0, ...f.config } })) as typeof t.fields;
  t.templates = d.templates.map((x, i) => ({ ...structuredClone(x), ord: { val: i }, config: { id: 0, ...x.config } })) as typeof t.templates;
});

it('does not repeat a structural save whose reply was lost', () => {
  const edits: ((d: Draft) => void)[] = [
    d => { d.fields.splice(0, 1); d.fields.push(newFieldItem('새 필드')); },
    d => { d.fields.pop(); d.fields.push(newFieldItem('새 필드')); },
    d => { d.fields.pop(); d.fields.push(newFieldItem('메모')); },
    d => { d.fields.reverse(); },
    d => { d.fields.reverse(); d.fields.forEach(f => { f.name += '2'; }); },
    d => { const [a, b, c] = d.fields; d.fields = [{ ...b, name: '앞' }, { ...a, name: '뒤' }, c]; },
    d => { d.templates.pop(); d.templates.push(newTemplateItem('새 카드', 'Q', 'A')); },
    d => { d.templates.reverse(); },
  ];
  for (const ids of [() => {}, bare]) for (const edit of edits) for (const mine of [false, true]) {
    const d = draft(ids);
    edit(d);
    // First save: nothing changed elsewhere, so the draft goes out exactly as it is.
    expect(mergeNotetype(type(ids), d, type(ids), mine)).toEqual({ ...d, joined: false });
    const stored = applied(d);
    expect(mergeNotetype(type(ids), d, stored, mine)).toEqual({ conflict: 'structure' });
    // Nor after another edit on top, which no longer looks like what was sent.
    d.fields[0] = { ...d.fields[0], name: '다른 이름' };
    d.templates[0] = { ...d.templates[0], name: '다른 카드' };
    expect(mergeNotetype(type(ids), d, stored, mine)).toEqual({ conflict: 'structure' });
  }
});

it('never drops or moves over an item that was replaced elsewhere', () => {
  const now = (t: ReturnType<typeof make>) => { t.mtimeSecs = 101; t.fields[2] = { ...t.fields[2], name: '새 필드', config: { ...t.fields[2].config, id: 0 } }; };
  for (const ids of [() => {}, bare]) {
    const d = draft(ids);
    d.fields.pop();
    expect(mergeNotetype(type(ids), d, type(t => { ids(t); now(t); }), true)).toEqual({ conflict: 'structure' });
  }
});

it('takes two new names without ids for a possible swap, one for a rename', () => {
  const mine = draft(t => { bare(t); t.fields[0].name = '내 이름'; });
  const now = (...names: string[]) => type(t => { bare(t); t.mtimeSecs = 101; names.forEach((name, i) => { t.fields[i].name = name; }); });
  expect(mergeNotetype(type(bare), mine, now('뒤2', '앞2'), true)).toEqual({ conflict: 'structure' });
  expect(mergeNotetype(type(bare), mine, now('앞', '뒤2'), true).conflict).toBeUndefined();
});

it('reads broken template text without getting stuck', () => {
  const text = '{{' + ' '.repeat(20_000) + '{{앞';
  const now = type(t => { t.fields[0].name = '낱말'; });
  const m = done(mergeNotetype(type(), draft(t => { t.templates[0].config.qFormat = text; }), now));
  expect(m.templates[0].config?.qFormat).toBe(text);
}, 1000);

it('carries a field name given elsewhere into my template text', () => {
  const text = '{{앞}} {{#앞}}{{ type:앞 }}{{/앞}} {{앞뒤}}';
  const now = type(t => { t.fields[0].name = '낱말'; t.templates[0].config.qFormat = '{{낱말}}'; });
  const m = done(mergeNotetype(type(t => { t.templates[0].config.qFormat = '{{앞}}'; }), draft(t => { t.templates[0].config.qFormat = text; }), now));
  expect(m.templates[0].config?.qFormat).toBe('{{낱말}} {{#낱말}}{{type:낱말}}{{/낱말}} {{앞뒤}}');
  expect(m.fields[0].name).toBe('낱말');
});

it('treats a missing value and its default as equal', () => {
  const bare = type(t => { t.fields.forEach(f => { delete (f.config as { sticky?: boolean }).sticky; }); });
  expect(done(mergeNotetype(bare, draft(t => { t.fields[0].name = '낱말'; }), type())).joined).toBe(false);
});

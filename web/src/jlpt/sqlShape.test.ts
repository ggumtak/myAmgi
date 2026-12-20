import { describe, expect, it } from 'vitest';

// A per-card join on the templates table froze the whole app for over a
// minute on a real collection: shared-deck template config blobs are
// megabytes, and every lookup read them while the engine lock was held.
// Template names must come from the small materialized copy (`tpl`) or a
// single name-indexed subquery.
const sources = {
  ...import.meta.glob('./**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob('../anki/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }),
} as Record<string, string>;

const blobTables = 'templates|notetypes';
const notAlias = /^(on|where|join|left|inner|cross|outer|natural|group|order|limit|union|using|and|or)$/;

// Normalize quoting, schema prefixes and whitespace, then report every read
// that can pull a template/notetype config blob once per row.
function sqlProblems(text: string) {
  const sql = text.toLowerCase()
    .replace(/["`[]?\b(templates|notetypes|config)\b["`\]]?/g, '$1')
    .replace(/\bmain\.(templates|notetypes)\b/g, '$1')
    .replace(/\s+/g, ' ');
  const problems: string[] = [];
  if (/\bjoin (templates)\b/.test(sql) || /, ?templates (as )?[a-z_]\w* (on|where|join)\b/.test(sql))
    problems.push('per-row templates join');
  if (/\bfrom templates\b[^()]*?\bntid\s*=\s*\w+\s*\./.test(sql))
    problems.push('correlated template lookup');
  const names = new Set(blobTables.split('|'));
  for (const m of sql.matchAll(new RegExp(`\\b(?:from|join) (${blobTables})(?: as)?(?: ([a-z_]\\w*))?`, 'g')))
    if (m[2] && !notAlias.test(m[2])) names.add(m[2]);
  for (const name of names) {
    if (new RegExp(`\\b${name}\\.(\\*|config)\\b|\\b${name}\\.\\*`).test(sql)) problems.push(`blob column via ${name}`);
  }
  for (const m of sql.matchAll(new RegExp(`select (?:distinct )?([^()]*?) from (${blobTables})\\b`, 'g')))
    if (/(^|[\s,.])(\*|config)($|[\s,])/.test(m[1])) problems.push(`blob projection from ${m[2]}`);
  return problems;
}

describe('JLPT SQL shape', () => {
  it('never joins the templates table per row', () => {
    const files = Object.entries(sources).filter(([name]) => !/\.test\./.test(name));
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter(([, text]) => /join\s+templates\b/i.test(text)).map(([name]) => name)).toEqual([]);
    expect(files.flatMap(([name, text]) => sqlProblems(text).map(p => `${name}: ${p}`))).toEqual([]);
  });

  it('reads the vocabulary ordinal independently of the outer notes and cards', () => {
    const sql = sources['./dailyExtras.ts'].replace(/\s+/g, ' ');
    expect(sql).toMatch(/select ord from templates where ntid\s*=\s*\(select id from notetypes where name\s*=\s*\?\)/i);
  });

  it('rejects blob reads and accepts narrow materialized metadata', () => {
    const rejected = [
      'select c.id, t.name from cards c join templates t on t.ntid = c.mid',
      'SELECT c.id FROM cards c\n  LEFT   JOIN "templates" AS t ON t.ntid=c.mid AND t.ord=c.ord',
      'select 1 from cards c inner join main.`templates` x on x.ord = c.ord',
      'select c.id from cards c, templates t where t.ord = c.ord',
      'select * from templates where ntid = ?',
      'select config from templates where ntid = ? and ord = ?',
      'select nt.* from notetypes nt where nt.name = ?',
      'select n.id, nt.config from notes n join notetypes nt on nt.id = n.mid',
      'select n.id, "notetypes".config from notes n join notetypes on notetypes.id = n.mid',
      'select ntid, ord, name, config from templates',
      "c.ord=(select ord from templates where ntid=nt.id and name='어휘')",
    ];
    const accepted = [
      'with tpl as materialized (select ntid,ord,name from templates) select c.id from cards c left join tpl t on t.ntid=c.mid and t.ord=c.ord',
      "select ord from templates where ntid = ? and name = '어휘'",
      "c.ord=(select ord from templates where ntid=(select id from notetypes where name=?) and name='어휘')",
      'select n.id from notes n where n.mid = (select id from notetypes where name = ?)',
      'select 1 from notetypes nt join notes n on n.mid=nt.id join fields f on f.ntid=nt.id',
      "select c.crt||'/'||nt.id from col c cross join notetypes nt where nt.name = ?",
      "import { getNotetype } from './notetypes'; const t = type.templates.findIndex(x => x.config)",
    ];
    for (const sql of rejected) expect(sqlProblems(sql), sql).not.toEqual([]);
    for (const sql of accepted) expect(sqlProblems(sql), sql).toEqual([]);
  });
});

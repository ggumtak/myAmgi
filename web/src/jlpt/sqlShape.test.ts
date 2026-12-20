import { describe, expect, it, vi } from 'vitest';
import { rows } from '../anki/noteFields';
import { courses } from './counts';

vi.mock('../anki/noteFields', () => ({ rows: vi.fn(async () => []) }));

// A per-card join on the templates table froze the whole app for over a
// minute on a real collection: shared-deck template config blobs are
// megabytes, and every lookup read them while the engine lock was held.
// Template names must come from the small materialized copy (`tpl`) or a
// single name-indexed subquery.
const sources = {
  ...import.meta.glob('./**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob('../anki/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }),
} as Record<string, string>;

// Admit just the small, uncorrelated template projections used here so a
// flattened CTE cannot become a card join. Dynamic SQL also needs engine tests.
function sqlProblems(text: string) {
  const sql = text.toLowerCase()
    .replace(/\/\*[\s\S]*?\*\/|--[^\n]*/g, ' ')
    .replace(/["\x60\[\]]/g, '')
    .replace(/\s*([.,=])\s*/g, '$1')
    .replace(/\bmain\.(templates|notetypes)\b/g, '$1')
    .replace(/\s+/g, ' ');
  const problems: string[] = [];
  const rest = sql
    .replace(/\bas materialized\s*\(\s*select ntid,ord,name from templates\s*\)/g, '')
    .replace(/\(select id from notetypes where name=\?\)/g, '?')
    .replace(/\bselect (?:1,ord,name|ord) from templates where ntid=\?(?: and name=(?:'[^']*'|\?))?(?=\s*(?:\)|order by\b|;|$))/g, '');
  if (/\b(?:from|join) templates\b|\bfrom [^;()]*,templates\b/.test(rest))
    problems.push('unbounded templates read');

  const aliases = new Set(['notetypes']);
  for (const m of sql.matchAll(/(?:\b(?:from|join) |,)notetypes(?: as)? ([a-z_]\w*)/g)) {
    if (!/^(on|where|join|left|inner|cross|outer|natural|group|order|limit|union|using|and|or)$/.test(m[1])) aliases.add(m[1]);
  }
  for (const name of aliases) {
    if (new RegExp('\\b' + name + '\\.(?:\\*|config\\b)').test(sql)) problems.push('blob column via ' + name);
  }
  // Catch unqualified config, including hex(config), and a bare * on either
  // side of a join. count(*) and the outer SELECT * FROM (WITH ...) are safe.
  for (const m of sql.matchAll(/\bselect (?:distinct )?((?:(?!\b(?:select|from)\b)[^;])+?) from (?:notetypes\b|[^();]*?(?:\bjoin |,)notetypes\b)/g)) {
    if (/(?:^|,)\s*\*\s*(?:,|$)|(?:^|[^\w.])config\b/.test(m[1])) problems.push('notetype blob projection');
  }
  return problems;
}

describe('JLPT SQL shape', () => {
  it('classifies the full course scan with constant sets of type and ordinal pairs', async () => {
    await courses('N2', { today: 0, start: 0, cutoff: 86400 }, {} as never, () => undefined);
    expect(rows).toHaveBeenCalledOnce();
    const sql = vi.mocked(rows).mock.calls[0][0].replace(/\s+/g, ' ');
    expect(sql).toMatch(/^select /i);
    expect(sql).not.toMatch(/\bjoin (?:notetypes|tpl)\b/i);
    expect(sql.match(/\(n\.mid,\s*c\.ord\) in \(select ntid,\s*ord from tpl/gi)).toHaveLength(2);
    expect(sqlProblems(sql)).toEqual([]);
  });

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
      'select 1 from cards c left join /* ord */ "main" . [templates] as [t] on [t].ord=c.ord',
      'select 1 from cards, main.templates where ntid=mid',
      'select t.ord from templates t join cards c on c.ord=t.ord',
      'select ord from templates where n.mid=ntid',
      'select t.ord from templates t where t.ntid=? and t.ord=c.ord',
      'with tpl as (select ntid,ord,name from templates) select t.ord from cards c join tpl t on t.ord=c.ord',
      'select nt . [config] from notes n join "notetypes" as "nt" on nt.id=n.mid',
      'select [t].* from [main].[notetypes] [t]',
      'select hex(config) from notetypes',
      'select distinct n.id, * from notes n join notetypes nt on nt.id=n.mid',
      'select n.id, config from notes n left join notetypes nt on nt.id=n.mid',
      'select n.id, nt.* from notes n, notetypes nt where n.mid=nt.id',
      'select * from notes n,notetypes nt where n.mid=nt.id',
      'select n.id from notes n join -- metadata\n main . `templates` t on t.ntid=n.mid',
    ];
    const accepted = [
      'with tpl as materialized (select ntid,ord,name from templates) select c.id from cards c left join tpl t on t.ntid=c.mid and t.ord=c.ord',
      "select ord from templates where ntid = ? and name = '어휘'",
      "c.ord=(select ord from templates where ntid=(select id from notetypes where name=?) and name='어휘')",
      'select n.id from notes n where n.mid = (select id from notetypes where name = ?)',
      'select 1 from notetypes nt join notes n on n.mid=nt.id join fields f on f.ntid=nt.id',
      'select count(*), max(nt.name) from notetypes nt',
      'select n.*, nt.id from notes n join notetypes nt on nt.id=n.mid',
      'select * from (with tpl as materialized (select ntid,ord,name from templates) select ord from tpl)',
      "select c.crt||'/'||nt.id from col c cross join notetypes nt where nt.name = ?",
      "import { getNotetype } from './notetypes'; const t = type.templates.findIndex(x => x.config)",
    ];
    expect(rejected.filter(sql => !sqlProblems(sql).length)).toEqual([]);
    expect(accepted.filter(sql => sqlProblems(sql).length)).toEqual([]);
  });
});

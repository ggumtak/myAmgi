import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let time: number;
let frames: FrameRequestCallback[];
let t: typeof import('./phoneTimings').timings;
beforeEach(async () => {
  vi.resetModules();
  time = 0;
  frames = [];
  vi.stubGlobal('performance', {
    now: () => time,
    getEntriesByType: () => [{ redirectStart: 3, redirectEnd: 7, responseStart: 12, responseEnd: 16 }],
    getEntriesByName: () => [{ startTime: 77 }],
  });
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal('PerformanceObserver', undefined);
  t = (await import('./phoneTimings')).timings;
});
afterEach(() => { vi.unstubAllGlobals(); });

function frame(ms = 10) {
  time += ms;
  frames.splice(0).forEach(f => f(time));
}
function question() {
  t.card('queue');
  t.card('data');
  t.sent('question')?.();
  frame();
  frame();
}
const line = (k: string) => t.copy()!.split('\n').find(row => row.startsWith(k + ' '));
const zero = () => 'wait;dur=0, exec;dur=0';

it('retains independent windows, a true median and nearest rank p90 only at ten', () => {
  for (let i = 1; i <= 12; i++) {
    t.first('jlpt');
    t.mounted();
    time += i * 10;
    question();
    if (i === 2) expect(line('F')).toContain('F 2/35/-/40');
    if (i === 9) expect(line('F')).toContain('F 9/70/-/110');
    if (i === 10) expect(line('F')).toContain('F 10/75/110/120');
  }
  for (let i = 0; i < 100; i++) { t.grade(); question(); }
  expect(line('G')).toContain('G 10/20/20/20');
  expect(line('F')).toContain('F 10/95/130/140');
  expect(t.copy()!.split('\n').filter(l => l.startsWith('F+ ')).map(l => Number(l.split(' lf')[0].split(' r')[0].split('/').pop())))
    .toEqual([90, 100, 110, 120, 130, 140]);
});

it('splits a JLPT start at the tap, including a frame that beat the data', () => {
  time = 700;
  t.summaryBusy(true);
  t.syncState(true, false);
  t.first('jlpt');
  t.route(false, false, true);
  t.summaryBusy(false);
  t.syncState(false, false);
  time += 150;
  t.mark('F', 'plan');
  t.route(true, false, false);
  time += 20;
  t.mounted();
  time += 10;
  t.card('frame');
  time += 50;
  t.card('queue');
  time += 20;
  t.card('data');
  t.card('frame');
  time += 8;
  const ready = t.sent('question');
  time += 30;
  ready?.();
  ready?.();
  frame();
  expect(line('F')).toBe('F 0');
  frame();
  expect(line('F')).toContain('F 1/308/-/308 lf- | jlpt h1 s1 plan150 mount170 queue230 data250 frame180 send258 dom288 paint308');
  expect(frames).toHaveLength(0);
});

it('keeps missing, partial, malformed and zero timings distinct, including aborted requests', () => {
  t.first('deck');
  for (const v of [undefined, null, '', 'wait;dur=4', 'wait;dur=-1, exec;dur=3', 'wait;dur=0, exec;dur=NaN']) {
    t.rpc('getCurrentDeck')?.(() => v, true);
  }
  t.rpc('deckTree')?.(() => { throw Error(); }, false);
  question();
  expect(line('F')).toContain('r0/7 - p0/0/1');
  t.grade();
  t.rpc('answerCard')?.(zero, true);
  question();
  expect(line('G')).toContain('r1/1 0/0/0');
});

it('charges a physical RPC once to each overlapping sync and grade, even if calls finish out of order', () => {
  const end = t.sync();
  time = 3;
  const sync = t.rpc('sync.run')!;
  time = 20;
  t.grade();
  time = 22;
  const answer = t.rpc('myamgiTodayAnswer')!;
  time = 45;
  answer(() => 'wait;dur=17, exec;dur=2', true);
  answer(zero, true);
  t.mark('G', 'save');
  const queue = t.rpc('myamgiTodayQueue')!;
  time = 60;
  sync(() => 'wait;dur=0, exec;dur=45', true);
  end?.(true, true);
  time = 70;
  queue(() => 'wait;dur=10, exec;dur=8', true);
  t.mark('G', 'next');
  question();
  expect(line('S')).toContain('S 1/60/-/60 lf- | media post3 reply60 r2/3 17/47/17 p0/1/0');
  expect(line('G')).toContain('s1 accept0 post2 save25 next50');
  expect(line('G')).toContain('r2/2 27/10/17 p1/0/0 myamgiTodayQueue=25 myamgiTodayAnswer=23');
});

it('freezes RPC totals on completion and ranks only the slowest sample’s three calls', () => {
  t.first('deck');
  const late = t.rpc('graphs')!;
  for (const [name, ms] of [['getCard', 19], ['getNote', 12], ['getDeck', 8], ['getUndoStatus', 13]] as const) {
    const done = t.rpc(name);
    time += ms;
    done?.(zero, true);
  }
  question();
  const slow = line('F')!;
  expect(slow).toContain('r4/5 0/0/0 p0/1/0 getCard=19 getUndoStatus=13 getNote=12');
  expect(slow).not.toContain('getDeck');
  t.first('plan');
  late(() => 'wait;dur=555, exec;dur=111', true);
  question();
  expect(line('F')!.split('|')[1]).toBe(slow.split('|')[1]);
  expect(t.copy()).not.toMatch(/graphs|555|111/);
  expect(t.copy()!.split('\n').at(-1)).toContain('r0/0 - p1/0/0');
});

it('drops an empty queue, a failure, a hidden page and a replaced frame, including stale completions', () => {
  t.grade();
  t.cardCancelled();
  t.grade();
  t.cancel('G', true);
  t.grade();
  t.card('data');
  const old = t.sent('question');
  t.visibility(true);
  time += 60_000;
  t.visibility(false);
  t.visibility(false);
  t.grade();
  old?.();
  t.card('data');
  t.sent('question')?.();
  frame();
  t.cardCancelled();
  frame();
  expect(line('R')).toContain('R 1/20/-/20');
  expect(line('G')).toBe('G 0 c3/e1');
  t.sync()?.(false);
  expect(line('S')).toBe('S 0 c0/e1');
  t.grade();
  question();
  expect(line('G')).toContain('G 1/20/-/20 lf- c3/e1');
});

it('requires both a painted answer and enabled grade buttons in either order', () => {
  t.answer(false);
  t.typed();
  time += 12;
  const ready = t.sent('answer');
  time += 3;
  t.buttons();
  time += 5;
  ready?.();
  frame();
  frame();
  expect(line('A')).toContain('tap s0 typed send12 dom20 paint40 buttons15');
  t.answer(true);
  t.sent('answer')?.();
  frame(); frame();
  expect(line('A')).toContain('A 1/');
  time += 30;
  t.buttons();
  expect(line('A')).toContain('auto s0 send0 dom0 paint20 buttons50');
  expect(line('buttons')).toBe('buttons 2/33/-/50');
});

it('only completes launch, back and a live Home read after a committed tree and two frames', () => {
  time = 50;
  t.launch();
  time = 60;
  t.home('initial');
  t.mark('L', 'ui');
  t.settled();
  expect(frames).toHaveLength(0);
  time = 100;
  t.mark('H', 'read');
  time = 225;
  t.mark('H', 'tree');
  t.settled();
  t.settled();
  frame(); frame();
  expect(line('L')).toContain('L 1/245/-/245 lf- | s0 redirect4 first12 html16 js50 ui60 prefs- fcp77 home225');
  expect(line('H')).toContain('H 1/185/-/185 lf- | initial s0 read40 tree165 ready165');
  t.mounted();
  t.leave();
  time += 8;
  t.route(false, true, false);
  time += 3;
  t.home('initial');
  time += 25;
  t.mark('H', 'tree');
  t.settled();
  frame(); frame();
  expect(line('B')).toContain('B 1/56/-/56 lf- | s0 route8 read11 tree36 ready36');
});

it('keeps a resume refresh and counts each wake once even if Home hears it before the app', () => {
  for (let i = 0; i < 11; i++) {
    t.visibility(true);
    time += 60_000;
    t.visibility(false);
    t.home('quiet');
    t.visibility(false);
    time += i;
    t.mark('H', 'tree');
    t.settled();
    frame(); frame();
  }
  expect(line('R')).toContain('R 10/26/29/30 lf- | s0 raf20');
  expect(line('H')).toContain('H 10/26/29/30 lf- | resume');
});

it('counts long frames delivered after paint by overlap and ignores script attribution', () => {
  let emit!: (entries: object[]) => void;
  vi.stubGlobal('PerformanceObserver', class {
    static supportedEntryTypes = ['long-animation-frame'];
    constructor(fn: (list: unknown) => void) { emit = items => fn({ getEntries: () => items }); }
    observe() {}
  });
  t.launch();
  time = 120;
  t.first('plan');
  const end = t.sync();
  time = 150;
  question();
  time = 180;
  end?.(true);
  emit([{ startTime: 0, duration: 120 }, { startTime: 100, duration: 62, scripts: ['private'] }, { startTime: 170, duration: 81 }]);
  expect(line('F')).toContain('lf1/62 | plan h0 s0+');
  expect(line('S')).toContain('lf2/81');
  expect(t.copy()).not.toContain('private');
});

it('counts sync.run from the turn queue, keeps the caller’s result and drops a rejected run', async () => {
  const { inTurn } = await import('./collectionTurn');
  const { host } = await import('./host');
  const { callRaw } = await import('./anki/rpc');
  let release!: () => void;
  const blocker = inTurn(() => new Promise<void>(r => { release = r; }));
  let reply!: () => void, sent!: () => void;
  const posted = new Promise<void>(resolve => { sent = resolve; });
  const headers = { 'Server-Timing': 'wait;dur=6, exec;dur=7' };
  const send = vi.fn((path: string) => path.endsWith('sync.run')
    ? new Promise<Response>(resolve => {
      reply = () => resolve(Response.json({ ok: true }, { headers }));
      sent();
    })
    : Promise.resolve(new Response(new Uint8Array(), { headers })));
  vi.stubGlobal('fetch', send);
  const sync = host.syncRun();
  expect(send).not.toHaveBeenCalled();
  time = 75;
  release();
  await blocker;
  await posted;
  t.grade();
  time = 80;
  await callRaw('answerCard', new Uint8Array());
  time = 100;
  question();
  time = 145;
  reply();
  expect(await sync).toEqual({ ok: true });
  expect(line('G')).toContain('s1 accept0 post5');
  expect(line('G')).toContain('r1/1 6/7/6 p1/0/0 answerCard=0');
  expect(line('S')).toContain('post75 reply145 r2/2 12/14/6');
  send.mockRejectedValueOnce(new Error('lost'));
  await expect(host.syncRun()).rejects.toThrow('lost');
  expect(line('S')).toContain('S 1/145/-/145 lf- c0/e1');
  expect(send).toHaveBeenCalledTimes(3);
});

it('fits a busy page with six individual entries into a chat message, and starts clean after reload', async () => {
  vi.stubGlobal('navigator', { userAgent: 'HeadlessChrome/145.0 Mobile' });
  t.launch();
  for (let i = 0; i < 10; i++) {
    t.home('initial');
    t.mark('H', 'read');
    time += 230;
    t.mark('H', 'tree');
    t.settled();
    frame(); frame();
    const sync = t.sync();
    const post = t.rpc('sync.run');
    t.first('jlpt');
    time += 450;
    t.mark('F', 'plan');
    t.mounted();
    for (const turn of ['F', 'G']) {
      if (turn === 'G') t.grade();
      for (const method of ['myamgiTodayQueue', 'getDeckConfigsForUpdate', 'renderExistingCard']) {
        const done = t.rpc(method);
        time += 260;
        done?.(() => 'wait;dur=107, exec;dur=111', true);
      }
      t.card('frame');
      question();
      t.answer(false);
      t.sent('answer')?.();
      t.buttons();
      frame(); frame();
    }
    post?.(zero, true);
    sync?.(true);
    t.leave();
    t.route(false, true, false);
    t.home('initial');
    t.mark('H', 'tree');
    t.settled();
    frame(); frame();
    t.visibility(true); t.visibility(false);
    frame(); frame();
  }
  const text = t.copy({ uiVersion: '2.0.161', build: 100 })!;
  expect(text).toContain('WV145');
  expect(text.length).toBeLessThan(1800);
  expect(text.match(/^F\+ /gm)).toHaveLength(6);
  vi.resetModules();
  expect((await import('./phoneTimings')).timings.copy()).not.toContain('F+');
});

it('a broken observer, clock, header or animation API cannot interrupt the caller', () => {
  vi.stubGlobal('PerformanceObserver', class {
    static supportedEntryTypes = ['long-animation-frame'];
    constructor() { throw Error(); }
  });
  t.launch();
  vi.stubGlobal('requestAnimationFrame', () => { throw Error(); });
  t.grade();
  t.rpc('getNote')?.(() => { throw Error(); }, false);
  question();
  vi.stubGlobal('performance', { now() { throw Error(); } });
  t.first('deck');
  t.rpc('sync.run');
  t.mark('F', 'mount');
  expect(line('G')).toBe('G 0 c1/e0');
});

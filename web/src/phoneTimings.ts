// One document only. Use the page's monotonic clock, never a study clock or a wall clock.
// Keep separate windows so a long review cannot evict startup or the last few entries.
const limits = { L: 1, H: 10, F: 10, A: 10, G: 10, B: 10, S: 10, R: 10 };
type Kind = keyof typeof limits;
const kinds = Object.keys(limits) as Kind[];
const points = {
  L: ['redirect', 'first', 'html', 'js', 'ui', 'prefs', 'fcp', 'home'],
  H: ['read', 'tree', 'ready'],
  F: ['plan', 'mount', 'queue', 'data', 'frame', 'send', 'dom', 'paint'],
  A: ['send', 'dom', 'paint', 'buttons'],
  G: ['accept', 'post', 'save', 'next', 'queue', 'data', 'send', 'dom', 'paint'],
  B: ['route', 'read', 'tree', 'ready'],
  S: ['post', 'reply'],
  R: ['raf'],
} as const;
type Point = typeof points[Kind][number];
const sources = ['jlpt', 'plan', 'deck', 'custom', 'more', 'initial', 'quiet', 'user', 'auto', 'tap', 'resume', 'synced'] as const;
type Source = typeof sources[number];
type Sample = {
  kind: Kind; source?: Source; start: number; ms: number; at: Partial<Record<Point, number>>;
  home: boolean; sync: boolean; overlap: boolean; media: boolean; typed: boolean; opacity: boolean;
  pre: number; out: number; errors: number; calls: number; timed: number;
  wait: number; exec: number; maxWait: number; slow: { name: string; ms: number }[];
  frames: number; longest: number;
};

const active: Partial<Record<Kind, Sample>> = {};
const history = new Map(kinds.map(k => [k, { rows: [] as Sample[], cancelled: 0, failed: 0 }]));
let pending = 0, syncing = false, media = false, homeReads = false, summary = false;
let hidden = false, inStudy = false, afterSync = false, frames = false;
let observer: PerformanceObserver | undefined;
let opacity: MutationObserver | undefined;
function stopWatching() {
  opacity?.disconnect();
  opacity = undefined;
}

// All entry points, including asynchronous continuations, are best effort.
function safe<A extends unknown[], T>(fn: (...args: A) => T) {
  return (...args: A) => {
    try { return fn(...args); } catch { return undefined; }
  };
}
const now = () => performance.now();
const current = (s: Sample) => active[s.kind] === s;
function discard(kind: Kind, failed = false): undefined {
  if (!active[kind]) return;
  delete active[kind];
  history.get(kind)![failed ? 'failed' : 'cancelled']++;
  if (kind === 'F' || kind === 'A' || kind === 'G') stopWatching();
}

function begin(kind: Kind, source?: Source, start = now()) {
  discard(kind);
  if (hidden && kind !== 'S') return;
  const s: Sample = {
    kind, source: source && sources.includes(source) ? source : undefined, start, ms: 0, at: {},
    home: !!active.H || homeReads || summary, sync: !!active.S || syncing,
    overlap: false, media, typed: false, opacity: false,
    pre: pending, out: 0, errors: 0, calls: 0, timed: 0,
    wait: 0, exec: 0, maxWait: 0, slow: [], frames: 0, longest: 0,
  };
  if (kind === 'S') overlap();
  active[kind] = s;
  return s;
}

function mark(kind: Kind, point: Point, time?: number) {
  const s = active[kind];
  if (!s || s.at[point] !== undefined) return;
  const ms = Math.round((time ?? now()) - s.start);
  if (Number.isSafeInteger(ms) && ms >= 0) s.at[point] = ms;
}

function finish(s: Sample, end = now()) {
  if (!current(s)) return;
  const ms = Math.round(end - s.start);
  if (!Number.isSafeInteger(ms) || ms < 0) return discard(s.kind, true);
  delete active[s.kind];
  s.ms = ms;
  const rows = history.get(s.kind)!.rows;
  if (rows.length === limits[s.kind]) rows.shift();
  rows.push(s);
}

function painted(s: Sample) {
  requestAnimationFrame(safe(() => {
    if (!current(s)) return;
    if (s.kind === 'R') mark('R', 'raf');
    requestAnimationFrame(safe(() => {
      if (!current(s)) return;
      const end = now();
      if (s.kind !== 'R' && s.kind !== 'H') mark(s.kind, 'paint', end);
      if (s.kind === 'A' && s.at.buttons === undefined) return;
      if (s.kind === 'H') {
        const ready = s.start + s.at.ready!;
        if (active.L) {
          mark('L', 'home', ready);
          finish(active.L, end);
        }
        if (active.B) {
          mark('B', 'tree', s.start + s.at.tree!);
          mark('B', 'ready', ready);
          finish(active.B, end);
        }
      }
      finish(s, end);
    }));
  }));
}

// Delivery can lag the second rAF. Credit a frame to each interval it actually
// overlapped, including completed ones. Never retain an entry or script info.
const observeFrames = safe(() => {
  const type = 'long-animation-frame';
  if (!PerformanceObserver.supportedEntryTypes.includes(type)) return;
  observer = new PerformanceObserver(safe(list => {
    for (const { startTime, duration } of list.getEntries()) {
      const count = (s: Sample) => {
        if (startTime + duration <= s.start || (!current(s) && startTime >= s.start + s.ms)) return;
        s.frames++;
        s.longest = Math.max(s.longest, Math.round(duration));
      };
      for (const k of kinds) {
        if (active[k]) count(active[k]);
        history.get(k)!.rows.forEach(count);
      }
    }
  }));
  observer.observe({ type, buffered: true });
  frames = true;
});

function overlap() {
  for (const s of Object.values(active)) if (s.kind !== 'S') s.overlap = true;
}

// Only literals from the two RPC clients may become labels. Unknown calls still
// count, but even a valid-looking arbitrary string must never reach the buffer.
const methods = new Set(`addDeck addMediaFile addNote addNoteTags addNotetype addOrUpdateFilteredDeck addOrUpdateNotetype
allBrowserColumns allTags answerCard backup.create backup.list backup.restore browserRowForId buildSearchString
buryOrSuspendCards cardStats cardsOfNote changeNotetype checkDatabase checkMedia clearUnusedTags
clozeNumbersInNote collection.status compareAnswer completeTag computeFsrsParams computeOptimalRetention
congratsInfo customStudy customStudyDefaults deckTree defaultsForAdding describeNextStates emptyFilteredDeck
emptyTrash export.collection export.package extractAvTags extractClozeForTyping fieldNamesForNotes
findAndReplace getAllConfig getCard getChangeNotetypeInfo getConfigBool getConfigJson getConfigString
getCurrentDeck getDeck getDeckConfigsForUpdate getDeckNames getEmptyCards getGraphPreferences getNote
getNotetype getNotetypeNames getNotetypeNamesAndCounts getOrCreateFilteredDeck getPreferences getQueuedCards
getSchedulingStates getSingleNotetypeOfNotes getStockNotetypeLegacy getUndoStatus graphs hanja.lookup
import.discard import.file info joinSearchNodes log.get myamgiTodayAnswer myamgiTodayBegin myamgiTodayQueue
newDeck newNote noteFieldsCheck platform.clipboardWrite platform.exit platform.openExternal platform.share
platform.tts platform.ttsStop prefs.get prefs.set rebuildFilteredDeck redo reminder.set reminder.settings
reminder.status removeCards removeDecks removeNoteTags removeNotes removeNotetype removeTags renameDeck
renameTags renderExistingCard renderUncommittedCard reparentDecks reparentTags restoreBuriedAndSuspendedCards
restoreTrash runDbCommand schedTimingToday scheduleCardsAsNew scheduleCardsAsNewDefaults searchCards searchNotes
setActiveBrowserColumns setConfigBool setConfigJson setCurrentDeck setDeck setDeckCollapsed setDueDate setFlag
setGraphPreferences setPreferences sortCards studiedToday sync.abort sync.login sync.logout sync.mediaAbort
sync.mediaRun sync.run sync.status tagTree transfer.apply transfer.cancel transfer.export transfer.list
transfer.preview trashMediaFiles unburyDeck undo update.apply update.check update.status updateCards updateDeck
updateDeckConfigs updateNotes updateNotetype`.split(/\s+/));

function rpc(method: string) {
  const name = methods.has(method) ? method : 'other';
  const spans = Object.values(active);
  const grade = name === 'myamgiTodayAnswer' || name === 'answerCard';
  const started = now();
  pending++;
  for (const s of spans) {
    s.calls++;
    s.out++;
    if ((grade && s.kind === 'G') || (name === 'sync.run' && s.kind === 'S')) mark(s.kind, 'post', started);
  }
  let done = false;
  return safe((header: () => string | null | undefined, ok: boolean) => {
    if (done) return;
    done = true;
    pending--;
    if (!spans.length) return;
    const end = now(), ms = Math.round(end - started);
    // The host emits the pair together. Missing/malformed is distinct from 0/0.
    const match = /^wait;dur=(\d{1,10}),\s*exec;dur=(\d{1,10})$/i.exec(safe(header)()?.trim() ?? '');
    for (const s of spans) {
      if (!current(s)) continue;
      s.out--;
      if (!ok) s.errors++;
      if (match) {
        const wait = Number(match[1]);
        s.timed++;
        s.wait += wait;
        s.exec += Number(match[2]);
        s.maxWait = Math.max(s.maxWait, wait);
      }
      if (s.kind === 'S' && name === 'sync.run') mark('S', 'reply', end);
      if (s.kind === 'F' || s.kind === 'G') {
        if (s.slow.length === 3 && s.slow[2].ms >= ms) continue;
        s.slow.push({ name, ms });
        s.slow.sort((a, b) => b.ms - a.ms);
        if (s.slow.length > 3) s.slow.pop();
      }
    }
  });
}

function sent(side: 'question' | 'answer', frame?: HTMLIFrameElement | null) {
  const s = side === 'answer' ? active.A : active.G ?? active.F;
  if (!s || (s.kind !== 'A' && s.at.data === undefined)) return;
  if (s.at.send !== undefined) return discard(s.kind);
  mark(s.kind, 'send');
  const ready = safe((at?: number) => {
    if (!current(s) || s.at.dom !== undefined) return;
    mark(s.kind, 'dom', at);
    painted(s);
  });
  if (frame === undefined) return ready;
  // No contentId for ordinary answers and later cards. Observe the reviewer's
  // hide/show around the DOM update without adding messages or queue actions.
  const qa = frame?.contentDocument?.getElementById('qa');
  if (!qa || typeof MutationObserver === 'undefined') return discard(s.kind, true);
  s.opacity = true;
  let cleared = false;
  const watch: MutationObserver = new MutationObserver(safe(() => {
    if (!current(s)) return watch.disconnect();
    if (qa.style.opacity === '0') cleared = true;
    if (!cleared || qa.style.opacity !== '1') return;
    stopWatching();
    ready();
  }));
  opacity = watch;
  watch.observe(qa, { attributes: true, attributeFilter: ['style'] });
}

function leave() {
  if (!active.B) begin('B');
}

function cardCancelled(failed = false) {
  discard('F', failed);
  discard('A', failed);
  discard('G', failed);
}

export const timings = {
  launch: safe((home: boolean = true) => {
    hidden = !!globalThis.document?.hidden;
    if (home && !hidden) {
      begin('L', undefined, 0);
      mark('L', 'js');
    }
    observeFrames();
    if (!active.L) return;
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (!nav) return;
    mark('L', 'redirect', nav.redirectEnd - nav.redirectStart);
    mark('L', 'first', nav.responseStart);
    mark('L', 'html', nav.responseEnd);
  }),
  visibility: safe((away: boolean) => {
    if (hidden === away) return;
    hidden = away;
    if (away) {
      for (const k of kinds) if (k !== 'S') discard(k);
    } else {
      const s = begin('R');
      if (s) painted(s);
    }
  }),
  route: safe((study: boolean, home: boolean, plan: boolean) => {
    if (inStudy && home) leave();
    inStudy = study;
    if (home) mark('B', 'route');
    else {
      afterSync = false;
      discard('B');
      discard('L');
    }
    if (!study) {
      discard('A');
      discard('G');
      if (!plan || active.F?.at.mount !== undefined) discard('F');
    }
  }),
  leave: safe(leave),
  mark: safe(mark),
  cancel: safe(discard),
  synced: safe(() => { afterSync = true; }),
  home: safe((mode: 'initial' | 'user' | 'quiet') => {
    begin('H', afterSync ? 'synced' : active.R ? 'resume' : mode);
    afterSync = false;
    mark('B', 'read');
  }),
  homeBusy: safe((busy: boolean) => { homeReads = busy; }),
  summaryBusy: safe((busy: boolean) => { summary = busy; }),
  settled: safe(() => {
    const h = active.H;
    if (!h || h.at.tree === undefined || h.at.ready !== undefined) return;
    mark('H', 'ready');
    painted(h);
  }),
  first: safe((source: 'jlpt' | 'plan' | 'deck' | 'custom' | 'more') => {
    cardCancelled();
    begin('F', source);
  }),
  mounted: safe(() => {
    inStudy = true;
    mark('F', 'mount');
  }),
  cardCancelled: safe(cardCancelled),
  card: safe((point: 'queue' | 'data' | 'frame') => {
    mark('F', point);
    if (point !== 'frame') mark('G', point);
  }),
  answer: safe((auto: boolean) => {
    cardCancelled();
    begin('A', auto ? 'auto' : 'tap');
  }),
  typed: safe(() => { if (active.A) active.A.typed = true; }),
  buttons: safe(() => {
    const s = active.A;
    if (!s) return;
    mark('A', 'buttons');
    if (s.at.paint !== undefined) finish(s);
  }),
  stamp: safe(now),
  grade: safe((tap?: number) => {
    cardCancelled();
    begin('G', undefined, tap);
    mark('G', 'accept');
  }),
  sent: safe(sent),
  rpc: safe(rpc),
  syncState: safe((running: boolean, mediaRunning: boolean) => {
    syncing = running;
    media = mediaRunning;
    if (running) overlap();
  }),
  sync: safe(() => {
    const s = begin('S')!;
    return safe((ok: boolean, withMedia: boolean = false) => {
      if (!current(s)) return;
      if (!ok) return discard('S', true);
      s.media = withMedia;
      finish(s);
    });
  }),
  copy: safe(format),
};

const stat = (values: number[]) => {
  const n = values.length;
  values.sort((a, b) => a - b);
  const median = Math.round((values[(n - 1) >> 1] + values[n >> 1]) / 2);
  return [n, median, n < 10 ? '-' : values[Math.ceil(n * 0.9) - 1], values[n - 1]].join('/');
};
const lf = (n: number, max: number) => frames ? n + '/' + max : '-';
function details(s: Sample, compact = false) {
  const parts: (string | undefined)[] = [s.source];
  if (s.kind === 'F') parts.push(`h${+s.home}`);
  const flags = (s.kind === 'S' ? '' : ` s${+s.sync}${!s.sync && s.overlap ? '+' : ''}`)
    + (s.media ? ' media' : '') + (s.typed ? ' typed' : '') + (s.opacity ? ' op' : '');
  const split = points[s.kind].map(p => (compact ? '' : p) + (s.at[p] ?? '-')).join(compact ? '/' : ' ');
  const extras = s.pre || s.out || s.errors ? ` p${s.pre}/${s.out}/${s.errors}` : '';
  const rpc = `r${s.timed}/${s.calls} ` + (s.timed ? `${s.wait}/${s.exec}/${s.maxWait}` : '-');
  return `${parts.filter(Boolean).join(' ')}${flags} ${split} ${rpc}${extras}`.trim();
}

type Environment = {
  uiVersion?: string | null; build?: number; appVersion?: string; backendVersion?: string;
  platform?: string; flavor?: string;
};
function format(info?: Environment | null, theme?: string, size?: number) {
  const ui = info?.uiVersion;
  const version = ui && /^2\.0\.\d{1,6}$/.test(ui) ? ui : '-';
  const apk = info?.build;
  const build = apk !== undefined && Number.isSafeInteger(apk) && apk >= 0 && apk <= 2_147_483_647 ? apk : '-';
  const chrome = /\b(?:HeadlessChrome|Chrome|Chromium)\/(\d{1,3})\./.exec(globalThis.navigator?.userAgent ?? '')?.[1] ?? '-';
  const dpr = Number.isFinite(globalThis.devicePixelRatio) ? devicePixelRatio.toFixed(2) : '-';
  const app = info?.appVersion?.match(/^\d{1,3}\.\d{1,3}\.\d{1,6}$/)?.[0] ?? '-';
  const engine = info?.backendVersion?.match(/^Anki (\d{1,2}\.\d{1,2}\.\d{1,3})\b/)?.[1] ?? '-';
  const platform = info?.platform === 'desktop' ? 'PC' : info?.flavor === 'pro' ? 'Pro' : '-';
  const lines = [
    `myAmgi PERF1 UI${version} APK${build} WV${chrome} DPR${dpr} start-`,
    `${platform} app${app} Anki${engine} ${theme?.match(/^(light|dark|eink)$/)?.[0] ?? '-'} ${Number.isSafeInteger(size) ? Math.round(size! / 1048576) + 'MB' : '-'}`,
    'ms n/med/p90/max lf:n/max | slow @start h:HomeBusy s:sync +:later r:timed/all wait/exec/maxWait p:pre/out/err',
  ];
  for (const k of kinds) {
    const { rows, cancelled, failed } = history.get(k)!;
    const missed = cancelled || failed ? ` c${cancelled}/e${failed}` : '';
    if (!rows.length) {
      lines.push(k + ' 0' + missed);
      continue;
    }
    const slow = rows.reduce((a, b) => a.ms > b.ms ? a : b);
    // Paint entries may only be published after the second frame.
    if (k === 'L') safe(() => {
      const paint = performance.getEntriesByName('first-contentful-paint', 'paint')[0];
      if (paint && Number.isFinite(paint.startTime)) slow.at.fcp = Math.round(paint.startTime);
    })();
    const total = rows.reduce((n, s) => n + s.frames, 0);
    const longest = Math.max(...rows.map(s => s.longest));
    const top = slow.slow.map(r => r.name + '=' + r.ms).join(' ');
    lines.push(`${k} ${stat(rows.map(s => s.ms))} lf${lf(total, longest)}${missed} | ${details(slow)}${top ? ' ' + top : ''}`);
    if (k === 'A') lines.push('buttons ' + stat(rows.map(s => s.at.buttons!)));
  }
  for (const s of history.get('F')!.rows.slice(-6)) lines.push('F+ ' + details(s, true) + ' lf' + lf(s.frames, s.longest));
  return lines.join('\n');
}

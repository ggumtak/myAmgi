import { mergeNotetype } from '../components/notetypes/notetypeMerge';
import { toPayloadItems, withKeys, type FieldItem, type TemplateItem } from '../components/notetypes/notetypeItems';
import { checkedStates, TodayStudy } from '../jlpt/TodayStudy';
import { studyPlan, type Stage } from '../jlpt/studyPlan';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import Long from 'long';

import anki, { type AnkiTypes } from '../anki/generated';
import {
  AnkiError,
  configureAnkiRpc,
  rpc,
  decodeJsonBytes,
  encodeJsonBytes,
  getAnkiRpcConfig,
  toNumber,
} from '../anki/rpc';
import * as decks from '../anki/decks';
import { configByPrefix, getConfigJson, setConfigJson } from '../anki/config';
import { collectionStamp, notetypeByName, questionReader, questionSource, rows, startedIds, wordRows } from '../anki/noteFields';
import { previewFields, previewNote } from '../components/notetypes/notetypePreview';
import { otherLevels } from '../jlpt/Milestones';
import { gloss, linkedWords, prepareEar } from '../jlpt/earData';
import { readRetention } from '../jlpt/readinessLogic';
import { seedEar, seedGrammar, seedJlpt, seedKanji, seedPlain, seedQuestions, seedVerbs } from './jlptFixture';

import { fastFixture } from './fastFixture';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HomeAnswers, answerDuration } from '../components/decks/DeckCounts';
import { readHomeStats, readHomeTree } from '../components/decks/homeReads';
import { homePlan } from '../home/useHomeData';
import { scheduledTotal, studyDayKey } from '../components/decks/deckListLogic';
import { SessionProgress } from '../components/study/sessionProgress';
import { ReviewBatch, studyPrefix } from '../components/study/reviewQueueState';
import { loadKanji } from '../jlpt/kanjiData';
import { optionalRead } from '../jlpt/optionalRead';
import { buildSet, loadQuestions } from '../jlpt/questions/catalog';
import { grade } from '../jlpt/questions/logic';
import { allAttempts, readLog, repairLog, storeAttempt } from '../jlpt/questions/storage';
import type { HostPrefs } from '../host';
import { createPrefsQueue } from '../context/prefsQueue';
import { detectMaterial, questions, grammar } from '../jlpt/scope';
import { loadSnapshot, nextReview, readReviews } from '../jlpt/data';
import { dailyKanji, dailyQuestions } from '../jlpt/dailyExtras';
import { loadDrill } from '../jlpt/drill/drillData';
import { loadHard } from '../jlpt/hard/hardData';
import { readDrillLog } from '../jlpt/drill/drillLog';
import { timing } from '../jlpt/reviewQueue';
import type { ReviewKind } from '../jlpt/plan';
import type { Level } from '../jlpt/settings';

import { findDeck, subtree } from '../jlpt/deckTarget';
import { checklist } from '../jlpt/plan';
import { DEFAULT_DAILY, DEFAULT_GOAL } from '../jlpt/settings';
import { startCustomStudy, studyChoices } from '../components/decks/customStudy';
import * as scheduler from '../anki/scheduler';
import * as today from '../anki/today';
import { withOwnUndo } from '../components/shared/ownUndo';
import * as notes from '../anki/notes';
import * as notetypes from '../anki/notetypes';
import * as search from '../anki/search';
import * as stats from '../anki/stats';
import * as tools from '../anki/tools';
import { configureHostApi, host, HostApiError, sendHost, type BackupRestoreResponse } from '../host';

async function loadToday(level: Level, tree: decks.DeckTreeNode) {
  return (await loadSnapshot(tree, undefined, { ...DEFAULT_GOAL, level })).today;
}
async function loadProgress(level: Level) {
  return (await loadSnapshot(undefined, undefined, { ...DEFAULT_GOAL, level })).progress;
}
async function loadReview(level: Level, kind: ReviewKind) {
  return (await readReviews(level, await decks.deckTree(), await timing()))[kind]!;
}

const nodeImport = (specifier: string) => import(/* @vite-ignore */ specifier);

interface ChildProcessLike {
  killed: boolean;
  stdout: {
    on(ev: 'data', fn: (chunk: Uint8Array) => void): void;
    off(ev: 'data', fn: (chunk: Uint8Array) => void): void;
  };
  stderr: {
    on(ev: 'data', fn: (chunk: Uint8Array) => void): void;
    off(ev: 'data', fn: (chunk: Uint8Array) => void): void;
  };
  once(ev: 'exit', fn: (code: number | null, signal: string | null) => void): void;
  off(ev: 'exit', fn: (code: number | null, signal: string | null) => void): void;
  kill(signal?: string): boolean;
}

async function getPaths() {
  const path = (await nodeImport('node:path')) as {
    dirname: (p: string) => string;
    join: (...parts: string[]) => string;
    resolve: (...parts: string[]) => string;
  };
  const { fileURLToPath } = (await nodeImport('node:url')) as {
    fileURLToPath: (u: string) => string;
  };
  const filename = fileURLToPath(import.meta.url);
  const dirname = path.dirname(filename);
  const repoRoot = path.resolve(dirname, '../../..');
  const desktopBin = path.join(repoRoot, 'desktop/build/install/desktop/bin/desktop');
  return { path, repoRoot, desktopBin };
}

async function getFreePort(): Promise<number> {
  const net = (await nodeImport('node:net')) as {
    createServer: () => {
      unref(): void;
      on(ev: 'error', fn: (err: unknown) => void): void;
      listen(port: number, host: string, cb: () => void): void;
      address(): { port: number } | string | null;
      close(cb: (err?: unknown) => void): void;
    };
  };
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err?: unknown) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHostReady(
  proc: ChildProcessLike,
  port: number,
  token: string,
  timeoutMs = 30_000
): Promise<void> {
  const start = Date.now();
  let exited = false;
  let logs = '';
  const decoder = new TextDecoder();

  const onStdout = (chunk: Uint8Array) => {
    logs += decoder.decode(chunk);
  };
  const onStderr = (chunk: Uint8Array) => {
    logs += decoder.decode(chunk);
  };
  const onExit = (code: number | null, signal: string | null) => {
    exited = true;
    logs += `\n[exit code=${code} signal=${signal}]`;
  };

  proc.stdout.on('data', onStdout);
  proc.stderr.on('data', onStderr);
  proc.once('exit', onExit);

  try {
    while (Date.now() - start < timeoutMs) {
      if (exited) {
        throw new Error(`Desktop host exited prematurely:\n${logs}`);
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/host/info`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Amgi-Token': token,
          },
          body: '{}',
        });
        if (res.ok) return;
      } catch {
        // Not listening yet
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`Timed out waiting for desktop host on port ${port}:\n${logs}`);
  } finally {
    proc.stdout.off('data', onStdout);
    proc.stderr.off('data', onStderr);
    proc.off('exit', onExit);
  }
}

describe('Anki protobuf round-trip encoding/decoding', () => {
  it('encodes and decodes decks messages including nested DeckTreeNode and DeckConfig', () => {
    const reqBytes = anki.decks.DeckTreeRequest.encode({ now: 1700000000 }).finish();
    const decodedReq = anki.decks.DeckTreeRequest.decode(reqBytes);
    expect(toNumber(decodedReq.now)).toBe(1700000000);

    const deckPayload: AnkiTypes.decks.Deck.$Properties = {
      id: Long.fromNumber(1700000001234),
      name: '일본어::한자',
      mtimeSecs: 1700000100,
      usn: -1,
      common: {
        studyCollapsed: false,
        browserCollapsed: true,
        lastDayStudied: 42,
        newStudied: 5,
        reviewStudied: 12,
        learningStudied: 3,
      },
      normal: {
        configId: 1,
        description: '한자 학습 덱',
        markdownDescription: false,
      },
    };
    const deckBytes = anki.decks.Deck.encode(deckPayload).finish();
    const decodedDeck = anki.decks.Deck.decode(deckBytes);
    expect(toNumber(decodedDeck.id)).toBe(1700000001234);
    expect(decodedDeck.name).toBe('일본어::한자');
    expect(decodedDeck.common?.browserCollapsed).toBe(true);
    expect(decodedDeck.normal?.description).toBe('한자 학습 덱');

    const treeBytes = anki.decks.DeckTreeNode.encode({
      deckId: 1,
      name: '',
      level: 0,
      collapsed: false,
      reviewCount: 7,
      learnCount: 2,
      newCount: 15,
      children: [
        {
          deckId: 100,
          name: '일본어',
          level: 1,
          collapsed: false,
          reviewCount: 7,
          learnCount: 2,
          newCount: 15,
        },
      ],
    }).finish();
    const decodedTree = anki.decks.DeckTreeNode.decode(treeBytes);
    expect(decodedTree.newCount).toBe(15);
    expect(decodedTree.children).toHaveLength(1);
    expect(decodedTree.children[0].name).toBe('일본어');
  });

  it('encodes and decodes scheduler messages (QueuedCards, CardAnswer, RenderCardResponse, ExtractAvTags)', () => {
    const queueBytes = anki.scheduler.GetQueuedCardsRequest.encode({
      fetchLimit: 10,
      intradayLearningOnly: true,
    }).finish();
    const decodedQueueReq = anki.scheduler.GetQueuedCardsRequest.decode(queueBytes);
    expect(decodedQueueReq.fetchLimit).toBe(10);
    expect(decodedQueueReq.intradayLearningOnly).toBe(true);

    const ansBytes = anki.scheduler.CardAnswer.encode({
      cardId: Long.fromNumber(9876543210),
      rating: scheduler.Rating.GOOD,
      answeredAtMillis: Long.fromNumber(1700000005000),
      millisecondsTaken: 2450,
      currentState: { normal: { new: { position: 3 } } },
      newState: { normal: { review: { scheduledDays: 4, elapsedDays: 0, easeFactor: 2.5 } } },
    }).finish();
    const decodedAns = anki.scheduler.CardAnswer.decode(ansBytes);
    expect(toNumber(decodedAns.cardId)).toBe(9876543210);
    expect(decodedAns.rating).toBe(anki.scheduler.CardAnswer.Rating.GOOD);
    expect(decodedAns.millisecondsTaken).toBe(2450);
    expect(decodedAns.newState?.normal?.review?.scheduledDays).toBe(4);

    const renderBytes = anki.card_rendering.RenderCardResponse.encode({
      questionNodes: [{ text: '<div>勉強</div>' }],
      answerNodes: [{ text: '<div>勉強</div><hr id=answer>공부' }],
      css: '.card { font-size: 20px; }',
      latexSvg: false,
      isEmpty: false,
    }).finish();
    const decodedRender = anki.card_rendering.RenderCardResponse.decode(renderBytes);
    expect(decodedRender.questionNodes[0].text).toContain('勉強');
    expect(decodedRender.answerNodes[0].text).toContain('공부');
    expect(decodedRender.css).toBe('.card { font-size: 20px; }');

    const avBytes = anki.card_rendering.ExtractAvTagsResponse.encode({
      text: '단어 ',
      avTags: [{ soundOrVideo: 'word.mp3' }],
    }).finish();
    const decodedAv = anki.card_rendering.ExtractAvTagsResponse.decode(avBytes);
    expect(decodedAv.text).toBe('단어 ');
    expect(decodedAv.avTags[0].soundOrVideo).toBe('word.mp3');
  });

  it('encodes and decodes notes and notetypes messages (Note, Notetype, ChangeNotetypeRequest)', () => {
    const noteBytes = anki.notes.Note.encode({
      id: Long.fromNumber(123456),
      guid: 'abc-123',
      notetypeId: Long.fromNumber(555),
      mtimeSecs: 1700000000,
      usn: 0,
      tags: ['한자', 'JLPT'],
      fields: ['漢字', '한자'],
    }).finish();
    const decodedNote = anki.notes.Note.decode(noteBytes);
    expect(toNumber(decodedNote.id)).toBe(123456);
    expect(decodedNote.tags).toEqual(['한자', 'JLPT']);
    expect(decodedNote.fields).toEqual(['漢字', '한자']);

    const ntBytes = anki.notetypes.Notetype.encode({
      id: Long.fromNumber(555),
      name: '기본',
      mtimeSecs: 1700000000,
      usn: 0,
      config: {
        kind: notetypes.NotetypeKind.KIND_NORMAL,
        css: '.card { color: black; }',
      },
      fields: [
        { name: '앞면', ord: { val: 0 }, config: { fontName: 'Noto Sans KR', fontSize: 20 } },
        { name: '뒷면', ord: { val: 1 }, config: { fontName: 'Noto Sans KR', fontSize: 20 } },
      ],
      templates: [
        {
          name: '카드 1',
          ord: { val: 0 },
          config: { qFormat: '{{앞면}}', aFormat: '{{FrontSide}}<hr id=answer>{{뒷면}}' },
        },
      ],
    }).finish();
    const decodedNt = anki.notetypes.Notetype.decode(ntBytes);
    expect(decodedNt.name).toBe('기본');
    expect(decodedNt.fields).toHaveLength(2);
    expect(decodedNt.fields[0].ord?.val).toBe(0);
    expect(decodedNt.templates[0].config?.qFormat).toBe('{{앞면}}');
  });

  it('encodes and decodes search, stats, and config messages', () => {
    const searchBytes = anki.search.SearchRequest.encode({
      search: 'deck:"일본어::한자" is:due',
      order: { builtin: { column: 'cardDue', reverse: false } },
    }).finish();
    const decodedSearch = anki.search.SearchRequest.decode(searchBytes);
    expect(decodedSearch.search).toBe('deck:"일본어::한자" is:due');
    expect(decodedSearch.order?.builtin?.column).toBe('cardDue');

    const graphsBytes = anki.stats.GraphsRequest.encode({
      search: 'deck:*',
      days: 90,
    }).finish();
    const decodedGraphs = anki.stats.GraphsRequest.decode(graphsBytes);
    expect(decodedGraphs.search).toBe('deck:*');
    expect(decodedGraphs.days).toBe(90);

    const prefsBytes = anki.config.Preferences.encode({
      scheduling: {
        newReviewMix: tools.NewReviewMix.NEW_FIRST,
        rollover: 4,
      },
      reviewing: {
        showRemainingDueCounts: true,
        hideAudioPlayButtons: false,
      },
      editing: {
        pasteStripsFormatting: true,
      },
      backups: {
        daily: 20,
        weekly: 8,
        monthly: 6,
        minimumIntervalMins: 30,
      },
    }).finish();
    const decodedPrefs = anki.config.Preferences.decode(prefsBytes);
    expect(decodedPrefs.scheduling?.rollover).toBe(4);
    expect(decodedPrefs.scheduling?.newReviewMix).toBe(tools.NewReviewMix.NEW_FIRST);
    expect(decodedPrefs.reviewing?.showRemainingDueCounts).toBe(true);
    expect(decodedPrefs.editing?.pasteStripsFormatting).toBe(true);
    expect(decodedPrefs.backups?.daily).toBe(20);
    expect(decodedPrefs.backups?.minimumIntervalMins).toBe(30);
  });

  it('provides helper utilities (toNumber, JSON bytes codec, configureAnkiRpc)', () => {
    expect(toNumber(42)).toBe(42);
    expect(toNumber(Long.fromNumber(9007199254740991))).toBe(9007199254740991);
    expect(toNumber(BigInt(12345))).toBe(12345);
    expect(toNumber(undefined, -1)).toBe(-1);

    const encoded = encodeJsonBytes({ hello: '안녕', count: 3 });
    expect(decodeJsonBytes<{ hello: string; count: number }>(encoded)).toEqual({
      hello: '안녕',
      count: 3,
    });
    expect(decodeJsonBytes(new Uint8Array())).toBeNull();

    configureAnkiRpc({ baseUrl: 'http://127.0.0.1:12345/', headers: { 'X-Amgi-Token': 'abc' } });
    expect(getAnkiRpcConfig()).toEqual({
      baseUrl: 'http://127.0.0.1:12345',
      headers: { 'X-Amgi-Token': 'abc' },
    });
    configureAnkiRpc({ baseUrl: '', headers: {} });
  });
});

let proc: ChildProcessLike | null = null;
function useDesktopHost(initialPrefs?: HostPrefs) {
  const token = 'rpctest';
  let tempDir = '';
  let desktopBin = '';

  beforeAll(async () => {
    const fs = (await nodeImport('node:fs')) as {
      existsSync(p: string): boolean;
      mkdtempSync(prefix: string): string;
      writeFileSync(path: string, data: string): void;
      rmSync(p: string, opts?: { recursive?: boolean; force?: boolean }): void;
    };
    const os = (await nodeImport('node:os')) as { tmpdir(): string };
    const { spawn } = (await nodeImport('node:child_process')) as {
      spawn(
        cmd: string,
        args: string[],
        opts: { cwd: string; env: Record<string, string | undefined>; stdio: 'pipe' }
      ): ChildProcessLike;
    };
    const { path, repoRoot, desktopBin: binPath } = await getPaths();
    desktopBin = binPath;

    if (!fs.existsSync(desktopBin)) {
      return;
    }

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myamgi-rpc-test-'));
    if (initialPrefs) fs.writeFileSync(path.join(tempDir, 'prefs.json'), JSON.stringify(initialPrefs));
    const port = await getFreePort();
    const envObj =
      (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ??
      {};

    // Spawn the JVM directly on Windows. The generated extensionless launcher is a shell script.
    const windows = (globalThis as {process?:{platform?:string}}).process?.platform === 'win32';
    const java = envObj.JAVA_HOME ? path.join(envObj.JAVA_HOME, 'bin', 'java.exe') : 'java.exe';
    const main = ['-cp', path.join(repoRoot, 'desktop/build/install/desktop/lib/*'),
      'com.ggumtak.myamgi.desktop.MainKt'];
    proc = spawn(
      windows ? java : desktopBin,
      [...(windows ? main : []), '--seed', '--no-open', '--port', String(port), '--token', token, '--dir', tempDir],
      {
        cwd: repoRoot,
        env: { ...envObj, LC_ALL: 'C.UTF-8' },
        stdio: 'pipe',
      }
    );

    await waitForHostReady(proc, port, token, 30_000);

    const baseUrl = `http://127.0.0.1:${port}`;
    const headers = { 'X-Amgi-Token': token };
    configureAnkiRpc({ baseUrl, headers });
    configureHostApi({ baseUrl, headers });
  }, 40_000);

  afterAll(async () => {
    configureAnkiRpc({ baseUrl: '', headers: {} });
    configureHostApi({ baseUrl: '', headers: {} });

    if (proc && !proc.killed) {
      proc.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            proc?.kill('SIGKILL');
          } catch {
            // Ignore kill errors
          }
          resolve();
        }, 3000);
        proc?.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }

    if (tempDir) {
      const fs = (await nodeImport('node:fs')) as {
        rmSync(p: string, opts?: { recursive?: boolean; force?: boolean }): void;
      };
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    proc = null;
  });
}

async function newLearningDeck(name: string, size: number) {
  const did = await decks.createSimpleDeck(name);
  const ntid = (await notetypes.getNotetypeNames())[0].id!;
  for (let i = 0; i < size; i++) {
    const note = await notes.newNote(ntid);
    note.fields = [name + i, 'A'];
    await notes.addNote(note, did);
  }
  await decks.getStudyDeck(did);
  return did;
}

const stage = (deckId: number, slots = 1): Stage =>
  ({ course: 'words', deckId, label: 'Z', slots, stock: { remaining: slots }, greens: 0, reds: new Map() });
async function setOrder(newMix: number) {
  const { allConfig, currentDeck } = await decks.getDeckConfigsForUpdate(1);
  const config = allConfig[0].config!;
  await decks.updateDeckConfigs({ targetDeckId: 1, removedConfigIds: [], limits: currentDeck!.limits,
    configs: [{ ...config, config: { ...config.config, newMix, newPerDay: 20, reviewsPerDay: 50 } }] });
}
let reviewsFirst = false;
const make = async (...stages: Stage[]) => new TodayStudy(
  { stages, limits: [], blocked: new Set(), started: false }, (await timing()).cutoff * 1000, 1, 'N2', reviewsFirst);
const head = async (flow: TodayStudy) => (await flow.next()).cards[0];
async function answer(flow: TodayStudy, entry: scheduler.QueuedCards['cards'][number], rate = scheduler.Rating.EASY) {
  const card = entry.card!;
  await flow.answer(card.id!, entry.states!, rate, 300);
  return flow.record(card, await search.getCard(card.id!), await scheduler.undoStatus());
}

describe('Offline data from earlier releases', () => {
  const saved: HostPrefs = {
    'room.start': '2026-12-01', 'room.day': '2026-12-02',
    'room.wallet': { coins: 3, earned: 5, work: 10, at: 0 },
    'friends.hatched': 1, 'friends.album': { 가: ['2026-12-02'] },
    'study.soundEffects': false, 'study.haptics': true,
  };
  useDesktopHost(saved);

  it('keeps opaque prefs through writes, repeated replacements and a round trip including the safety copy', async ctx => {
    if (!proc) return ctx.skip();
    const queue = createPrefsQueue(() => {}, () => {});
    queue.hydrate(await host.prefsGet());
    expect(await queue.setPrefs({ theme: 'dark' })).toBe(true);
    expect(await queue.patchPrefsFromLatest(() => ({ 'goal.targetCards': 25 }))).toBe(true);
    const read = async () => {
      const prefs = await host.prefsGet();
      for (const key of Object.keys(saved)) expect(prefs[key]).toEqual(saved[key]);
      expect(prefs['goal.targetCards']).toBe(25);
      return prefs;
    };
    const roundTrip = async (file: { path: string; name: string }) => {
      const response = await fetch(host.downloadUrl(file.path, file.name), { headers: getAnkiRpcConfig().headers });
      expect(response.ok).toBe(true);
      return host.upload(await response.blob(), file.name);
    };
    expect((await read())['room.history']).toBeUndefined();
    const backup = await host.backupCreate();
    const due = (await decks.deckTree()).children.find(child => (child.newCount ?? 0) > 0);
    await decks.getStudyDeck(toNumber(due!.deckId));
    const first = (await scheduler.getQueuedCards(1)).cards[0];
    await scheduler.answerCard(first.card!.id!, first.states!, scheduler.Rating.EASY, 250);
    // No page has committed a profile. The native guard still closes each
    // replacement and carries the previous activity forward exactly once.
    const boundary = async () => {
      const h = (await read())['room.history'] as { base: string; credit: string };
      expect(typeof h.base).toBe('string');
      // The saved wallet started at zero and the restored copy lacks our one new grade.
      expect(Number(h.credit)).toBe(Number(h.base) + 1);
      return h;
    };
    await host.backupRestore(backup.name);
    const before = await boundary();
    const incoming = await roundTrip(await host.transferExport());
    await host.backupRestore(backup.name);
    expect((await boundary()).credit).toBe(before.credit);
    const collection = await roundTrip(await host.exportCollection({ withMedia: false }));
    expect((await host.importFile({ path: collection.path, replace: true })).imported).toBe(true);
    const local = await boundary();
    expect(local.credit).toBe(before.credit);
    expect(JSON.stringify(local) === JSON.stringify(before)).toBe(false);
    expect(await queue.setPrefs({ theme: 'light' })).toBe(true);

    // Exercise the native swap directly. The document retirement and
    // reload around transferApply are covered separately in transferSession.test.
    const apply = async (source: { path: string } | { backup: string }) => {
      const { id } = await host.transferPreview(source);
      const args = { id, replace: true };
      return sendHost<typeof args, BackupRestoreResponse>('transfer.apply', args);
    };
    const { safetyBackup } = await apply({ path: incoming.path });
    expect((await read()).theme).toBe('dark');
    expect(JSON.stringify(await boundary()) === JSON.stringify(before)).toBe(true);
    await apply({ backup: safetyBackup });
    expect((await read()).theme).toBe('light');
    expect(JSON.stringify(await boundary()) === JSON.stringify(local)).toBe(true);
  }, 30_000);
});

describe('Live desktop host RPC integration', () => {
  useDesktopHost();

  it('calls host.info() and verifies host metadata + auth enforcement', async () => {
    if (!proc) return;
    const info = await host.info();
    expect(info.platform).toBe('desktop');
    expect(info.profileProtocol).toBe(2);
    expect(info.studyReminders).toBe(false);
    expect(info.backendVersion).toContain('26.09');
    expect(info.flavor).toBe('desktop');

    // Missing token is rejected with 403
    const unauth = await fetch(`${getAnkiRpcConfig().baseUrl}/api/host/info`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(unauth.status).toBe(403);
  });

  it('calls decks.deckTree() and verifies seeded Korean/Japanese/English decks with due counts', async () => {
    if (!proc) return;
    const tree = await decks.deckTree();
    const names = (tree.children ?? []).map((c) => c.name);
    expect(names).toContain('일본어');
    expect(names).toContain('영어');

    const jp = tree.children.find((c) => c.name === '일본어');
    expect(jp).toBeDefined();
    expect((jp?.newCount ?? 0) + (jp?.learnCount ?? 0) + (jp?.reviewCount ?? 0)).toBeGreaterThan(0);

    const flatNames = await decks.getDeckNames();
    expect(flatNames.some((d) => d.name === '일본어::한자')).toBe(true);
    expect(flatNames.some((d) => d.name === '일본어::어휘')).toBe(true);
  });

  it('calls scheduler.getQueuedCards(), renderExistingCard(), and extractAvTags()', async () => {
    if (!proc) return;
    const allDeckNames = await decks.getDeckNames();
    const vocabDeck = allDeckNames.find((d) => d.name === '일본어::어휘');
    expect(vocabDeck).toBeDefined();

    await decks.setCurrentDeck(toNumber(vocabDeck!.id));
    const queued = await scheduler.getQueuedCards(5);
    expect(queued.cards.length).toBeGreaterThan(0);

    const firstCard = queued.cards[0];
    const cardId = firstCard.card?.id;
    expect(cardId).toBeDefined();

    const rendered = await scheduler.renderExistingCard(cardId!);
    const qHtml = (rendered.questionNodes ?? [])
      .map((n) => n.text || n.replacement?.currentText || '')
      .join('');
    const aHtml = (rendered.answerNodes ?? [])
      .map((n) => n.text || n.replacement?.currentText || '')
      .join('');
    expect(qHtml.length).toBeGreaterThan(0);
    expect(aHtml.length).toBeGreaterThan(0);
    expect(rendered.css.length).toBeGreaterThan(0);

    const nextLabels = await scheduler.describeNextStates(firstCard.states!);
    expect(nextLabels).toHaveLength(4);

    const av = await scheduler.extractAvTags('단어 [sound:seed_tone_a.wav]', false);
    expect(av.text).toContain('단어');
    expect(av.avTags.length).toBe(1);
    expect(av.avTags[0].soundOrVideo).toBe('seed_tone_a.wav');

    // Verify notes wrapper works against live backend
    const noteId = firstCard.card?.noteId;
    expect(noteId).toBeDefined();
    const note = await notes.getNote(noteId!);
    expect(note.fields.length).toBeGreaterThanOrEqual(2);
  });

  it('restores the graded card and keeps redo available across reviewer reloads', async () => {
    if (!proc) return;
    const deck = (await decks.getDeckNames()).find((d) => d.name === '일본어::어휘')!;
    const did = toNumber(deck.id);
    const readTop = async () => {
      await decks.getStudyDeck(did);
      return (await scheduler.getQueuedCards(3)).cards[0];
    };
    const first = await readTop();
    await scheduler.answerCard(first.card!.id!, first.states!, scheduler.Rating.GOOD, 1200);
    const next = await readTop();
    expect(toNumber(next.card!.id)).not.toBe(toNumber(first.card!.id));
    await scheduler.undo();
    expect(toNumber((await readTop()).card!.id)).toBe(toNumber(first.card!.id));
    expect((await scheduler.undoStatus()).redo).toBeTruthy();
    await scheduler.redo();
    expect(toNumber((await readTop()).card!.id)).toBe(toNumber(next.card!.id));
    await scheduler.undo();
  });

  // StudyView keeps the card on screen through a background refresh (a sync finishing while
  // the Hanja lookup card covers the app) instead of following the rebuilt queue. That rests
  // on two backend facts, checked here against the real engine.
  it('keeps a shown card answerable after the backend drops its study queue', async () => {
    if (!proc) return;
    const allDeckNames = await decks.getDeckNames();
    const vocabDeck = allDeckNames.find((d) => d.name === '일본어::어휘');
    await decks.setCurrentDeck(toNumber(vocabDeck!.id));
    const queued = await scheduler.getQueuedCards(3);
    expect(queued.cards.length).toBeGreaterThanOrEqual(2);
    const shown = queued.cards[0];
    const behind = queued.cards[1];

    // 1. Fresh states can be read for the shown card without asking the queue.
    const states = await scheduler.getSchedulingStates(shown.card!.id!);
    const plain = (m: unknown) => JSON.parse(JSON.stringify(m));
    expect(plain(states.current)).toEqual(plain(shown.states!.current));
    expect(await scheduler.describeNextStates(states)).toHaveLength(4);

    // 2. Another card changes behind the reviewer, which makes the backend discard its queue
    //    (a sync does the same). The shown card is unchanged and is still accepted.
    await scheduler.buryOrSuspendCards(
      [toNumber(behind.card!.id)],
      [],
      scheduler.BuryOrSuspendMode.SUSPEND
    );
    expect(toNumber((await search.getCard(behind.card!.id!)).queue)).toBe(-1);
    const unchanged = await search.getCard(shown.card!.id!);
    expect(toNumber(unchanged.reps)).toBe(toNumber(shown.card!.reps));
    await expect(
      scheduler.answerCard(shown.card!.id!, states, scheduler.Rating.GOOD, 1200)
    ).resolves.toBeDefined();
    const answered = await search.getCard(shown.card!.id!);
    expect(toNumber(answered.reps)).toBe(toNumber(shown.card!.reps) + 1);
  });

  it('recovers the undone card via resetStudyQueue after answering on a dropped queue', async () => {
    if (!proc) return;
    const allDeckNames = await decks.getDeckNames();
    const kanjiDeck = allDeckNames.find((d) => d.name === '일본어::한자')!;
    const did = toNumber(kanjiDeck.id);
    await decks.getStudyDeck(did);
    // Switching decks pushes a Select Deck undo entry which StudyView must not undo in a loop.
    expect(decks.isSelectDeckUndoStatus(await scheduler.undoStatus())).toBe(true);

    const before = await scheduler.getQueuedCards(3);
    expect(before.cards.length).toBeGreaterThanOrEqual(2);
    const first = before.cards[0];
    const firstId = toNumber(first.card!.id);

    // Simulate a background sync clearing undo and dropping the backend's study queue.
    await scheduler.resetStudyQueue();
    expect((await scheduler.undoStatus()).undo).toBeFalsy();

    // Answer the kept card without rebuilding the queue first (as refreshShownCard does).
    const freshStates = await scheduler.getSchedulingStates(firstId);
    await scheduler.answerCard(firstId, freshStates, scheduler.Rating.EASY, 1200);
    const afterAnswer = await scheduler.getQueuedCards(3);
    expect(toNumber(afterAnswer.cards[0].card!.id)).not.toBe(firstId);

    // Undo reverts the card in SQLite, but leaves the post-answer queue in memory.
    await scheduler.undo();
    expect((await scheduler.undoStatus()).undo).toBeFalsy();
    const stale = await scheduler.getQueuedCards(3);
    expect(toNumber(stale.cards[0].card!.id)).not.toBe(firstId);

    // Dropping the stale queue when undo is empty restores the undone card and accurate counts.
    await scheduler.resetStudyQueue();
    const recovered = await scheduler.getQueuedCards(3);
    expect(toNumber(recovered.cards[0].card!.id)).toBe(firstId);
    expect(recovered.newCount).toBe(before.newCount);
  });

  it('calls search.searchCards(), notetypes.getNotetypeNames(), and stats.graphs()', async () => {
    if (!proc) return;
    const cardIds = await search.searchCards('deck:*');
    expect(cardIds.length).toBeGreaterThan(20);

    const kanjiCardIds = await search.searchCards('deck:"일본어::한자"');
    expect(kanjiCardIds.length).toBe(20);

    const ntNames = await notetypes.getNotetypeNames();
    expect(ntNames.length).toBeGreaterThanOrEqual(2);
    const firstNt = await notetypes.getNotetype(ntNames[0].id!);
    expect(firstNt.fields.length).toBeGreaterThan(0);

    const g = await stats.graphs('deck:*', 30);
    expect(g.cardCounts).toBeDefined();
    expect(g.today).toBeDefined();
    expect(g.buttons).toBeDefined();
  });

  it('serves due learning before new in a normal leaf after a jlpt-review stop', async ctx => {
    if (!proc) return ctx.skip();
    const did = await decks.createSimpleDeck('SyntheticLoop');
    const ntid = (await notetypes.getNotetypeNames())[0].id!;
    for (let i = 0; i < 4; i++) {
      const note = await notes.newNote(ntid);
      note.fields = ['Loop-' + i, 'A'];
      await notes.addNote(note, did);
    }
    const [cid] = await search.searchCards('deck:SyntheticLoop');
    const due = Math.floor(Date.now() / 1000) + 2;
    await rpc('runDbCommand', anki.generic.Json, anki.generic.Json, {
      json: encodeJsonBytes({ kind: 'query', first_row_only: false,
        sql: 'update cards set queue=1,type=1,due=?,left=1001,reps=1 where id=?', args: [due, cid] }),
    });
    await decks.getStudyDeck(did);
    const head = async () => (await scheduler.getQueuedCards(3, false)).cards[0];
    const stopped = await head();
    expect(stopped.queue).toBe(0);
    const session = new SessionProgress();
    expect(studyPrefix([stopped], session.remainingNew(1), did)).toEqual([]);
    // Continue on the same queue, without selecting the deck again.
    session.startNew(1, Date.now() + 60000, 1);
    const firstNew = await head();
    expect(studyPrefix([firstNew], session.remainingNew(1), did)).toHaveLength(1);
    await new Promise(resolve => setTimeout(resolve, due * 1000 + 100 - Date.now()));
    await scheduler.answerCard(firstNew.card!.id!, firstNew.states!, scheduler.Rating.EASY, 1000);
    const history = await scheduler.undoStatus();
    session.record(toNumber(firstNew.card?.id), true, history.lastStep, { newCardId: firstNew.card!.id!.toString() });
    const ready = await head();
    expect(session.remainingNew(1)).toBe(0);
    expect(studyPrefix([ready, firstNew], session.remainingNew(1), did, session.newCutoff)).toEqual([]);
    expect(studyPrefix([ready, firstNew], 1, did, session.newCutoff)).toEqual([ready, firstNew]);
    expect(firstNew.card?.id?.toString()).toBe(stopped.card?.id?.toString());
    expect(ready.queue).toBe(1);
    expect(toNumber(ready.card?.id)).toBe(cid);
    expect((await scheduler.undoStatus()).lastStep).toBe(history.lastStep);
    const undo = await scheduler.undo();
    session.undo(undo.counter, undo.newStatus!.lastStep!);
    expect(session.remainingNew(1)).toBe(1);
    expect((await head()).card?.id?.toString()).toBe(firstNew.card?.id?.toString());
    const redo = await scheduler.redo();
    session.redo(redo.counter, redo.newStatus!.lastStep!);
    expect(session.remainingNew(1)).toBe(0);
  }, 10000);

  for (const ahead of [1200, 0]) for (const size of [1, 2]) {
    it(`drains the last red even behind NEW with learnAhead=${ahead}, deck size=${size}`, async ctx => {
      if (!proc) return ctx.skip();
      const prefs = await tools.getPreferences();
      try {
        await tools.setPreferences({ ...prefs, scheduling: { ...prefs.scheduling, learnAheadSecs: ahead } });
        const deckId = await newLearningDeck('Flow' + ahead + size, size);
        const cutoff = (await timing()).cutoff * 1000;
        const stage: Stage = { course: 'words', deckId, label: 'A', slots: 1, greens: 0, reds: new Map() };
        const flow = new TodayStudy({ stages: [stage], limits: [], blocked: new Set(), started: false }, cutoff, 1);
        const first = (await flow.next()).cards[0];
        const id = toNumber(first.card!.id);
        const grade = async (entry: typeof first, rating: scheduler.Rating) => {
          await scheduler.answerCard(id, entry.states!, rating, 500);
          const fresh = await search.getCard(id);
          flow.record(entry.card!, fresh, await scheduler.undoStatus());
          return fresh;
        };
        const original = await grade(first, scheduler.Rating.GOOD);
        expect(original.queue).toBe(1);
        expect(original.due * 1000).toBeGreaterThan(Date.now());
        const next = (await scheduler.getQueuedCards()).cards[0];
        expect(next?.queue).toBe(size > 1 ? 0 : ahead ? 1 : undefined);
        expect((await scheduler.getQueuedCards(1, true)).cards.length).toBe(ahead ? 1 : 0);
        const logs = () => rows('select ease from revlog where cid=? order by id', [id]);
        for (let i = 0; i < 4; i++) {
          const red = (await flow.next()).cards[0];
          expect(flow.counts).toMatchObject({ fresh: 0, learning: 1, total: 1 });
          expect(toNumber(red.card!.id)).toBe(id);
          const repeat = await grade(red, scheduler.Rating.AGAIN);
          expect(repeat.queue).toBe(1);
          expect(repeat.due * 1000).toBeGreaterThan(Date.now());
        }
        const red = (await flow.next()).cards[0];
        const graduated = await grade(red, scheduler.Rating.EASY);
        expect(graduated.queue).toBe(2);
        expect(graduated.due).toBeGreaterThan((await timing()).today);
        expect(await logs()).toEqual([[3],[1],[1],[1],[1],[4]]);
        expect((await flow.next()).cards).toHaveLength(0);
        await flow.undo(await scheduler.undoStatus());
        expect(await logs()).toEqual([[3],[1],[1],[1],[1]]);
        expect((await search.getCard(id)).queue).toBe(1);
        expect(toNumber((await flow.next()).cards[0].card!.id)).toBe(id);
        await flow.redo();
        expect((await flow.next()).cards).toHaveLength(0);
        expect((await scheduler.getQueuedCards()).cards[0]?.card?.id).toEqual(size === 2 ? next.card!.id : undefined);
      } finally {
        await tools.setPreferences(prefs);
      }
    });
  }

  it('keeps phase one open after a lapse, undoes switches and refunds introductions, then rolls over', async ctx => {
    if (!proc) return ctx.skip();
    const a = await newLearningDeck('FlowA', 2);
    const b = await newLearningDeck('FlowB', 1);
    const [green] = await search.searchCards('deck:FlowA');
    await search.updateCards([{ ...await search.getCard(green), queue: 2, ctype: 2, due: 0, interval: 1, reps: 1 }]);
    const stage: Stage = { course: 'review', deckId: a, label: 'A', slots: 0, greens: 1, reds: new Map() };
    const stages: Stage[] = [stage, { ...stage, deckId: b, course: 'kanji', slots: 1, greens: 0 },
      { ...stage, course: 'words', slots: 1, greens: 0 }];
    const flow = new TodayStudy({ stages, limits: [], blocked: new Set(), started: false }, (await timing()).cutoff * 1000, 1);
    const head = async () => (await flow.next()).cards[0];
    const rate = async (entry: Awaited<ReturnType<typeof head>>, rating = scheduler.Rating.EASY) => {
      const cid = entry.card!.id!;
      await scheduler.answerCard(cid, entry.states!, rating, 500);
      flow.record(entry.card!, await search.getCard(cid), await scheduler.undoStatus());
    };
    const first = await head();
    expect(first.card!.queue).toBe(2);
    await rate(first, scheduler.Rating.AGAIN);
    const red = await head();
    expect(red.card!.queue).toBe(1);
    expect(flow.counts).toMatchObject({ reviews: 0, learning: 1 });
    await rate(red);
    const kanji = await head();
    expect(kanji.card!.queue).toBe(0);
    expect(flow.notice).toBe(true);
    expect(flow.counts.reviews).toBe(0);
    await flow.undo(await scheduler.undoStatus());
    const restored = await head();
    expect(restored.card!.id).toEqual(red.card!.id);
    expect(restored.card!.queue).toBe(1);
    await rate(restored);
    const fresh = await head();
    await rate(fresh);
    expect(toNumber((await head()).card!.deckId)).toBe(a);
    expect(flow.counts.fresh).toBe(1);
    await flow.undo(await scheduler.undoStatus());
    expect(flow.counts.fresh).toBe(2);
    const again = await head();
    expect(again.card!.id).toEqual(fresh.card!.id);
    flow.cutoff = Date.now() - 1;
    await rate(again);
    expect((await search.getCard(again.card!.id!)).queue).toBe(2);
    expect(await head()).toBeUndefined();
    expect(flow.rollover).toBe(true);
  });

  it('ends jlpt-review at the last green even when a red comes due during it', async ctx => {
    if (!proc) return ctx.skip();
    const did = await newLearningDeck('LastGreen', 2);
    const [green, red] = await Promise.all((await search.searchCards('deck:LastGreen')).map(id => search.getCard(id)));
    const due = Math.floor(Date.now() / 1000) + 2;
    await search.updateCards([
      { ...green, queue: 2, ctype: 2, due: 0, interval: 1, reps: 1 },
      { ...red, queue: 1, ctype: 1, due, remainingSteps: 1001, reps: 1 },
    ]);
    const batch = new ReviewBatch();
    const load = async () => {
      const q = await scheduler.getQueuedCards(3);
      return { q, cards: studyPrefix(q.cards, 0, did, null, batch.learningThrough(q.reviewCount)) };
    };
    const before = await load();
    expect(before.q.reviewCount).toBe(1);
    expect(before.cards[0].card?.id).toEqual(green.id);
    await new Promise(resolve => setTimeout(resolve, due * 1000 + 100 - Date.now()));
    await scheduler.answerCard(green.id, before.cards[0].states!, scheduler.Rating.EASY, 1000);
    const after = await load();
    expect(after.q.reviewCount).toBe(0);
    expect(after.q.cards[0].card?.id).toEqual(red.id);
    expect(after.cards).toEqual([]);
    await scheduler.undo();
    expect((await load()).cards[0].card?.id).toEqual(green.id);
    await scheduler.redo();
    expect((await load()).cards).toEqual([]);
  }, 10000);

  for (const capped of [true, false]) it(`ends with a future red ${capped ? 'at the cap' : 'after the last NEW'} despite learn-ahead`, async ctx => {
    if (!proc) return ctx.skip();
    const prefs = await tools.getPreferences();
    try {
      await tools.setPreferences({ ...prefs, scheduling: { ...prefs.scheduling, learnAheadSecs: 1200 } });
      const did = capped ? await newLearningDeck('AheadCapped', 2) : await newLearningDeck('AheadEmpty', 1);
      const cutoff = (await timing()).cutoff * 1000;
      const session = new SessionProgress();
      const cap = capped ? 1 : 2;
      session.startNew(cap, cutoff, 1);
      const [first, next] = (await scheduler.getQueuedCards(3)).cards;
      const cid = toNumber(first.card?.id);
      const rating = capped ? scheduler.Rating.AGAIN : scheduler.Rating.GOOD;
      const check = async (answered: boolean) => {
        const status = await scheduler.undoStatus();
        const remaining = session.remainingNew(1);
        expect(remaining).toBe(cap - Number(answered));
        expect(session.capReached).toBe(answered && capped);
        const q = await scheduler.getQueuedCards(3);
        const cards = studyPrefix(q.cards, Math.min(remaining, q.newCount), did, cutoff);
        if (answered) {
          expect(cards).toEqual([]);
          const [red] = (await scheduler.getQueuedCards(3, true)).cards;
          expect(toNumber(red.card?.id)).toBe(cid);
          expect(red.card!.due! * 1000).toBeGreaterThan(Date.now());
          expect(studyPrefix([red], 1, did, cutoff)).toEqual([]);
          expect(q.cards[0].card?.id).toEqual(capped ? next.card?.id : red.card?.id);
        } else {
          expect(toNumber(cards[0].card?.id)).toBe(cid);
          expect(cards[0].queue).toBe(0);
        }
        expect(await rows('select ease,type from revlog where cid=?', [cid])).toEqual(answered ? [[rating + 1, 0]] : []);
        expect(await scheduler.undoStatus()).toEqual(status);
      };
      await check(false);
      await scheduler.answerCard(cid, first.states!, rating, 1000);
      session.record(cid, rating !== scheduler.Rating.AGAIN, (await scheduler.undoStatus()).lastStep, { newCardId: String(cid) });
      await check(true);
      const undo = await scheduler.undo();
      expect(session.undo(undo.counter, undo.newStatus!.lastStep!)).toBe(cid);
      await check(false);
      const redo = await scheduler.redo();
      session.redo(redo.counter, redo.newStatus!.lastStep!);
      await check(true);
    } finally {
      await tools.setPreferences(prefs);
    }
  }, 15000);

  for (const ahead of [1200, 0]) it(`keeps a 600s step scheduled behind a capped NEW head and ends after repeated Again (learnAheadSecs=${ahead})`, async ctx => {
    if (!proc) return ctx.skip();
    const full = !!(globalThis as { process?: { env: Record<string, string> } }).process?.env.MYAMGI_FULL_STEP;
    const prefs = await tools.getPreferences();
    try {
      await tools.setPreferences({ ...prefs, scheduling: { ...prefs.scheduling, learnAheadSecs: ahead } });
      const did = await newLearningDeck('Drain' + ahead, 3);
      const head = async () => (await scheduler.getQueuedCards(3, false)).cards[0];
      const learning = async () => (await scheduler.getQueuedCards(3, true)).cards;
      const last = await head();
      const cid = toNumber(last.card?.id);
      const step = last.states!.good!.normal!.learning!;
      expect(step.scheduledSecs).toBe(600);
      // MYAMGI_FULL_STEP=1 runs the full idle interval. Keep the usual suite fast.
      if (!full) step.scheduledSecs = 2;
      await scheduler.answerCard(cid, last.states!, scheduler.Rating.GOOD, 1000);
      const due = (await search.getCard(cid)).due;
      expect(due * 1000).toBeGreaterThan(Date.now());
      const history = await scheduler.undoStatus();
      const next = await head();
      expect(next.queue).toBe(0);
      const offered = await learning();
      expect(studyPrefix(offered, 0, did)).toEqual([]); // review-only
      const cutoff = (await timing()).cutoff * 1000;
      expect(studyPrefix(offered, 0, did, cutoff)).toEqual([]);
      if (ahead === 0) expect(offered).toEqual([]);
      await new Promise(resolve => setTimeout(resolve, due * 1000 + 250 - Date.now()));
      const batch = new ReviewBatch();
      const ready = studyPrefix(await learning(), 0, did, null, batch.learningThrough(0));
      if (ahead === 0) {
        // With no look-ahead the cached queue can stay empty even past due.
        expect(ready).toEqual([]);
        expect((await search.getCard(cid)).queue).toBe(1);
        expect((await head()).card?.id).toEqual(next.card?.id);
        expect(await scheduler.undoStatus()).toEqual(history);
        return;
      }
      expect(ready.map(q => toNumber(q.card?.id))).toEqual([cid]);
      expect(await scheduler.undoStatus()).toEqual(history);
      ready[0].states!.again!.normal!.learning!.scheduledSecs = 2;
      await scheduler.answerCard(cid, ready[0].states!, scheduler.Rating.AGAIN, 1000);
      const logs = () => rows('select cid,ease from revlog where cid=? order by id', [cid]);
      const expected = [[cid, 3], [cid, 1]];
      expect(await logs()).toEqual(expected);
      expect((await head()).card?.id).toEqual(next.card?.id);
      expect(studyPrefix(await learning(), 0, did, null, batch.learningThrough(0))).toEqual([]);
      await scheduler.undo();
      expect((await learning())[0].card?.id).toEqual(ready[0].card?.id);
      expect((await scheduler.undoStatus()).redo).toBeTruthy();
      await scheduler.undo();
      expect(await logs()).toEqual([]);
      expect((await head()).card?.id).toEqual(last.card?.id);
      await scheduler.redo();
      await learning();
      expect((await scheduler.undoStatus()).redo).toBeTruthy();
      await scheduler.redo();
      expect(await logs()).toEqual(expected);
      expect((await head()).card?.id).toEqual(next.card?.id);
      const againDue = (await search.getCard(cid)).due;
      await new Promise(resolve => setTimeout(resolve, againDue * 1000 + 250 - Date.now()));
      const dueAgain = await learning();
      expect(studyPrefix(dueAgain, 0, did, null, batch.learningThrough(0))).toEqual([]);
      const resumed = new ReviewBatch();
      const [again] = studyPrefix(dueAgain, 0, did, null, resumed.learningThrough(0));
      expect(toNumber(again.card?.id)).toBe(cid);
      await scheduler.answerCard(cid, again.states!, scheduler.Rating.AGAIN, 1000);
      expect(await logs()).toEqual([...expected, [cid, 1]]);
      const retry = await learning();
      expect(retry[0].card!.due! * 1000).toBeGreaterThan(Date.now());
      expect(studyPrefix(retry, 0, did, null, resumed.learningThrough(0))).toEqual([]);
      expect(studyPrefix(retry, 1, did, cutoff)).toEqual([]);
      expect(studyPrefix(retry, 0, did, cutoff)).toEqual([]);
      expect((await head()).card?.id).toEqual(next.card?.id);
    } finally {
      await tools.setPreferences(prefs);
    }
  }, 800000);

  for (const review of [true, false]) it(`keeps a child step served through a parent, review=${review}`, async ctx => {
    if (!proc) return ctx.skip();
    const name = 'MixedSource' + review;
    const a = await newLearningDeck(name, 1);
    const b = await newLearningDeck(name + '::Child', 1);
    const prefs = await tools.getPreferences();
    try {
      await tools.setPreferences({ ...prefs, scheduling: { ...prefs.scheduling, learnAheadSecs: 0 } });
      const ids = await search.searchCards('deck:' + name);
      const cards = await Promise.all(ids.map(id => search.getCard(id)));
      await search.updateCards(cards.filter(c => review || toNumber(c.deckId) === a)
        .map(c => ({ ...c, ctype: 2, queue: 2, due: 0, interval: 1, reps: 1 })));
      const flow = await make(review ? { ...stage(a, 0), course: 'review', greens: 1 } : stage(a, 2));
      const child = cards.find(c => toNumber(c.deckId) === b)!;
      for (let i = 0; i < 2; i++) {
        const next = await head(flow);
        await answer(flow, next, toNumber(next.card!.deckId) !== b ? scheduler.Rating.EASY :
          review ? scheduler.Rating.AGAIN : scheduler.Rating.GOOD);
      }
      expect((await search.getCard(child.id)).queue).toBe(1);
      const red = await head(flow);
      expect(red.card!.id).toEqual(child.id);
      expect(flow.counts.total).toBeGreaterThan(0);
      await flow.refresh(2);
      const resumed = await head(flow);
      expect(resumed.card!.id).toEqual(child.id);
      await answer(flow, resumed);
      expect(await head(flow)).toBeUndefined();
    } finally { await tools.setPreferences(prefs); }
  });

  it('retains a local step missing from core rows after sync', async ctx => {
    if (!proc) return ctx.skip();
    const prefs = await tools.getPreferences();
    try {
      await tools.setPreferences({ ...prefs, scheduling: { ...prefs.scheduling, learnAheadSecs: 0 } });
      const flow = await make(stage(await newLearningDeck('MixedTemplate', 1)));
      const entry = await head(flow);
      await answer(flow, entry, scheduler.Rating.GOOD);
      await flow.refresh(2);
      expect(flow.counts.learning).toBe(1);
      expect((await head(flow)).card!.id).toEqual(entry.card!.id);
    } finally { await tools.setPreferences(prefs); }
  });

  it('prunes a deleted red on repeated reads', async ctx => {
    if (!proc) return ctx.skip();
    const flow = await make(stage(await newLearningDeck('GoneCard', 1)));
    await answer(flow, await head(flow), scheduler.Rating.GOOD);
    const red = await head(flow);
    await notes.removeNotes([red.card!.noteId!], []);
    expect(await head(flow)).toBeUndefined();
    expect(await head(flow)).toBeUndefined();
    expect(flow.counts.total).toBe(0);
  });

  it('skips a deleted middle deck during sync', async ctx => {
    if (!proc) return ctx.skip();
    const b = await newLearningDeck('GoneDeck', 1);
    const c = await newLearningDeck('LiveDeck', 1);
    const a = await newLearningDeck('FirstDeck', 1);
    const flow = await make(stage(a), stage(b), stage(c));
    const first = await head(flow);
    await decks.removeDecks([b]);
    await answer(flow, first);
    await flow.refresh(2);
    expect(toNumber((await head(flow)).card!.deckId)).toBe(c);
  });

  it('does not undo a bury hidden behind a selection', async ctx => {
    if (!proc) return ctx.skip();
    const b = await newLearningDeck('BuryNext', 1);
    const a = await newLearningDeck('BuryFirst', 2);
    const flow = await make(stage(a, 2), stage(b));
    await answer(flow, await head(flow));
    const id = (await head(flow)).card!.id!;
    await scheduler.buryOrSuspendCards([id], [], scheduler.BuryOrSuspendMode.BURY_USER);
    await head(flow);
    const history = await scheduler.undoStatus();
    expect(flow.canUndo(history)).toBe(false);
    expect(await flow.undo(history)).toBeUndefined();
    expect((await search.getCard(id)).queue).toBeLessThan(0);
  });

  for (const move of [false, true]) it(`abandons a conflicting grade between reads, move=${move}`, async ctx => {
    if (!proc) return ctx.skip();
    const dest = await newLearningDeck('Other' + move, 1);
    const flow = await make(stage(await newLearningDeck('Conflict' + move, 1)));
    await answer(flow, await head(flow), scheduler.Rating.GOOD);
    const red = (await head(flow)).card!;
    const id = red.id!;
    const original = scheduler.getSchedulingStates;
    const spy = vi.spyOn(scheduler, 'getSchedulingStates').mockImplementationOnce(async cid => {
      if (move) await search.updateCards([{ ...await search.getCard(id), deckId: dest }]);
      else await scheduler.buryOrSuspendCards([id], [], scheduler.BuryOrSuspendMode.SUSPEND);
      return original(cid);
    });
    try {
      const states = await checkedStates(red, () => 2);
      expect(spy).toHaveBeenCalledOnce();
      expect(states).toBeUndefined();
      expect((await search.getCard(id)).queue).toBe(move ? 1 : -1);
      expect(await rows('select ease from revlog where cid=? order by id', [toNumber(id)])).toEqual([[3]]);
    } finally { spy.mockRestore(); }
  });

  it('undoes and redoes two grades across three decks', async ctx => {
    if (!proc) return ctx.skip();
    const a = await newLearningDeck('ReplayA', 1);
    const b = await newLearningDeck('ReplayB', 1);
    const c = await newLearningDeck('ReplayC', 1);
    const flow = await make(stage(a), stage(b), stage(c));
    await answer(flow, await head(flow));
    await answer(flow, await head(flow));
    await head(flow);
    for (const deck of [b, a]) {
      expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
      expect(toNumber((await head(flow)).card!.deckId)).toBe(deck);
    }
    for (const deck of [b, c]) {
      expect(flow.canRedo(await scheduler.undoStatus())).toBe(true);
      expect(await flow.redo()).toBeTruthy();
      expect(toNumber((await head(flow)).card!.deckId)).toBe(deck);
    }
    expect(flow.counts.fresh).toBe(1);
  });

  it('blocks a reset NEW on a Phase 1 restoration', async ctx => {
    if (!proc) return ctx.skip();
    const a = await newLearningDeck('ReviewRestore', 1);
    const [id] = await search.searchCards('deck:ReviewRestore');
    const orig = await search.getCard(id);
    await search.updateCards([{ ...orig, ctype: 2, queue: 2, due: 0, interval: 1, reps: 1 }]);
    const flow = await make({ ...stage(a, 0), course: 'review', greens: 1 });
    await answer(flow, await head(flow));
    await head(flow);
    expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
    await search.updateCards([orig]);
    expect(await head(flow)).toBeUndefined();
  });

  it('stops when the cutoff crosses during selection', async ctx => {
    if (!proc) return ctx.skip();
    const flow = await make(stage(await newLearningDeck('Late', 1)));
    const saved = Date.now();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(saved);
    flow.cutoff = saved + 1000;
    try {
      const result = flow.next();
      spy.mockReturnValue(saved + 2000);
      expect((await result).cards).toHaveLength(0);
      expect(flow.rollover).toBe(true);
    } finally { spy.mockRestore(); }
  });

  it('discards foreign prefetch across sync', async ctx => {
    if (!proc) return ctx.skip();
    const b = await newLearningDeck('StaleQueue', 1);
    const a = await newLearningDeck('CurrentA', 2);
    const flow = await make(stage(a, 2));
    await answer(flow, await head(flow));
    await decks.getStudyDeck(b);
    const prefetched = await scheduler.getQueuedCards();
    await decks.getStudyDeck(a);
    await flow.refresh(2);
    expect(toNumber((await flow.next(prefetched)).cards[0].card!.deckId)).toBe(a);
    expect(toNumber((await flow.next(prefetched)).cards[0].card!.deckId)).toBe(a);
  });

  it('counts an exposed green after the last planned NEW', async ctx => {
    if (!proc) return ctx.skip();
    const a = await newLearningDeck('MixedPlanned', 3);
    const [id] = await search.searchCards('deck:MixedPlanned');
    await search.updateCards([{ ...await search.getCard(id), ctype: 2, queue: 2, due: 0, interval: 1, reps: 1 }]);
    const flow = await make(stage(a));
    flow.work.blocked.add(a);
    const first = await head(flow);
    expect(first.card!.queue).toBe(0);
    await answer(flow, first);
    const second = await head(flow);
    expect(second.card!.queue).toBe(2);
    expect(flow.counts).toMatchObject({ reviews: 1, total: 1 });
    expect(flow.goal).toBe(2);
    await answer(flow, second);
    expect(await head(flow)).toBeUndefined();
  });

  it('unlocks the remaining new cards when a real daily limit is reached', async () => {
    if (!proc) return;
    const id = await decks.createSimpleDeck('한도 실험');
    const ntid = (await notetypes.getNotetypeNames())[0].id!;
    for (let i = 0; i < 22; i++) {
      const note = await notes.newNote(ntid);
      note.fields = ['한도 실험 ' + i, '답'];
      await notes.addNote(note, id);
    }
    await decks.getStudyDeck(id);
    const before = (await studyChoices(id)).choices!;
    expect(before.initial).toBe('newLimitDelta');
    expect(before.extra.newLimitDelta).toBe(22 - before.deck.newCount);
    expect(await startCustomStudy(id, 'newLimitDelta', 1)).toBe(id);
    expect((await studyChoices(id)).choices!.deck.newCount).toBe(before.deck.newCount + 1);
  });

  it('replays a completed deck without changing its due date or interval', async () => {
    if (!proc) return;
    const id = await decks.createSimpleDeck('맞춤 학습 실험');
    const ntid = (await notetypes.getNotetypeNames())[0].id!;
    const note = await notes.newNote(ntid);
    note.fields = ['첫 카드', '답'];
    await notes.addNote(note, id);
    await decks.getStudyDeck(id);
    const first = (await scheduler.getQueuedCards(1)).cards[0];
    await scheduler.answerCard(first.card!.id!, first.states!, scheduler.Rating.EASY, 1234);
    expect((await scheduler.getQueuedCards(1)).cards).toHaveLength(0);
    expect(decks.nextLearnSeconds(await decks.congratsInfo())).toBe(0);
    expect((await studyChoices(id)).choices!.initial).toBe('practice');
    await expect(startCustomStudy(id, 'newLimitDelta', 10)).rejects.toThrow('추가할 카드가 없어요');
    const before = await search.getCard(first.card!.id!);
    const filtered = await startCustomStudy(id, 'practice', 1);
    expect(filtered).not.toBe(id);
    const pending = await studyChoices(id);
    expect(pending.choices).toBeNull();
    expect(pending.resume?.deckId).toBe(filtered);
    const repeat = (await scheduler.getQueuedCards(1)).cards[0];
    expect(toNumber(repeat.card?.originalDeckId)).toBe(id);
    await scheduler.answerCard(repeat.card!.id!, repeat.states!, scheduler.Rating.EASY, 4321);
    const after = await search.getCard(first.card!.id!);
    expect(after.due).toBe(before.due);
    expect(after.interval).toBe(before.interval);
    expect(toNumber(after.deckId)).toBe(id);
  });

  it('round trips a JLPT goal in a fresh collection', async (ctx) => {
    if (!proc) return ctx.skip();
    const key = 'myamgi.jlpt.v1';
    expect(await getConfigJson(key)).toBeNull();
    const goal = { level: 'N2', examDate: '2028-07-02' };
    await setConfigJson(key, goal);
    expect(await getConfigJson(key)).toEqual(goal);
  });

  async function verifyReviewQueue(ids: Awaited<ReturnType<typeof seedJlpt>>) {
    // addNotetype only generates local IDs. Seed a shared-deck ID inside the
    // disposable database so the int64 itself never travels through JSON.
    for (const [table, column] of [['fields', 'ntid'], ['templates', 'ntid'], ['notes', 'mid'], ['notetypes', 'id']]) {
      const sql = `update ${table} set ${column} = (1<<53)+1 where ${column} = (select id from notetypes where name = ?)`;
      await rpc('runDbCommand', anki.generic.Json, anki.generic.Json, {
        json: encodeJsonBytes({ kind: 'query', sql, args: ['JLPT MAX덱 어휘'], first_row_only: false }),
      });
    }
    const wordType = await notetypes.getNotetype(Long.fromString('9007199254740993'));
    const sample = await previewNote('9007199254740993', new AbortController().signal);
    expect(sample?.notetypeId.toString()).toBe('9007199254740993');
    const source = await notes.getNote(sample!.id);
    expect(sample?.fields).toEqual(source.fields);
    expect(sample?.tags).toEqual(source.tags);
    // The renderer still resolves field names against the persisted type before a save.
    const stored = wordType.fields;
    const draft = [stored[1], stored[0], ...stored.slice(2)];
    const values = stored.map((_, i) => 'synthetic-field-' + i);
    const preview = await scheduler.renderUncommittedCard({
      ...sample!, fields: previewFields(values, stored, draft),
    }, 0, { name: 'T', config: { qFormat: '{{' + stored[0].name + '}}', aFormat: '{{FrontSide}}' } }, true);
    expect(preview.questionNodes.map(n => n.text).join('')).toContain('synthetic-field-0');
    expect(wordType.name).toBe('JLPT MAX덱 어휘');
    const [base, extra, audio, reverse, other, later, grammar, tomorrow, interday] = await Promise.all([
      'Word:W1 card:어휘', 'Word:W2 card:어휘', 'Word:W1 card:음성', 'Word:W1 "card:어휘(한국어→일본어)"',
      'Item:P1', 'Word:W3 card:어휘', 'Item:G1', 'Word:W3 card:음성', 'Word:W3 card:4',
    ].map(async query => search.getCard((await search.searchCards(query))[0])));
    const now = Math.floor(Date.now() / 1000);
    const rollover = (await tools.getPreferences()).scheduling?.rollover ?? 4;
    const boundary = new Date(now * 1000);
    boundary.setHours(rollover, 0, 0, 0);
    if (boundary.getTime() <= now * 1000) boundary.setDate(boundary.getDate() + 1);
    const cutoff = boundary.getTime() / 1000;
    const waiting = Number(now + 1800 < cutoff);
    await search.updateCards([
      ...[base, audio, other, grammar].map(card => ({ ...card, ctype: 2, queue: 2, due: 0, interval: 10 })),
      { ...extra, ctype: 1, queue: 1, due: now - 1, remainingSteps: 1 },
      { ...reverse, ctype: 3, queue: 1, due: now - 1, remainingSteps: 1 },
      { ...later, ctype: 1, queue: waiting ? 1 : 3, due: waiting ? now + 1800 : 1, remainingSteps: 1 },
      // prop:due=0 also matches an intraday timestamp just past rollover.
      { ...tomorrow, ctype: 1, queue: 1, due: cutoff + 10, remainingSteps: 1 },
      { ...interday, ctype: 3, queue: 3, due: 1, remainingSteps: 1 },
    ]);
    const words = () => loadReview('N3', 'words');
    expect(await words()).toMatchObject({
      due: 2, later: waiting, target: { deckId: ids.extra, mixed: false },
      steps: [{ due: 1 }, { due: 1 }, ...(waiting ? [{ due: 0, later: 1 }] : [])],
    });
    expect(await loadReview('N3', 'grammar')).toMatchObject({ due: 1, target: { deckId: ids.grammar } });
    expect(await loadReview('N3', 'reverse')).toMatchObject({ due: 1, target: { deckId: ids.reverse } });
    expect(await loadReview('N3', 'other')).toMatchObject({ due: 1, target: { deckId: ids.practice } });

    // A due red is a review again. If Anki still won't offer it, defer just this read.
    const next = (defer = false) => nextReview(ids.extra, new AbortController().signal, defer);
    expect((await next()).target?.deckId).toBe(ids.extra);
    expect((await next(true)).target?.deckId).toBe(ids.base);
    expect((await next()).target?.deckId).toBe(ids.extra);

    // A sibling stays out of the normal study queue. Moving it under N5 changes both queues.
    async function queued(deckId: number) {
      await decks.getStudyDeck(deckId);
      return (await scheduler.getQueuedCards(20)).cards.map(({ card }) => toNumber(card!.id)).sort();
    }
    expect(await queued(ids.base)).toEqual([base, extra].map(c => toNumber(c.id)).sort());
    await search.setDeck([audio.id], ids.extra);
    expect(await words()).toMatchObject({ target: { mixed: true } });
    expect(await loadReview('N3', 'audio')).toMatchObject({ due: 1, target: { deckId: ids.extra, mixed: true } });
    expect((await words()).target?.due).toBe((await queued(ids.extra)).length);
    expect(await queued(ids.extra)).toEqual([extra, audio].map(c => toNumber(c.id)).sort());
    expect(await queued(ids.base)).toEqual([base, extra, audio].map(c => toNumber(c.id)).sort());
    expect(await queued(ids.renamed)).toEqual([]);

    const extraDeck = await decks.getDeck(ids.extra);
    await decks.updateDeck({ ...extraDeck, normal: { ...extraDeck.normal, reviewLimit: 0 } });
    expect(await queued(ids.extra)).toEqual([toNumber(extra.id)]);
    const capped = await loadReview('N3','audio');
    expect(capped.steps?.find(s=>s.deckId===ids.extra)).toMatchObject({due:0,tomorrow:1});
    await decks.updateDeck(extraDeck);
    await scheduler.buryOrSuspendCards([toNumber(base.id)], [], scheduler.BuryOrSuspendMode.BURY_USER);
    expect(await queued(ids.base)).not.toContain(toNumber(base.id));
    const undo = await scheduler.undoStatus();
    const paused = await words();
    expect((await scheduler.undoStatus()).undo).toEqual(undo.undo);
    expect(paused.steps?.find(s=>s.deckId===ids.base)).toMatchObject({due:0,tomorrow:1});
    expect(paused.target?.deckId).toBe(ids.extra);
    await scheduler.undo();
  }

  it('scopes JLPT new items and detects mixed review queues by template, level and deck', async ctx => {
    if (!proc) return ctx.skip();
    expect(await detectMaterial()).toBe(false);
    const ids = await seedJlpt();
    expect(await detectMaterial()).toBe(true);
    const read = async () => loadToday('N3', await decks.deckTree());
    const first = await read();
    expect(first.words.target).toMatchObject({ deckId: ids.base, label: 'N5 기본' });
    expect(first.words.target?.uncapped).toBe(2);
    expect(first.words.target?.leaf).toBe(false);
    const boundary = () => nextReview(ids.base, new AbortController().signal, false, DEFAULT_DAILY);
    expect((await boundary()).work).toBeUndefined();
    expect(first.grammar.target?.deckId).toBe(ids.grammar);
    expect((await loadProgress('N2')).rows.map(r => r.remaining)).toEqual([1, 1, 1, 0, 1, 1, 1, 0, 0]);

    const base = await decks.getDeck(ids.base);
    await decks.updateDeck({ ...base, normal: { ...base.normal, newLimit: 1 } });
    const capped = checklist({ ...await read(), reviews: {} }, '2027-01-01', DEFAULT_GOAL, DEFAULT_DAILY, 0,
      await loadProgress('N3'));
    expect(studyPlan(capped).stages[0]).toMatchObject({ deckId: ids.base, slots: 1 });
    expect((await decks.getDeck(ids.base)).normal?.newLimit).toBe(1);
    await decks.updateDeck(base);

    async function introduce(deckId: number, rating: scheduler.Rating = scheduler.Rating.EASY) {
      await decks.getStudyDeck(deckId);
      const card = (await scheduler.getQueuedCards(1)).cards[0];
      await scheduler.answerCard(card.card!.id!, card.states!, rating, 1000);
    }
    await introduce(ids.audio);
    expect((await read()).words.introduced).toBe(0);
    await introduce(ids.base, scheduler.Rating.AGAIN);
    expect((await read()).words.introduced).toBe(1);
    expect(await boundary()).toMatchObject({ later: 1, work: { course: 'words', deckId: ids.extra, cap: 1 } });
    await scheduler.undo();
    expect((await read()).words.introduced).toBe(0);
    await introduce(ids.base);
    const last = await scheduler.undoStatus();
    expect((await boundary()).work).toMatchObject({ course: 'words', deckId: ids.extra, cap: 1 });
    expect((await scheduler.undoStatus()).lastStep).toBe(last.lastStep);
    await introduce(ids.grammar, scheduler.Rating.GOOD);
    expect((await read()).grammar.introduced).toBe(1);
    expect((await loadReview('N3', 'grammar')).later).toBe(1);
    await scheduler.undo();
    await introduce(ids.grammar);
    const next = await read();
    expect(next.words).toMatchObject({ introduced: 1, target: { deckId: ids.extra, label: 'N5 추가' } });
    expect(next.grammar).toMatchObject({ introduced: 1, target: { deckId: ids.grammar4 } });
    const progress = await loadProgress('N3');
    expect(progress.days).toBe(1);
    expect(progress.rows.map(r => r.started)).toEqual([1, 0, 0, 0, 1, 0, 0]);
    expect(progress.rows.map(r => r.introduced)).toEqual([1, 0, 0, 0, 1, 0, 0]);
    await introduce(ids.extra);
    expect((await read()).words.target?.deckId).toBe(ids.renamed);

    const due = await search.searchCards('"note:JLPT MAX덱 어휘문제" or "deck:Test::어휘::N2"');
    const cards = await Promise.all(due.map(cid => search.getCard(cid)));
    await search.updateCards(cards.map(c => ({ ...c, ctype: 2, queue: 2, due: 0, interval: 21 })));
    expect((await loadReview('N3', 'words')).due).toBe(0);
    expect(await loadReview('N3', 'questions')).toMatchObject({ due: 1, target: { deckId: ids.question } });
    const higher = await loadProgress('N2');
    expect(higher.rows[4].counts.mature).toBe(1);
    await verifyReviewQueue(ids);

    // The live deck tree, not a template's exported deck list, defines the N5 children.
    const type = (await notetypes.getNotetypeNames()).find(t => t.name === 'JLPT MAX덱 어휘')!;
    for (const child of ['A', 'B', 'C']) {
      const id = await decks.createSimpleDeck('Test::어휘::N5::' + child);
      await notes.addNote({ notetypeId: type.id!, fields: ['X' + child, '', '', '', '', '', '', ''], tags: [] }, id);
    }
    const top = await decks.createSimpleDeck('Test::어휘::N1');
    await notes.addNote({ notetypeId: type.id!, fields: ['X5', '', '', '', '', '', '', ''], tags: [] }, top);
    const extended = await loadProgress('N1');
    expect(extended.rows[1]).toMatchObject({ label: 'N5 추가', started: 1, remaining: 3 });
    expect(extended.rows.slice(0, 6).map(r => r.started + r.remaining)).toEqual([1, 4, 1, 0, 1, 1]);
  }, 20000);

  it('grades synthetic vocabulary notes and preserves both devices across a replaced config', async ctx => {
    if (!proc) return ctx.skip();
    const ids = await seedQuestions();
    const data = (await loadQuestions('N3'))!;
    expect(data.ids).toHaveLength(14);
    const primary = (await notetypes.getNotetypeNames()).find(nt => nt.name === questions);
    expect(data.log.collection.split('/')[1]).toBe(primary?.id?.toString());
    const probe = vi.spyOn(globalThis, 'fetch');
    try {
      const preview = await dailyQuestions('N3', new AbortController().signal, async collection => {
        expect(collection).toBe(data.log.collection);
        return data.log;
      });
      expect(preview).toEqual({ available: true, log: data.log });
      expect(probe).toHaveBeenCalledOnce();
    } finally { probe.mockRestore(); }
    const { selected, excluded } = await buildSet(data, ['N3'], 'mixed', 20, [], undefined, 'exam');
    expect(excluded).toBe(1);
    expect(selected.map(q => q.noteId).sort()).toEqual(ids.slice(0, 12).sort());
    expect((await buildSet(data, ['N5'], 'mixed', 10, [])).selected.map(q => q.noteId)).toEqual([ids.at(-1)]);
    expect((await buildSet(data, ['N3'], 'usage', 10, [], undefined, 'exam')).selected).toHaveLength(2);
    const q = selected[0];
    const [cid] = await search.searchCards('nid:' + q.noteId);
    const before = await search.getCard(cid);
    const note = await notes.getNote(q.noteId);
    const phone: HostPrefs = {};
    const tablet: HostPrefs = {};
    const write = (prefs: HostPrefs) => async (patch: HostPrefs) => { Object.assign(prefs, patch); return true; };
    let dirty = 0;
    const changed = () => { dirty++; };
    const day = '2026-12-19';
    const wrong = grade(q, null, 'practice', day, 321, 1800000000000);
    const right = { ...grade(q, q.correctId, 'exam', day, 4321, wrong.at), finished: 100 };
    const second = await readLog(data.log.collection);
    await storeAttempt(data.log, async () => phone, wrong, write(phone), changed);
    await storeAttempt(data.log, async () => phone, { ...wrong, reason: '단어 모름' }, write(phone), changed);
    const prefix = 'myamgi.jlpt.q1.';
    const [phoneKey] = Object.keys(await configByPrefix(prefix));
    await storeAttempt(second, async () => tablet, right, write(tablet), changed);
    expect(Object.keys(await configByPrefix(prefix))).toHaveLength(2);
    const read = () => readLog(data.log.collection);
    const both = allAttempts(await read(), {});
    expect(both).toHaveLength(2);
    expect(both).toContainEqual({ ...wrong, reason: '단어 모름' });
    expect(both).toContainEqual(right);
    // Simulate the tablet's sync snapshot superseding the phone's config.
    await setConfigJson(phoneKey, []);
    const overwritten = await read();
    expect(allAttempts(overwritten, tablet)).toEqual([right]);
    expect(allAttempts(overwritten, phone)).toHaveLength(2);
    await repairLog(overwritten, phone, async () => phone, changed);
    await repairLog(await read(), phone, async () => phone, changed);
    expect(dirty).toBe(4);
    expect(allAttempts(await read(), tablet)).toHaveLength(2);
    expect(await search.getCard(cid)).toEqual(before);
    expect(await notes.getNote(q.noteId)).toEqual(note);
  }, 20000);

  it('reads grammar blocks and basic links with a shared-deck int64 in the disposable collection', async ctx => {
    if (!proc) return ctx.skip();
    await seedGrammar();
    const name = 'JLPT MAX덱 문법';
    for (const [table, column] of [['fields', 'ntid'], ['templates', 'ntid'], ['notes', 'mid'], ['notetypes', 'id']]) {
      const sql = `update ${table} set ${column} = (1<<53)+3 where ${column} = (select id from notetypes where name = ?)`;
      await rpc('runDbCommand', anki.generic.Json, anki.generic.Json, {
        json: encodeJsonBytes({ kind: 'query', sql, args: [name], first_row_only: false }),
      });
    }
    expect((await notetypes.getNotetype(Long.fromString('9007199254740995'))).name).toBe(name);
    const fallback = await questionSource('absent', grammar);
    expect(fallback?.collection.split('/')[1]).toBe('9007199254740995');
    expect(await questionSource('absent', 'missing')).toBeNull();
    const pool = (await loadQuestions('N3'))!;
    const build = (t: 'grammar_form' | 'sentence_arrangement' | 'passage_blank') => buildSet(pool, ['N3'], t, 1, []);
    const form = (await build('grammar_form')).selected[0];
    expect(form.correctId).toBe('choice-1');
    const point = (await (await questionReader(name))([form.basicId!])).get(form.basicId!);
    expect(point?.BackHTML).toContain('TEST BASIC 1');
    expect((await build('sentence_arrangement')).selected[0].correctId).toBe('segment-3');
    expect((await build('passage_blank')).selected.map(q => q.blank)).toEqual([1, 2, 3, 4, 5]);
  }, 20000);

  it('reads kanji and recognition words across moved decks, honoring limits, previews, learning and undo', async ctx => {
    if (!proc) return ctx.skip();
    const day = studyDayKey(new Date(), (await tools.getPreferences()).scheduling?.rollover ?? 4);
    const clock = await timing();
    const kanji = optionalRead(async () => loadKanji(0, 'N3', day, await decks.deckTree(), clock));
    await kanji.load();
    expect(kanji.get().failed).toBe(true);
    const { basic, book, ids, glyphs } = await seedKanji();
    // Field and template names come from one small SQL read by name, never from the full
    // notetype RPCs, and match what those RPCs return for every notetype.
    for (const { id, name } of await notetypes.getNotetypeNames()) {
      const full = await notetypes.getNotetype(id!);
      expect(await notetypeByName(name!)).toEqual({ fields: full.fields.map(f => ({ name: f.name })),
        templates: full.templates.map(t => ({ name: t.name })) });
    }
    expect(await notetypeByName('Missing type')).toBeUndefined();
    // An edit shows on the very next call: nothing is cached.
    const other = (await notetypes.getNotetypeNames()).find(t => !t.name!.startsWith('JLPT'))!;
    const original = await notetypes.getNotetype(other.id!);
    const firstField = original.fields[0].name;
    original.fields[0].name = 'Renamed field';
    const schema = async () => (await rows<[string]>('select cast(scm as text) from col', []))[0][0];
    const scm = await schema();
    await notetypes.updateNotetype(original);
    try {
      expect((await notetypeByName(other.name!))!.fields[0].name).toBe('Renamed field');
      // A rename is not a schema change, so the editor does not warn about a full sync for it.
      expect(await schema()).toBe(scm);
    } finally {
      const renamed = await notetypes.getNotetype(other.id!);
      renamed.fields[0].name = firstField;
      await notetypes.updateNotetype(renamed);
    }
    expect((await notetypeByName(other.name!))!.fields[0].name).toBe(firstField);
    // Writing an older copy would undo what came in since. The merge keeps both.
    const opened = await notetypes.getNotetype(other.id!);
    const newer = await notetypes.getNotetype(other.id!);
    newer.config!.css = '.card { color: teal }';
    await notetypes.updateNotetype(newer);
    try {
      const draft = { fields: withKeys(opened.fields as FieldItem[]), templates: withKeys(opened.templates as TemplateItem[]), css: opened.config!.css! };
      draft.fields[0] = { ...draft.fields[0], name: 'Merged field' };
      const now = await notetypes.getNotetype(other.id!);
      const merged = mergeNotetype(opened, draft, now);
      if (merged.conflict) throw Error(merged.conflict);
      expect(merged).toMatchObject({ joined: true });
      await notetypes.updateNotetype({ ...now, config: { ...now.config, css: merged.css },
        fields: toPayloadItems(merged.fields), templates: toPayloadItems(merged.templates) });
      const stored = await notetypes.getNotetype(other.id!);
      expect([stored.fields[0].name, stored.config!.css]).toEqual(['Merged field', '.card { color: teal }']);
      // The engine also renames the field inside the templates. Saving once more, after a lost
      // reply, takes its templates instead of writing the old name back.
      const again = mergeNotetype(opened, draft, stored);
      if (again.conflict) throw Error(again.conflict);
      expect(again.templates[0].config!.qFormat).toBe(stored.templates[0].config!.qFormat);
      expect([again.fields[0].name, again.css]).toEqual(['Merged field', '.card { color: teal }']);
      expect(await schema()).toBe(scm);
    } finally {
      await notetypes.updateNotetype({ ...await notetypes.getNotetype(other.id!), ...opened });
    }
    const lookup = vi.spyOn(notetypes, 'getNotetypeNames');
    const get = vi.spyOn(notetypes, 'getNotetype');
    try {
      await kanji.retry();
      expect(lookup).not.toHaveBeenCalled();
      expect(get).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
      get.mockRestore();
    }
    expect(kanji.get().value?.stats.basic).toBe(3);
    const read = async (level: 'N3' | 'N2' = 'N3') => (await loadKanji(1, level, day, await decks.deckTree(), clock))!;
    const [seen] = await search.searchCards('nid:' + ids[2] + ' card:어휘');
    const [audio] = await search.searchCards('nid:' + ids[0] + ' card:3');
    const bookIds = (await search.searchCards('deck:Synthetic::B')).sort((a, b) => a - b);
    const cards = await Promise.all([seen, audio, bookIds[0]].map(id => search.getCard(id)));
    await search.updateCards(cards.map(c => ({ ...c, ctype: 2, queue: 2, interval: 8, due: 0 })));
    const base = await decks.getDeck(basic);
    await decks.updateDeck({ ...base, normal: { ...base.normal, newLimit: 1 } });
    const before = await read();
    expect(before.stats).toMatchObject({ basic: 3, basicStarted: 0, total: 4, started: 1, remaining: 3, missing: 1 });
    expect(await loadReview('N3', 'book')).toMatchObject({ due: 0, steps: [{ deckId: book, blocked: 1 }] });
    expect(before.target).toMatchObject({ deckId: basic, newCount: 1, uncapped: 3 });
    expect(before.stats.next).toMatchObject({ level: 'N2', total: 5, started: 1, remaining: 4 });
    expect((await read('N2')).stats.total).toBe(5);
    const practice = await startCustomStudy(basic, 'practice', 3);
    async function answer(rating: scheduler.Rating = scheduler.Rating.EASY) {
      const [queued] = (await scheduler.getQueuedCards(1)).cards;
      await scheduler.answerCard(queued.card!.id!, queued.states!, rating, 1000);
    }
    await answer();
    expect(await read()).toMatchObject({ introduced: 0, stats: { basicStarted: 0 } });
    expect((await loadReview('N3', 'book')).steps?.[0].blocked).toBe(1);
    expect((await loadReview('N3', 'basic')).due).toBe(0);
    await decks.emptyFilteredDeck(practice);
    await decks.getStudyDeck(basic);
    await answer(scheduler.Rating.AGAIN);
    const after = await read();
    expect(after).toMatchObject({ introduced: 1, upcoming: 3, target: { deckId: book },
      history: { counts: [1, 0, 0, 0, 0, 0, 0] }, stats: { basicStarted: 1, started: 1, recent: 0 } });
    const tree = await decks.deckTree();
    const prefs = vi.spyOn(tools, 'getPreferences');
    try {
      const detail = await loadKanji(1, 'N3', day, tree, clock);
      expect(detail?.history).toEqual(after.history);
      expect(prefs).not.toHaveBeenCalled();
    } finally { prefs.mockRestore(); }
    const compact = await dailyKanji(tree, day, clock, 'N3', new AbortController().signal);
    expect(compact?.introduced).toBe(1);
    expect((await loadReview('N3', 'basic')).later).toBe(1);
    expect(compact?.target?.deckId).toBe(book);
    // Only the deck now suggested counts. The basic deck at its limit still holds new cards.
    expect(compact?.available).toBe(compact?.target?.uncapped);
    expect(compact?.enrichment?.get().pending).toBe(true);
    await compact?.enrichment?.load();
    expect(compact?.enrichment?.get().value).toMatchObject({ related: after.related, upcoming: after.upcoming });
    expect(after.related[0].glyph).toBe(glyphs[0]);
    expect(after.related[0].words.map(w => w.reading)).toEqual(['R2', 'R0']);
    expect((await decks.getDeck(basic)).normal?.newLimit).toBe(1);
    await scheduler.undo();
    expect(await read()).toMatchObject({ introduced: 0, stats: { basicStarted: 0, started: 1 } });
    const basicIds = await search.searchCards('deck:Synthetic::A');
    await scheduler.buryOrSuspendCards(basicIds.slice(0, 2), [], scheduler.BuryOrSuspendMode.SUSPEND);
    await scheduler.buryOrSuspendCards(basicIds.slice(2), [], scheduler.BuryOrSuspendMode.BURY_USER);
    expect((await read()).target?.deckId).toBe(book);
    expect((await read()).stats.remaining).toBe(2);
    const word = await notes.getNote(ids[3]);
    word.fields[0] = `<p><font color="red">${glyphs[4]}</font>${glyphs[3]}</p>`;
    await notes.updateNotes([word]);
    const changed = await loadKanji(2, 'N3', day, await decks.deckTree(), clock);
    expect(changed?.stats).toMatchObject({ total: 4, started: 1, remaining: 3, missing: 0 });
    await scheduler.undo();
    expect((await loadKanji(3, 'N3', day, await decks.deckTree(), clock))?.stats.remaining).toBe(2);
  }, 20000);

  it('loads recorded examples, linked kanji and scoped true retention after the int64 import', async ctx => {
    if (!proc) return ctx.skip();
    const { glyph, ids } = await seedEar();
    const nt = (await notetypes.getNotetypeNames()).find(t => t.name === 'JLPT MAX덱 어휘')!;
    expect(nt.id!.toString()).toBe('9007199254740993');
    const key = notetypes.notetypeKey(nt.id);
    expect(notetypes.notetypeKey(123)).toBe('123');
    expect(notetypes.notetypeKey(Number.MAX_SAFE_INTEGER + 1)).toBe('');
    expect((await notes.newNote(notetypes.notetypeLong(key))).notetypeId.toString()).toBe(key);
    expect(await search.getSingleNotetypeOfNotes(ids)).toBe(key);
    const data = await prepareEar('N3', undefined);
    expect(data.items).toHaveLength(10);
    expect(data.items.every(i => i.example.file === 'test-sentence.wav' && ![ids[11], ids[12]].map(String).includes(i.id))).toBe(true);
    const groups = await linkedWords('N3', glyph);
    expect(groups.some(([sound]) => sound === 'てすと')).toBe(true);
    expect(groups.flatMap(([, list]) => list).find(w => w.id === String(ids[11]))?.started).toBe(false);
    expect(await gloss(glyph)).toBe('B');
    // Count 50 recognition passes and exclude 50 sibling failures in the same window.
    const sql = `with recursive seq(i) as (values(1) union all select i+1 from seq where i<50)
      insert into revlog(id,cid,usn,ease,ivl,lastIvl,factor,time,type)
      select ?+i+c.ord*100,c.id,-1,case c.ord when 0 then 3 else 1 end,24,22,2500,1000,1
      from seq cross join cards c where c.nid=? and c.ord in (0,2)`;
    await rpc('runDbCommand', anki.generic.Json, anki.generic.Json, {
      json: encodeJsonBytes({ kind: 'query', sql, args: [Date.now() - 86400000, String(ids[0])], first_row_only: false }),
    });
    expect((await readRetention('N3')).rate).toBeGreaterThan(90);
    expect((await readRetention('N5')).rate).toBeUndefined();
  }, 20000);

  it('bounds opening reads on 41k cards and checks new-first, empty and next against real queues', async ctx => {
    if (!proc) return ctx.skip();
    const make = (name: string) => decks.createSimpleDeck('Fast::' + name);
    const ids = await fastFixture({base: await make('N5'), renamed: await make('N4'), audio: await make('Audio'),
      reverse: await make('Reverse'), grammar: await make('Grammar'), question: await make('Questions'), basic: await make('Basic')});
    const fetch = vi.spyOn(globalThis, 'fetch');
    try {
      const snapshot = await loadSnapshot(undefined, undefined, DEFAULT_GOAL);
      expect(fetch.mock.calls.length).toBeLessThanOrEqual(6);
      expect(snapshot.progress.rows[0].remaining).toBeGreaterThan(8900);
      expect(snapshot.reviews?.words?.steps?.find(s=>s.deckId===ids.base)).toMatchObject({due:0,blocked:1});
    } finally { fetch.mockRestore(); }
    // The quota is a separate read from loadSnapshot. Measure its actual
    // projection on this fixture so it cannot silently grow to all 41k cards.
    const clock = await timing();
    const day = studyDayKey(new Date(clock.start), new Date(clock.start).getHours());
    const root = await decks.deckTree();
    const original = globalThis.fetch;
    const payloads: { rows: number; bytes: number }[] = [];
    const measure = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts) => {
      const res = await original(url, opts);
      if (String(url).endsWith('runDbCommand')) {
        const bytes = new Uint8Array(await res.clone().arrayBuffer());
        const data = decodeJsonBytes<unknown[]>(anki.generic.Json.decode(bytes).json);
        payloads.push({ rows: data.length, bytes: bytes.length });
      }
      return res;
    });
    try {
      expect(await dailyKanji(root, day, clock, 'N2', new AbortController().signal)).toBeDefined();
      expect(payloads).toHaveLength(1);
      expect(payloads[0].rows).toBeLessThan(2700);
      expect(payloads[0].bytes).toBeLessThan(180_000);
    } finally { measure.mockRestore(); }
    await decks.getStudyDeck(ids.base);
    expect((await scheduler.getQueuedCards(20)).cards[0].card?.queue).toBe(0);
    expect((await nextReview(ids.base,new AbortController().signal)).blocked).toBe(true);
    const base = await decks.getDeck(ids.base);
    await decks.updateDeck({...base,normal:{...base.normal,newLimit:0}});
    const first = await scheduler.getQueuedCards(20);
    expect(first.cards).toHaveLength(1);
    expect((await loadReview('N3','words')).steps?.find(s=>s.deckId===ids.base)?.due).toBe(1);
    await scheduler.answerCard(first.cards[0].card!.id!,first.cards[0].states!,scheduler.Rating.EASY,1000);
    expect((await scheduler.getQueuedCards(1)).cards).toHaveLength(0);
    const previous = await scheduler.undoStatus();
    const result = await nextReview(ids.base,new AbortController().signal);
    expect((await scheduler.undoStatus()).undo).toBe(previous.undo);
    expect(previous.undo).toBeTruthy();
    expect(result.blocked).toBe(false);
    expect(result.rows.words?.steps?.find(s=>s.deckId===ids.base)).toMatchObject({due:0,finished:1});
    await decks.getStudyDeck(ids.renamed);
    const n4 = (await scheduler.getQueuedCards(20)).cards;
    expect(n4).toHaveLength(9);
    expect(result.rows.words?.steps?.find(s=>s.deckId===ids.renamed)?.due).toBe(n4.length);
  },20000);

  it('preserves linked results and undo on projected reads', async ctx => {
    if (!proc) return ctx.skip();
    const query = async <T,>(sql: string, args: (string | number)[] = []) => decodeJsonBytes<T[]>((await rpc(
      'runDbCommand', anki.generic.Json, anki.generic.Json,
      { json: encodeJsonBytes({ kind: 'query', sql, args, first_row_only: false }) })).json);
    const g = (n: number) => String.fromCodePoint(0x5000 + n);
    const levels = ['N5', 'N4', 'N3'] as const;

    // Megabyte template config, as in shared decks. Projected reads must not depend on it.
    const wordType = (await notetypes.getNotetypeNames()).find(t => t.name === 'JLPT MAX덱 어휘')!;
    const original = await notetypes.getNotetype(wordType.id!);
    const large = anki.notetypes.Notetype.decode(anki.notetypes.Notetype.encode(original).finish());
    large.templates[0].config!.qFormat += '<!--' + 'x'.repeat(2_000_000) + '-->';
    await notetypes.updateNotetype(large);

    // Revlog priority: any graded entry sets `last`; only learning or a failed review sets `priority`.
    const ear = (await search.searchCards('deck:Synthetic::Ear card:어휘 -is:new')).map(String);
    const [a, b] = (await query<[string]>(
      `select cast(c.id as text) from cards c where c.id in (${ear.map(() => '?').join(',')})
       and not exists (select 1 from revlog r where r.cid = c.id) order by c.id limit 2`, ear))
      .map(([id]) => id);
    expect(b).toBeDefined();
    const t = Date.now() - 1_000_000;
    for (const [cid, id, type, ease] of [[a, t, 1, 1], [a, t + 1, 1, 3], [b, t + 2, 0, 3], [b, t + 3, 2, 1], [b, t + 4, 4, 0]] as const) {
      await query('insert into revlog(id,cid,usn,ease,ivl,lastIvl,factor,time,type) values (?,?,-1,?,1,1,2500,1000,?)',
        [id, cid, ease, type]);
    }
    const [noteA, noteB] = await Promise.all([a, b].map(async cid => (await query<[string]>(
      'select cast(nid as text) from cards where id = ?', [cid]))[0][0]));

    // Raw SQL clears undo, so add notes afterwards: their undo entry must survive the reads.
    // Both gloss sources, a multi-glyph front that must not match, and a missing-details word.
    const basic = (await notetypes.getNotetypeNames()).find(t => t.name === 'JLPT 기초한자')!.id!;
    const book = (await notetypes.getNotetypeNames()).find(t => t.name === 'Japanese 일본어 상용한자 무작정 따라하기')!.id!;
    const deck = await decks.createSimpleDeck('Synthetic::Projected');
    await notes.addNote({ notetypeId: basic, fields: [g(16), 'B1', '', '90'], tags: [] }, deck);
    await notes.addNote({ notetypeId: basic, fields: [g(16) + g(17), 'BX', '', '91'], tags: [] }, deck);
    await notes.addNote({ notetypeId: book, fields: ['90', g(16), 'M2', '', ''], tags: [] }, deck);

    const n2 = '"note:JLPT MAX덱 어휘" card:어휘 is:new (tag:jlpt::N2 or deck:*::N2)';
    const pending = await Promise.all((await search.searchCards(n2)).map(id => search.getCard(id)));
    expect(pending.length).toBeGreaterThan(0);

    const before = await scheduler.undoStatus();
    try {
      const snapshot = await loadSnapshot(undefined, undefined, { ...DEFAULT_GOAL, level: 'N2' });
      expect(snapshot.failed.size).toBe(0);
      expect(snapshot.progress.rows.find(row => row.course === 'words' && row.label === 'N2')?.remaining)
        .toBe(pending.length);
      const recent = await wordRows('JLPT MAX덱 어휘', '어휘', levels, 'recent');
      expect(recent.find(r => r.id === noteA)).toMatchObject({ started: true, last: t + 1, priority: t });
      expect(recent.find(r => r.id === noteB)).toMatchObject({ started: true, last: t + 3, priority: t + 2 });
      expect(new Set(recent.map(r => r.id)).size).toBe(recent.length);

      const linked = (await linkedWords('N3', g(1))).flatMap(([, list]) => list);
      expect(linked.map(w => w.word)).toEqual([g(0) + g(1)]);
      expect(linked[0].started).toBe(true);
      expect(await gloss(g(16))).toBe('B1 · M2');
      expect(await gloss(g(17))).toBe('');

      // A pending new N2 word keeps the level open. Once every card has started, its notes count.
      expect(await otherLevels('N3', new AbortController().signal)).toEqual([]);
      const read = await scheduler.undoStatus();
      expect(read.undo).not.toBe('');
      expect([read.undo, read.redo]).toEqual([before.undo, before.redo]);
      await search.updateCards(pending.map(c => ({ ...c, ctype: 2, queue: 2, due: 0, interval: 5 })));
      const n2Notes = await query<[number]>(`select count(distinct n.id) from notes n
        where n.mid = (select id from notetypes where name = ?) and field_at_index(n.flds, 1) = 'N2'`, ['JLPT MAX덱 어휘']);
      expect(await otherLevels('N3', new AbortController().signal))
        .toEqual([{ level: 'N2', course: 'words', count: n2Notes[0][0] }]);
      expect(n2Notes[0][0]).toBe(3);
    } finally {
      await search.updateCards(pending);
      await notetypes.updateNotetype(original);
    }
  }, 30000);

  it('surfaces typed AnkiError and HostApiError on invalid requests', async () => {
    if (!proc) return;
    await expect(decks.getDeck(987654321)).rejects.toBeInstanceOf(AnkiError);
    await expect(host.platformTts({ text: '안녕' })).rejects.toBeInstanceOf(HostApiError);
  });

  it('home reuses the engine tree and one graph', async ctx => {
    if (!proc) return ctx.skip();
    if (!await detectMaterial()) await seedJlpt();
    const parent = await newLearningDeck('M5', 2);
    const [review] = await search.searchCards('deck:M5');
    await search.updateCards([{ ...await search.getCard(review), queue: 2, ctype: 2, due: 0, interval: 1, reps: 1 }]);
    await newLearningDeck('M5::Child', 1);
    const before = (await stats.graphs('', 30)).today!;
    const head = async () => (await scheduler.getQueuedCards(1, false)).cards[0];
    const first = await head();
    await scheduler.answerCard(first.card!.id!, first.states!, scheduler.Rating.AGAIN, 1200);
    const repeat = await head();
    expect(String(repeat.card!.id)).toBe(String(first.card!.id));
    await scheduler.answerCard(repeat.card!.id!, repeat.states!, scheduler.Rating.EASY, 2600);
    const engine = await decks.deckTree();
    const expected = engine.children.find(d => Number(d.deckId) === parent)!;
    expect(expected.children).toHaveLength(1);
    expect(expected.newCount).toBe(1);
    expect(expected.reviewCount).toBe(1);

    const probe = vi.spyOn(globalThis, 'fetch');
    try {
      const { signal } = new AbortController();
      const tree = await readHomeTree(signal, () => {});
      const [result, source] = await Promise.all([readHomeStats(signal, null), homePlan(tree, {}, signal)]);
      const plan = await loadSnapshot(tree, signal, source!.goal, source!.timingToday, source!.id);
      expect(plan.root).toBe(tree);
      const row = tree.children.find(d => Number(d.deckId) === parent)!;
      expect([row.newCount, row.learnCount, row.reviewCount]).toEqual([expected.newCount, expected.learnCount, expected.reviewCount]);
      expect(scheduledTotal(tree)).toBe(engine.children.reduce((sum, d) =>
        sum + d.newCount! + d.learnCount! + d.reviewCount!, 0));
      const count = before.answerCount! + 2;
      const millis = before.answerMillis! + 3800;
      expect(result?.today).toEqual({ answerCount: count, answerMillis: millis });
      expect(renderToStaticMarkup(createElement(HomeAnswers, { today: result!.today })))
        .toContain(`오늘 ${count.toLocaleString()}번 답했어요 · ${answerDuration(millis)}`);
      const methods: Record<string, number> = {};
      for (const [url] of probe.mock.calls) {
        const name = String(url).split('/').pop()!;
        methods[name] = (methods[name] ?? 0) + 1;
      }
      console.log('Home methods', JSON.stringify(methods));
      expect(methods).toEqual({ deckTree: 1, getCurrentDeck: 1, graphs: 1, schedTimingToday: 1,
        getConfigJson: 1, runDbCommand: 4 });
    } finally { probe.mockRestore(); }
  }, 15000);

  it('reconciles synced reds at the next stage boundary and ignores their timers', async ctx => {
    if (!proc) return ctx.skip();
    const typeName = 'JLPT 기초한자';
    if (!(await notetypes.getNotetypeNames()).some(t => t.name === typeName)) await seedKanji();
    const ntid = (await notetypes.getNotetypeNames()).find(t => t.name === typeName)!.id!;
    const earlier = await decks.createSimpleDeck('FlowSyncEarlier');
    const current = await decks.createSimpleDeck('FlowSyncCurrent');
    for (const deck of [earlier, current, current]) {
      const note = await notes.newNote(ntid);
      note.fields[0] = '例';
      await notes.addNote(note, deck);
    }
    const clock = await timing();
    const stage: Stage = { course: 'kanji', deckId: current, label: 'A', slots: 2, stock: { remaining: 2 }, greens: 0, reds: new Map() };
    const flow = new TodayStudy({ stages: [stage], limits: [], blocked: new Set(), started: false }, clock.cutoff * 1000, 1, 'N2');
    const shown = (await flow.next()).cards[0];
    const [id] = await search.searchCards('deck:FlowSyncEarlier');
    const card = await search.getCard(id);
    const due = Math.floor(Date.now()/1000) + 3000;
    await search.updateCards([{ ...card, ctype: 1, queue: 1, due, reps: 1, remainingSteps: 1001 }]);
    const cid = shown.card!.id!;
    expect((await search.getCard(cid)).queue).toBe(0);
    await scheduler.answerCard(cid, await scheduler.getSchedulingStates(cid), scheduler.Rating.EASY, 500);
    flow.record(shown.card!, undefined, await scheduler.undoStatus());
    await flow.refresh(2);
    expect(flow.work.stages.find(s => s.deckId === earlier)?.reds.get(toNumber(id))).toBe(due);
    expect(flow.stage.deckId).toBe(current);
    expect(flow.counts.fresh).toBe(1);
    const next = (await flow.next()).cards[0];
    expect(toNumber(next.card!.deckId)).toBe(current);
    expect(next.card!.queue).toBe(0);
    const count = flow.counts;
    const time = vi.spyOn(Date, 'now').mockReturnValue((due + 1) * 1000);
    try { expect(flow.counts).toEqual(count); } finally { time.mockRestore(); }
    await scheduler.answerCard(next.card!.id!, next.states!, scheduler.Rating.EASY, 500);
    flow.record(next.card!, undefined, await scheduler.undoStatus());
    expect((await flow.next()).cards[0]?.card?.queue).not.toBe(0);
    expect(flow.stage.course).toBe('review');
  }, 15000);

  it('keeps a mixed parent green behind NEW on both sides of a child timer', async ctx => {
    if (!proc) return ctx.skip();
    const a = await newLearningDeck('TimerParent', 3);
    const b = await newLearningDeck('TimerParent::Child', 1);
    const [p] = await search.searchCards('deck:TimerParent -deck:TimerParent::Child');
    const [c] = await search.searchCards('deck:TimerParent::Child');
    const due = Math.floor(Date.now() / 1000) + 60;
    await search.updateCards([
      { ...await search.getCard(p), ctype: 2, queue: 2, due: 0, interval: 1, reps: 1 },
      { ...await search.getCard(c), ctype: 1, queue: 1, due, reps: 1, remainingSteps: 1001 },
    ]);
    const { reviewRows } = await import('../jlpt/reviewQueue');
    const { reviewPlan } = await import('../jlpt/plan');
    for (const ready of [0, 1]) {
      const tree = await decks.deckTree(due - 1 + ready * 2);
      const buckets = reviewRows(tree, [[a, 'words', 'N5', 1, 0, 0, 0, 0],
        [b, 'words', 'N5', 0, ready, 1 - ready, 0, 0, ready ? null : due, 0, 0, c + ':' + due]], 'N2', () => 0);
      expect(reviewPlan(buckets).total).toBe(1);
    }
  });

  async function coreStep(name: string) {
    const type = 'JLPT 기초한자';
    if (!(await notetypes.getNotetypeNames()).some(t => t.name === type)) await seedKanji();
    const ntid = (await notetypes.getNotetypeNames()).find(t => t.name === type)!.id!;
    const deckId = await decks.createSimpleDeck(name);
    const note = await notes.newNote(ntid);
    note.fields[0] = '例';
    await notes.addNote(note, deckId);
    const [id] = await search.searchCards('deck:' + name);
    const due = Math.floor(Date.now() / 1000) + 3000;
    const start = async () => search.updateCards([{ ...await search.getCard(id), queue: 1, ctype: 1,
      due, reps: 1, remainingSteps: 1001 }]);
    return { id, deckId, due, start };
  }

  it('retains a synced red through undo, a slot refund and regrading', async ctx => {
    if (!proc) return ctx.skip();
    const other = await coreStep('UndoExternal');
    const flow = await make(stage(await newLearningDeck('UndoCurrent', 1)));
    const first = await head(flow);
    await other.start();
    flow.observeStatus(await scheduler.undoStatus());
    await answer(flow, first);
    await flow.refresh(2);
    const hasRed = () => flow.work.stages.some(s => s.reds.has(other.id));
    expect(hasRed()).toBe(true);
    expect((await head(flow)).card!.queue).not.toBe(0);
    expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
    expect(hasRed()).toBe(true);
    expect(flow.counts.fresh).toBe(1);
    const restored = await head(flow);
    expect(restored.card!.id).toEqual(first.card!.id);
    await answer(flow, restored);
    expect(await head(flow)).toBeDefined();
    expect(hasRed()).toBe(true);
    expect((await search.getCard(other.id)).queue).toBe(1);
  });

  it('pins the unfinished review deck when an earlier one gains a red', async ctx => {
    if (!proc) return ctx.skip();
    const earlier = await coreStep('EarlyReview');
    const current = await coreStep('LateReview');
    await current.start();
    const flow = await make({ ...stage(current.deckId, 0), course: 'review', reds: new Map([[current.id, current.due]]) });
    const shown = await head(flow);
    await earlier.start();
    await flow.refresh(2);
    expect(flow.stage.deckId).toBe(current.deckId);
    expect((await head(flow)).card!.id).toEqual(shown.card!.id);
    expect(flow.work.stages.some(s => s.reds.has(earlier.id))).toBe(true);
  });

  it('defers an unreadable red, makes progress and never ends on failure', async ctx => {
    if (!proc) return ctx.skip();
    const a = await newLearningDeck('FailedStep', 2);
    const ids = await search.searchCards('deck:FailedStep');
    const due = Math.floor(Date.now() / 1000) + 3000;
    const reds = new Map(ids.map((id, i) => [id, due + i]));
    await search.updateCards(await Promise.all(ids.map(async id => ({
      ...await search.getCard(id), ctype: 1, queue: 1, due: reds.get(id), reps: 1, remainingSteps: 1001,
    }))));
    const flow = await make({ ...stage(a, 0), course: 'review', reds });
    const original = scheduler.getSchedulingStates;
    const spy = vi.spyOn(scheduler, 'getSchedulingStates').mockImplementation(async cid => {
      if (toNumber(cid) === ids[0]) throw Error('retry');
      return original(cid);
    });
    try {
      const next = await head(flow);
      expect(toNumber(next.card!.id)).toBe(ids[1]);
      await answer(flow, next);
      await expect(head(flow)).rejects.toThrow('retry');
      expect(flow.counts.total).toBe(1);
      expect(spy).toHaveBeenCalledTimes(3);
    } finally { spy.mockRestore(); }
    expect(toNumber((await head(flow)).card!.id)).toBe(ids[0]);
  });

  it('checks redo status again after an external operation', async ctx => {
    if (!proc) return ctx.skip();
    const flow = await make(stage(await newLearningDeck('StaleRedo', 1)));
    const card = await head(flow);
    await answer(flow, card);
    await flow.undo(await scheduler.undoStatus());
    await head(flow);
    expect(flow.canRedo(await scheduler.undoStatus())).toBe(true);
    await scheduler.buryOrSuspendCards([card.card!.id!], [], scheduler.BuryOrSuspendMode.SUSPEND);
    expect(await flow.redo()).toBeUndefined();
    expect((await search.getCard(card.card!.id!)).queue).toBe(-1);
  });

  it('rejects a new version after states even if the card still matches', async ctx => {
    if (!proc) return ctx.skip();
    const flow = await make(stage(await newLearningDeck('StateVersion', 1)));
    const first = await head(flow);
    let version = 1;
    expect(await checkedStates(first.card!, () => version++)).toBeUndefined();
    expect((await search.getCard(first.card!.id!)).queue).toBe(0);
  });
});

describe.each([false, true])('Today study reconciliation, engine order=%s', engineOrder => {
  useDesktopHost();
  beforeAll(() => { reviewsFirst = engineOrder; });
  afterAll(() => { reviewsFirst = false; });

  async function coreDeck(name: string, size: number, greens = 0) {
    const type = 'JLPT 기초한자';
    if (!(await notetypes.getNotetypeNames()).some(t => t.name === type)) await seedKanji();
    const ntid = (await notetypes.getNotetypeNames()).find(t => t.name === type)!.id!;
    const deckId = await decks.createSimpleDeck(name);
    for (let i = 0; i < size; i++) {
      const note = await notes.newNote(ntid);
      note.fields[0] = String.fromCodePoint(0x5100 + i);
      await notes.addNote(note, deckId);
    }
    const ids = await search.searchCards('deck:' + name);
    if (greens) await search.updateCards(await Promise.all(ids.slice(0, greens).map(async id =>
      ({ ...await search.getCard(id), ctype: 2, queue: 2, interval: 1, reps: 1, due: 0 }))));
    const review: Stage = { ...stage(deckId, 0), course: 'review', greens };
    return { deckId, ids, review };
  }

  it('offers to take back each browse action, but not one that changed nothing', { timeout: 30000 }, async ctx => {
    if (!proc || !engineOrder) return ctx.skip();
    const engine = await import('../anki');
    const made = await decks.createSimpleDeck('OwnUndo');
    const other = await decks.createSimpleDeck('OwnUndoOther');
    ctx.onTestFinished(async () => { await decks.removeDecks([made, other]); });
    const ntid = (await notetypes.getNotetypeNames())[0].id!;
    const nids: number[] = [];
    for (const name of ['own a', 'own b']) nids.push(toNumber((await notes.addNote({ notetypeId: ntid, fields: [name, 'A'], tags: ['keep'] }, made)).noteId));
    const cids = (await Promise.all(nids.map(id => notes.cardsOfNote(id)))).flat().map(id => toNumber(id));
    const data = async () => JSON.stringify([
      await rows('select id,did,ord,type,queue,due,ivl,reps,flags from cards order by id', []),
      await rows('select id,tags,flds from notes order by id', []), await rows('select id,name from decks order by id', []),
    ]);
    const due = (days: string) => () => scheduler.setDueDate(cids, days, engine.ConfigKeyString.SET_DUE_BROWSER);
    const swap = (from: string) => () => search.findAndReplace({ nids, search: from, replacement: 'mine', regex: false, matchCase: false, fieldName: '' });
    // [name, change, the same or another call that changes nothing]
    const actions: [string, () => Promise<any>, (() => Promise<any>)?][] = [
      ['flag', () => scheduler.setFlag(cids, 3), () => scheduler.setFlag(cids, 3)],
      ['suspend', () => scheduler.buryOrSuspendCards(cids, [], scheduler.BuryOrSuspendMode.SUSPEND), () => scheduler.buryOrSuspendCards(cids, [], scheduler.BuryOrSuspendMode.SUSPEND)],
      ['restore', () => scheduler.restoreBuriedAndSuspendedCards(cids), () => scheduler.restoreBuriedAndSuspendedCards(cids)],
      ['bury', () => scheduler.buryOrSuspendCards(cids, [], scheduler.BuryOrSuspendMode.BURY_USER)],
      ['deck', () => search.setDeck(cids, toNumber(other)), () => search.setDeck(cids, toNumber(other))],
      ['add tag', () => search.addNoteTags(nids, 'own'), () => search.addNoteTags(nids, 'own')],
      ['remove tag', () => search.removeNoteTags(nids, 'own'), () => search.removeNoteTags(nids, 'own')],
      ['delete tag', () => search.removeTags('keep'), () => search.removeTags('keep')],
      ['replace', swap('own'), swap('absent')],
      ['order', () => scheduler.repositionNewCards({ cardIds: cids, startingFrom: 900, stepSize: 1, randomize: false, shiftExisting: false })],
      ['due', due('3')],
      ['reset', () => engine.scheduleCardsAsNew({ cardIds: cids, log: true, restorePosition: true, resetCounts: false, context: engine.ScheduleCardsAsNewContext.BROWSER })],
      ['delete notes', () => notes.removeNotes([nids[0]], []), () => notes.removeNotes([nids[0]], [])],
      ['delete deck', () => decks.removeDecks([made])],
    ];
    for (const [name, change, same] of actions) {
      const before = await data();
      const first = await withOwnUndo(change);
      expect(first.undo, name).toBeDefined();
      const after = await data();
      expect(after, name).not.toBe(before);
      expect(await first.undo!(), name).toBe(true);
      expect(await data(), name).toBe(before);
      expect(await first.undo!(), name + ' twice').toBe(false);
      await change();
      if (!same) continue;
      const second = await data();
      expect((await withOwnUndo(same)).undo, name + ' again').toBeUndefined();
      expect(await data(), name).toBe(second);
    }
    // Another change before the first one's step was read.
    const raced = await withOwnUndo(async () => {
      const reply = await scheduler.setFlag([cids[1]], 5);
      await scheduler.setFlag([cids[1]], 6);
      return reply;
    });
    expect(raced.undo).toBeUndefined();
  });

  it.runIf(import.meta.env.TODAY_CHROME)('takes back only what its toast names', { timeout: 60000 }, async ctx => {
    if (!proc || !engineOrder) return ctx.skip();
    const deck = await decks.createSimpleDeck('UndoToast');
    ctx.onTestFinished(async () => { await decks.removeDecks([deck]); });
    const ntid = (await notetypes.getNotetypeNames())[0].id!;
    let made: number[] = [];
    const { undoToasts } = await nodeImport('../../tests/undo-toast.mjs');
    await undoToasts({ ...getAnkiRpcConfig(), deck: toNumber(deck),
      add: async (names: string[]) => {
        if (made.length) await notes.removeNotes(made);
        const added = [];
        for (const name of names) added.push(await notes.addNote({ notetypeId: ntid, fields: [name, 'A'], tags: [] }, deck));
        made = added.map(n => toNumber(n.noteId));
        return Promise.all(made.map(async id => toNumber((await notes.cardsOfNote(id))[0])));
      },
      state: async (id: number) => {
        const [card] = await rows<unknown[]>('select queue,reps,due,flags from cards where id=?', [id]);
        return { queue: card?.[0], reps: card?.[1], due: card?.[2], flags: card?.[3] };
      },
      status: async () => { const { undo, redo, lastStep } = await scheduler.undoStatus(); return { undo, redo, lastStep }; },
      flag: (id: number, flag: number) => scheduler.setFlag([id], flag),
    });
  });

  it.runIf(import.meta.env.TODAY_CHROME)('never stores a record twice, on the wrong day or over newer text after a lost reply', { timeout: 60000 }, async ctx => {
    if (!proc || !engineOrder) return ctx.skip();
    const make = (name: string, fields: string[]) => notetypes.addNotetype({
      name, config: { kind: notetypes.NotetypeKind.KIND_NORMAL }, fields: fields.map(name => ({ name, config: {} })),
      templates: [{ name: '어휘', config: { qFormat: `{{${fields[0]}}}`, aFormat: 'A' } }],
    });
    const words = await make('JLPT MAX덱 어휘', ['Word']);
    const plain = await make('Lost replies', ['Front', 'Back']);
    const deck = await decks.createSimpleDeck('LostReplies');
    const goal = await decks.createSimpleDeck('LostRepliesWords');
    const fsrs = await getConfigJson('fsrs');
    const known = new Set((await notetypes.getNotetypeNames()).map(t => t.name));
    const quiz = await seedQuestions();
    ctx.onTestFinished(async () => {
      await setConfigJson('fsrs', fsrs ?? false);
      await notes.removeNotes(quiz);
      if (!known.has(questions)) await notetypes.removeNotetype((await notetypes.getNotetypeNames()).find(t => t.name === questions)!.id!);
      await decks.removeDecks([deck, goal]);
      for (const type of [words, plain]) await notetypes.removeNotetype(type.id);
    });
    await setConfigJson('fsrs', false);
    await notes.addNote({ notetypeId: words.id, fields: ['W'], tags: ['jlpt::N3'] }, goal);
    const { lostReplies } = await nodeImport('../../tests/lost-replies.mjs');
    await lostReplies({ ...getAnkiRpcConfig(), deck: toNumber(deck), host,
      add: async (front: string) => toNumber((await notes.addNote({ notetypeId: plain.id, fields: [front, 'back'], tags: ['old'] }, deck)).noteId),
      read: async (id: number) => { const n = await notes.getNote(id); return { fields: n.fields, tags: n.tags }; },
      change: async (id: number, fields: string[], tags: string[]) => {
        await notes.updateNotes([{ ...await notes.getNote(id), fields, tags }], false);
      },
      find: async (text: string) => (await search.searchNotes(text)).map(toNumber),
      mature: async (id: number) => {
        const card = await search.getCard((await notes.cardsOfNote(id))[0]);
        await search.updateCards([{ ...card, ctype: 2, queue: 2, reps: 3, interval: 100, easeFactor: 2500, due: 0 }]);
      },
      reviews: async (id: number) => (await stats.cardStats((await notes.cardsOfNote(id))[0])).revlog?.length ?? 0,
    });
  });

  it('gathers the cards that failed on three days and leaves them as they are', { timeout: 60000 }, async ctx => {
    if (!proc) return ctx.skip();
    const { deck, notetypeId, ids } = await seedVerbs();
    const plain = await seedPlain();
    ctx.onTestFinished(async () => {
      await decks.removeDecks([deck, plain.deck]);
      for (const id of [notetypeId, ...plain.types]) await notetypes.removeNotetype(id);
    });
    const write = (sql: string, args: (string | number)[]) => rpc('runDbCommand', anki.generic.Json, anki.generic.Json,
      { json: encodeJsonBytes({ kind: 'query', sql, args, first_row_only: false }) });
    const cards = await rows<[string]>(`select cast(id as text) from cards where nid in (${ids.map(() => '?').join(',')}) order by id`, ids.map(String));
    const { cutoff } = await timing();
    const at = (day: number, n: number) => (cutoff - 43200 - day * 86400) * 1000 + n;
    let n = 0;
    const fail = async (card: number, days: number[], ease = 1, type = 1) => {
      for (const day of days) for (let i = 0; i < 2; i++) await write('insert into revlog(id,cid,usn,ease,ivl,lastIvl,factor,time,type) values (?,?,-1,?,1,1,2500,1000,?)', [at(day, n++), cards[card][0], ease, type]);
    };
    await fail(0, [0, 1, 13]);
    await fail(1, [2, 3, 4, 5]);
    // Two days only, one day out of the window, passed answers, a change of schedule, and a suspended card.
    await fail(2, [1, 2]);
    await fail(3, [1, 2, 14]);
    await fail(4, [1, 2, 3], 2);
    await fail(5, [1, 2, 3], 1, 4);
    await fail(6, [1, 2, 3]);
    await write('update cards set queue=-1 where id=?', [cards[6][0]]);
    const others = await rows<[string]>('select cast(id as text) from cards where did=? order by id', [String(plain.deck)]);
    for (const [id] of others) {
      for (const day of [0, 1, 2]) await write('insert into revlog(id,cid,usn,ease,ivl,lastIvl,factor,time,type) values (?,?,-1,1,1,1,2500,1000,1)', [at(day, n++), id]);
      await write('update cards set type=2,queue=2,due=100000 where id=?', [id]);
    }
    // A clock that ran ahead on another device adds no days, and a learning card due tomorrow is not waiting.
    await fail(7, [0, 1, -2, -3]);
    await write('update cards set queue=3,due=(select due from cards where id=?)+100000 where id=?', [cards[0][0], cards[0][0]]);
    const found = await loadHard();
    expect(others.map(([id]) => found.cards.find(card => card.id === id))).toMatchObject([{ days: 3, reading: '', text: 'x0' }, { days: 3, meaning: '', text: '11' }]);
    const mine = found.cards.filter(card => cards.some(([id]) => id === card.id));
    expect(mine.find(card => card.id === cards[0][0])!.waiting).toBe(false);
    expect(mine.map(card => [card.id, card.days])).toEqual([[cards[1][0], 4], [cards[0][0], 3]]);
    expect(mine[0].text).toBeTruthy();
    expect(mine[0].meaning).toBeTruthy();
    expect(found.stamp).toBe(await collectionStamp());
    if (!import.meta.env.TODAY_CHROME) return;
    const state = async () => [await rows('select id,mod,type,queue,due,ivl,reps,lapses from cards order by id', []), await rows('select count() from revlog', [])];
    const before = await state();
    const { hard } = await nodeImport('../../tests/hard.mjs');
    await hard(getAnkiRpcConfig(), found.cards.length);
    expect(await state()).toEqual(before);
  });

  it('practises the forms of started verbs and keeps every first answer once', { timeout: 40000 }, async ctx => {
    if (!proc) return ctx.skip();
    const { deck, notetypeId, ids, unseen, suspended } = await seedVerbs();
    ctx.onTestFinished(async () => {
      await decks.removeDecks([deck]);
      await notetypes.removeNotetype(notetypeId);
    });
    // Verbs are kept for a while, per level. Both engine orders run in this one module.
    const level = engineOrder ? 'N3' : 'N4';
    const { verbs, sentences } = await loadDrill(level);
    expect(verbs.map(v => v.id).sort()).toEqual(ids.map(String).sort());
    expect(verbs.map(v => v.id)).not.toContain(String(unseen));
    expect(await startedIds('JLPT MAX덱 어휘', '어휘', 99)).not.toContain(String(suspended));
    expect(new Set(sentences.map(q => q.id)).size).toBe(6);
    expect((await loadDrill(level, new AbortController().signal)).log.parts.size).toBe(0);
    if (!import.meta.env.TODAY_CHROME) return;
    const cards = async () => rows('select id,mod,type,queue,due,ivl,reps,lapses from cards order by id', []);
    const before = [await cards(), await rows('select count() from revlog', [])];
    const { drill } = await nodeImport('../../tests/drill.mjs');
    await drill({ ...getAnkiRpcConfig(), log: async () => [...(await readDrillLog()).parts.values()].flat(),
      stored: async () => ((await host.prefsGet())['jlpt.drill.v1'] as { rows: unknown[] }).rows });
    expect([await cards(), await rows('select count() from revlog', [])]).toEqual(before);
  });

  it.for([
    { first: 10, refresh: false, limit: 50, layout: 'return' },
    { first: 10, refresh: true, limit: 50, layout: 'shared' },
    { first: 10, refresh: true, limit: 50, layout: 'shared-hide' },
    { first: 10, refresh: true, limit: 50, layout: 'shared-step' },
    { first: 35, refresh: true, limit: 50 },
    { first: 10, refresh: false, limit: 50 },
    { first: 10, refresh: true, limit: 50 },
    { first: 25, refresh: true, limit: 1, suspend: true },
    { first: 10, refresh: false, limit: 15 },
    ...(import.meta.env.TODAY_CHROME ? [{ first: 10, refresh: false, limit: 50, chrome: true }] : []),
  ])('fills the word quota across deck layouts and hidden NEW %j', { timeout: 30000 }, async (scenario, ctx) => {
    if (!proc) return ctx.skip();
    const { first, refresh, limit } = scenario;
    const layout = 'layout' in scenario ? scenario.layout : undefined;
    const type = await notetypes.addNotetype({
      name: 'JLPT MAX덱 어휘', config: { kind: notetypes.NotetypeKind.KIND_NORMAL },
      fields: [{ name: 'Word', config: {} }],
      templates: [{ name: '어휘', config: { qFormat: '{{Word}}', aFormat: 'A' } }],
    });
    const a = await decks.createSimpleDeck('FirstWords');
    // The screen must put reviews first even where the preset starts with NEW.
    const together = 'chrome' in scenario && engineOrder;
    const review = together ? a : await decks.createSimpleDeck('WordReviews');
    if (together) await setOrder(2);
    const b = await decks.createSimpleDeck('LaterWords');
    ctx.onTestFinished(async () => {
      await decks.removeDecks([review, a, b]);
      if (together) await setOrder(0);
      await notetypes.removeNotetype(type.id);
    });
    for (const did of [a, b]) {
      const deck = await decks.getDeck(did);
      await decks.updateDeck({ ...deck, normal: { ...deck.normal, newLimit: did === a ? 50 : limit } });
    }
    const ids: number[] = [];
    for (let i = 1; i <= 38; i++) {
      const did = i <= 3 ? review : i <= first + 3 || layout?.startsWith('shared') ||
        (layout === 'return' && i > 33) ? a : b;
      const name = i <= 3 ? 'R' + i : 'W' + String(i - 3).padStart(2, '0');
      const level = layout === 'return' ? i <= 13 ? 'N5' : i <= 33 ? 'N4' : 'N3'
        : i <= 3 ? 'N5' : i <= first + 3 ? 'N4' : 'N3';
      const note = await notes.addNote({ notetypeId: type.id, fields: [name], tags: ['jlpt::' + level] }, did);
      const [id] = await notes.cardsOfNote(note.noteId);
      if (i <= 3) await search.updateCards([{ ...await search.getCard(id), ctype: 2, queue: 2, reps: 1, interval: 2, due: 0 }]);
      else ids.push(id);
    }
    async function today() {
      const { today, reviews, progress } = await loadSnapshot(undefined, undefined, DEFAULT_GOAL);
      return checklist({ ...today, reviews: reviews! }, '2027-01-01', DEFAULT_GOAL, { ...DEFAULT_DAILY, words: 25 }, 0, progress);
    }
    if ('chrome' in scenario) {
      await host.prefsSet({ 'jlpt.words': 25 });
      const { studyWords } = await nodeImport('../../tests/today-study.mjs');
      await studyWords({ ...getAnkiRpcConfig(), reviewsFirst });
      expect((await today()).words).toMatchObject({ introduced: 25, done: true });
      return;
    }
    const flow = await make(...studyPlan(await today()).stages);
    expect(flow.goal).toBe(28);
    for (let i = 0; i < 3; i++) await answer(flow, await head(flow));
    const shown = (await head(flow)).card!;
    expect(toNumber(shown.id)).toBe(ids[0]);
    if (layout) {
      const returning = layout === 'return';
      expect(flow.work.stages.map(s => [s.deckId, s.slots])).toEqual(returning ?
        [[a, 10], [b, 15], [a, 0]] : [[a, 10], [a, 15]]);
      const bury = layout === 'shared-hide';
      const lapse = layout === 'shared-step';
      for (let i = 0; i < 25; i++) {
        const entry = await head(flow);
        expect(toNumber(entry.card!.id)).toBe(ids[i + Number(bury && i > 0)]);
        expect(flow.counts.fresh).toBe(25 - i);
        await answer(flow, entry, lapse && i === 9 ? scheduler.Rating.AGAIN : scheduler.Rating.EASY);
        if (!i && !returning) {
          const second = await head(flow);
          await flow.prepareRefresh(2);
          if (bury) await flow.hide(second.card!, false, scheduler.BuryOrSuspendMode.BURY_USER);
          else await flow.refresh(2);
        }
        if (i === 9) {
          const next = await head(flow);
          expect(next.card!.queue).toBe(0);
          expect(flow.counts.learning).toBe(Number(lapse));
          expect(flow.counts.fresh).toBe(15);
          expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
          expect((await head(flow)).card!.id).toEqual(entry.card!.id);
          expect(flow.counts.fresh).toBe(16);
          expect(flow.canRedo(await scheduler.undoStatus())).toBe(true);
          expect(await flow.redo()).toBeTruthy();
          expect((await head(flow)).card!.id).toEqual(next.card!.id);
          await flow.refresh(3);
          expect(flow.counts.learning).toBe(Number(lapse));
        }
      }
      if (lapse) {
        const red = await head(flow);
        expect(flow.stage.course).toBe('words');
        expect(toNumber(red.card!.id)).toBe(ids[9]);
        await answer(flow, red);
      }
      expect(await head(flow)).toBeUndefined();
      expect((await today()).words).toMatchObject({ introduced: 25, done: true });
      return;
    }
    expect(flow.stage).toMatchObject({ slots: Math.min(first, 25), stock: { remaining: first } });
    // The initially unused deck must survive a completed refresh as well.
    if (first === 25) await flow.refresh(2);
    if (refresh) await flow.prepareRefresh(3);
    const mode = 'suspend' in scenario ? scheduler.BuryOrSuspendMode.SUSPEND : scheduler.BuryOrSuspendMode.BURY_USER;
    await flow.hide(shown, false, mode);
    const total = Math.min(25, first - 1 + limit);
    for (let i = 1; i <= total; i++) {
      const next = await head(flow);
      expect(next.card!.queue).toBe(0);
      expect(toNumber(next.card!.id)).toBe(ids[i]);
      expect(flow.counts.fresh).toBe(total - i + 1);
      expect(flow.goal - flow.counts.total).toBe(3 + i - 1);
      await answer(flow, next);
    }
    expect(await head(flow)).toBeUndefined();
    const back = await today();
    expect(back.words).toMatchObject({ introduced: total, remaining: 25 - total, done: total === 25 });
    expect(studyPlan(back).stages).toEqual([]);
  });

  it('settles the daily quota successfully in a words and grammar collection without kanji', async ctx => {
    if (!proc) return ctx.skip();
    await seedJlpt();
    const clock = await timing();
    const day = studyDayKey(new Date(clock.start), new Date(clock.start).getHours());
    const tree = await decks.deckTree();
    expect((await loadToday('N2', tree)).words.target?.newCount).toBeGreaterThan(0);
    const quota = optionalRead(s => dailyKanji(tree, day, clock, 'N2', s));
    await quota.load();
    expect(quota.get()).toEqual({ pending: false, failed: false, value: undefined });
  });

  for (const rate of [scheduler.Rating.AGAIN, scheduler.Rating.EASY]) {
    it(`counts two reviews once across a ready quiet snapshot and grade ${rate}`, async ctx => {
      if (!proc) return ctx.skip();
      const { review, ids } = await coreDeck('QuietGrade' + rate, 2, 2);
      const flow = await make(review);
      const first = await head(flow);
      await flow.prepareRefresh(2);
      expect(flow.counts.total).toBe(2);
      const states = await checkedStates(first.card!, () => 2);
      await answer(flow, { ...first, states }, rate);
      const second = await head(flow);
      expect(second.card!.id).not.toEqual(first.card!.id);
      expect(second.card!.queue).toBe(2);
      const red = Number(rate === scheduler.Rating.AGAIN);
      const verify = async () => {
        expect(flow.stage.greens).toBe(1);
        expect(flow.stage.greens).toBe((await flow.fetch()).reviewCount);
        expect(flow.stage.reds.size).toBe(red);
        expect(flow.counts.total).toBe(1 + red);
        expect(flow.goal).toBe(2);
        const cards = await Promise.all(ids.map(id => search.getCard(id)));
        expect(cards.filter(c => c.queue === 1)).toHaveLength(red);
      };
      await verify();
      await flow.refresh(2);
      await verify();
      await answer(flow, second);
      if (red) await answer(flow, await head(flow));
      expect(await head(flow)).toBeUndefined();
    });
  }

  it('mixes steps by due time, drains each origin separately and replays each boundary', async ctx => {
    if (!proc) return ctx.skip();
    const { deckId, review } = await coreDeck('OriginSteps', 6, 6);
    const fresh = await coreDeck('NewSteps', 3);
    ctx.onTestFinished(async () => { await decks.removeDecks([deckId, fresh.deckId]); });
    const flow = await make(review, stage(fresh.deckId, 3));
    const state = (entry: Awaited<ReturnType<typeof head>>) =>
      [entry?.card?.id, entry?.card?.queue, flow.stage?.course, flow.counts];
    async function cycle(entry: Awaited<ReturnType<typeof head>>, rating = scheduler.Rating.EASY) {
      const before = state(entry);
      await answer(flow, entry, rating);
      const next = await head(flow);
      const after = state(next);
      expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
      expect(state(await head(flow))).toEqual(before);
      expect(await flow.redo()).toBeTruthy();
      const again = await head(flow);
      expect(state(again)).toEqual(after);
      return again;
    }
    let entry = await head(flow);
    for (const review of [true, false]) {
      const course = review ? 'review' : 'words';
      const queue = review ? 2 : 0;
      expect(flow.stage.course).toBe(course);
      const first = entry.card!;
      expect(first.queue).toBe(queue);
      entry = await cycle(entry, scheduler.Rating.AGAIN);
      expect(entry.card!.queue).toBe(queue);
      expect(flow.counts).toMatchObject({ learning: 1, reviews: review ? 5 : 0, fresh: review ? 3 : 2 });
      await flow.refresh(flow.version + 1);
      expect(flow.stage.course).toBe(course);
      const due = (await search.getCard(first.id!)).due;
      const counts = flow.counts;
      await answer(flow, entry);
      const beforeDue = flow.counts;
      expect(beforeDue.total).toBe(counts.total - 1);
      const clock = vi.spyOn(Date, 'now').mockReturnValue((due + 1) * 1000);
      try {
        expect(flow.counts).toEqual(beforeDue);
        entry = await head(flow);
        expect(entry.card!.id).toEqual(first.id);
        expect(entry.card!.queue).toBe(1);
      } finally { clock.mockRestore(); }
      entry = await cycle(entry, scheduler.Rating.AGAIN);
      expect(entry.card!.queue).toBe(queue);
      while (review && flow.stage.greens > 1) entry = await cycle(entry);
      const last = entry.card!.id;
      entry = await cycle(entry, scheduler.Rating.AGAIN);
      expect(flow.stage.course).toBe(course);
      expect(flow.counts).toMatchObject({ learning: 2, reviews: 0, fresh: review ? 3 : 0 });
      expect(entry.card!.id).toEqual(first.id);
      entry = await cycle(entry, scheduler.Rating.AGAIN);
      expect(entry.card!.id).toEqual(last);
      entry = await cycle(entry);
      expect(flow.counts.learning).toBe(1);
      expect(entry.card!.id).toEqual(first.id);
      entry = await cycle(entry);
      expect(flow.counts.learning).toBe(0);
    }
    expect(entry).toBeUndefined();
    expect(flow.counts.total).toBe(0);
  });

  it('skips the just-failed queue head for a later red and repeats only the last card', async ctx => {
    if (!proc) return ctx.skip();
    const prefs = await tools.getPreferences();
    ctx.onTestFinished(async () => { await tools.setPreferences(prefs); });
    await tools.setPreferences({ ...prefs, scheduling: { ...prefs.scheduling, learnAheadSecs: 120 } });
    const deckId = await newLearningDeck('LastTwoSteps', 2);
    ctx.onTestFinished(async () => { await decks.removeDecks([deckId]); });
    const flow = await make(stage(deckId, 2));
    const first = await head(flow);
    await answer(flow, first, scheduler.Rating.GOOD);
    const second = await head(flow);
    await answer(flow, second, scheduler.Rating.AGAIN);
    const queue = await flow.fetch();
    expect(queue.cards[0].card!.id).toEqual(second.card!.id);
    const other = (await flow.next(queue)).cards[0];
    expect(other.card!.id).toEqual(first.card!.id);
    expect(flow.counts.learning).toBe(2);
    await answer(flow, other);
    for (const rating of [scheduler.Rating.AGAIN, scheduler.Rating.EASY]) {
      const last = await head(flow);
      expect(last.card!.id).toEqual(second.card!.id);
      expect(flow.counts.learning).toBe(1);
      await answer(flow, last, rating);
    }
    expect(await head(flow)).toBeUndefined();
  });

  it('waits for a carried step while greens remain, then interleaves on the real clock', async ctx => {
    if (!proc) return ctx.skip();
    const { deckId, review, ids } = await coreDeck('CarryOver', 4, 3);
    ctx.onTestFinished(async () => { await decks.removeDecks([deckId]); });
    const due = Math.floor(Date.now() / 1000) + 2;
    const id = ids[3];
    await search.updateCards([{ ...await search.getCard(id), queue: 1, ctype: 1, due, reps: 1, remainingSteps: 1001 }]);
    const flow = await make({ ...review, reds: new Map([[id, due]]) });
    const green = await head(flow);
    expect(green.card!.queue).toBe(2);
    const before = flow.counts;
    await new Promise(resolve => setTimeout(resolve, due * 1000 + 100 - Date.now()));
    expect(flow.counts).toEqual(before);
    await answer(flow, green);
    const carried = await head(flow);
    expect(toNumber(carried.card!.id)).toBe(id);
    expect(flow.counts).toMatchObject({ reviews: 2, learning: 1 });
    await answer(flow, carried);
    for (let i = 0; i < 2; i++) await answer(flow, await head(flow));
    expect(await head(flow)).toBeUndefined();
  });

  it('keeps both origins in one mixed deck separate across refresh, Undo and Redo', async ctx => {
    if (!proc || engineOrder) return ctx.skip();
    const { deckId } = await coreDeck('TwoOrigins', 3, 1);
    ctx.onTestFinished(async () => { await decks.removeDecks([deckId]); });
    const flow = await make(stage(deckId, 2));
    const fresh = await head(flow);
    expect(fresh.card!.queue).toBe(0);
    await answer(flow, fresh, scheduler.Rating.AGAIN);
    const exposed = await head(flow);
    expect(exposed.card!.queue).toBe(2);
    expect(flow.stage.course).toBe('review');
    await answer(flow, exposed, scheduler.Rating.AGAIN);
    await flow.refresh(2);
    const review = await head(flow);
    expect(review.card!.id).toEqual(exposed.card!.id);
    expect(flow.stage.course).toBe('review');
    expect(flow.counts).toMatchObject({ learning: 2, fresh: 1, reviews: 0 });
    await answer(flow, review);
    const second = await head(flow);
    expect(second.card!.queue).toBe(0);
    expect(flow.stage.course).toBe('words');
    expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
    expect((await head(flow)).card!.id).toEqual(review.card!.id);
    expect(flow.counts.learning).toBe(2);
    expect(await flow.redo()).toBeTruthy();
    expect((await head(flow)).card!.id).toEqual(second.card!.id);
    expect(flow.counts.learning).toBe(1);
    await answer(flow, second);
    const red = await head(flow);
    expect(red.card!.id).toEqual(fresh.card!.id);
    expect(flow.stage.course).toBe('words');
    await answer(flow, red);
    expect(await head(flow)).toBeUndefined();
  });

  it('keeps the new origin when a refresh moves a step to a different physical deck', async ctx => {
    if (!proc) return ctx.skip();
    const a = await coreDeck('BeforeMove', 1);
    const b = await coreDeck('AfterMove', 0);
    ctx.onTestFinished(async () => { await decks.removeDecks([a.deckId, b.deckId]); });
    const flow = await make(stage(a.deckId));
    const fresh = await head(flow);
    await answer(flow, fresh, scheduler.Rating.AGAIN);
    await search.setDeck(a.ids, b.deckId);
    await flow.refresh(2);
    const red = await head(flow);
    expect(flow.stage.course).toBe('words');
    expect(red.card!.id).toEqual(fresh.card!.id);
    expect(toNumber(red.card!.deckId)).toBe(b.deckId);
    expect(flow.counts).toMatchObject({ learning: 1, reviews: 0, fresh: 0 });
    await answer(flow, red);
    expect(await head(flow)).toBeUndefined();
  });

  it('spends one slot per introduction across consecutive ready snapshots with spare stock', async ctx => {
    if (!proc) return ctx.skip();
    const { deckId } = await coreDeck('QuietStock', 6);
    const flow = await make({ ...stage(deckId, 3), course: 'kanji', stock: { remaining: 6 } });
    for (const remaining of [2, 1]) {
      const entry = await head(flow);
      await flow.prepareRefresh(4 - remaining);
      await answer(flow, entry);
      expect(toNumber((await head(flow)).card!.deckId)).toBe(deckId);
      expect(flow.counts.fresh).toBe(remaining);
      await flow.refresh(4 - remaining);
      expect(flow.stage.slots).toBe(remaining);
      expect(flow.stage.stock?.remaining).toBe(remaining + 3);
    }
  });

  it('uses no per-card SQL even when several grades overtake the same quiet refresh', async ctx => {
    if (!proc) return ctx.skip();
    const { review } = await coreDeck('QuietBurst', 6, 6);
    const flow = await make(review);
    const first = await head(flow);
    await flow.prepareRefresh(2);
    await answer(flow, first);
    await answer(flow, await head(flow));
    const fetch = vi.spyOn(globalThis, 'fetch');
    try {
      for (let remaining = 4; remaining > 0; remaining--) {
        const entry = await head(flow);
        expect(flow.counts.total).toBe(remaining);
        await answer(flow, entry);
      }
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith('runDbCommand'))).toBe(false);
    } finally { fetch.mockRestore(); }
    expect(await head(flow)).toBeUndefined();
    expect(flow.version).toBe(2);
  });

  for (const green of [false, true]) it(`restores exact A before B after a quiet snapshot, green=${green}`, async ctx => {
    if (!proc) return ctx.skip();
    const { deckId, ids: [id], review } = await coreDeck('QuietA' + green, 1, Number(green));
    const b = await newLearningDeck('QuietB' + green, 1);
    const flow = await make(green ? review : { ...stage(deckId), course: 'kanji' }, stage(b));
    const first = await head(flow);
    expect(toNumber(first.card!.id)).toBe(id);
    await answer(flow, first);
    const second = await head(flow);
    expect(toNumber(second.card!.deckId)).toBe(b);
    await flow.prepareRefresh(2);
    expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
    expect((await search.getCard(id)).queue).toBe(green ? 2 : 0);
    expect((await head(flow)).card!.id).toEqual(first.card!.id);
    expect(flow.counts).toMatchObject({ total: 2, fresh: green ? 1 : 2, reviews: Number(green) });
    expect(flow.canRedo(await scheduler.undoStatus())).toBe(true);
    await flow.prepareRefresh(3);
    expect(await flow.redo()).toBeTruthy();
    expect((await head(flow)).card!.id).toEqual(second.card!.id);
    expect(flow.counts.total).toBe(1);
    expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
    const restored = await head(flow);
    expect(toNumber(restored.card!.id)).toBe(id);
    await answer(flow, restored);
    await answer(flow, await head(flow));
    expect(await head(flow)).toBeUndefined();
    expect((await search.getCard(id)).queue).toBe(2);
  });

  it('waits for a delayed synced red before announcing the review to new transition', async ctx => {
    if (!proc) return ctx.skip();
    const { review, ids: [id, other] } = await coreDeck('BoundaryA', 2, 1);
    const b = await newLearningDeck('BoundaryB', 2);
    const flow = await make(review, stage(b, 2));
    const shown = await head(flow);
    expect(toNumber(shown.card!.id)).toBe(id);
    const due = Math.floor(Date.now() / 1000) + 3000;
    await search.updateCards([{ ...await search.getCard(other), queue: 1, ctype: 1, due, reps: 1, remainingSteps: 1001 }]);
    const tree = await decks.deckTree();
    let release!: () => void;
    const held = new Promise<decks.DeckTreeNode>(resolve => { release = () => resolve(tree); });
    const read = vi.spyOn(decks, 'deckTree').mockReturnValue(held);
    const reconcile = vi.spyOn(flow, 'refresh');
    try {
      flow.prepareRefresh(2);
      await answer(flow, { ...shown, states: await checkedStates(shown.card!, () => 2) });
      const next = head(flow);
      // A real empty queue forces the boundary while the tree is still held.
      await vi.waitFor(() => expect(reconcile).toHaveBeenCalledWith(2));
      expect(flow.stage.course).toBe('review');
      expect(flow.notice).toBe(false);
      release();
      const red = await next;
      expect(flow.stage.course).toBe('review');
      expect(flow.notice).toBe(false);
      expect(toNumber(red.card!.id)).toBe(other);
      expect(red.card!.queue).toBe(1);
      await answer(flow, red);
      const fresh = await head(flow);
      expect(toNumber(fresh.card!.deckId)).toBe(b);
      expect(fresh.card!.queue).toBe(0);
      expect(flow.notice).toBe(true);
    } finally { release(); read.mockRestore(); reconcile.mockRestore(); }
  });

  it('replays two cycles of three grades including a learning step across three decks', async ctx => {
    if (!proc) return ctx.skip();
    const a = await newLearningDeck('CycleA', 1);
    const b = await newLearningDeck('CycleB', 1);
    const c = await newLearningDeck('CycleC', 1);
    const flow = await make(stage(a), stage(b), stage(c));
    const states = [[a, 0, 3], [a, 1, 3], [b, 0, 2], [c, 0, 1]];
    for (const rate of [scheduler.Rating.GOOD, scheduler.Rating.EASY, scheduler.Rating.EASY]) {
      const entry = await head(flow);
      const step = await answer(flow, entry, rate);
      flow.progress.record(toNumber(entry.card!.id), true, step);
    }
    expect(toNumber((await head(flow)).card!.deckId)).toBe(c);
    for (let cycle = 0; cycle < 2; cycle++) {
      for (const action of ['undo', 'redo'] as const) {
        for (const index of action === 'undo' ? [2, 1, 0] : [1, 2, 3]) {
          const change = action === 'undo' ? await flow.undo(await scheduler.undoStatus()) : await flow.redo();
          expect(change).toBeTruthy();
          flow.progress[action](change!.counter, change!.newStatus!.lastStep!);
          const current = (await head(flow)).card!;
          expect([toNumber(current.deckId), current.queue, flow.counts.total]).toEqual(states[index]);
          expect((await search.getCard(current.id!)).queue).toBe(current.queue);
          expect(flow.progress.stats().answered).toBe(index);
        }
      }
    }
  });

  for (const learning of [true, false]) it(`rejects a flag raced into grade status, learning=${learning}`, async ctx => {
    if (!proc) return ctx.skip();
    const prefs = await tools.getPreferences();
    try {
      await tools.setPreferences({ ...prefs, scheduling: { ...prefs.scheduling, learnAheadSecs: 0 } });
      const { deckId } = await coreDeck('FlagRace' + learning, learning ? 1 : 2);
      const b = await newLearningDeck('FlagNext' + learning, 1);
      const flow = await make({ ...stage(deckId), course: 'kanji', stock: { remaining: learning ? 1 : 2 } },
        ...(learning ? [] : [stage(b)]));
      const entry = await head(flow);
      const id = entry.card!.id!;
      await scheduler.answerCard(id, entry.states!, learning ? scheduler.Rating.GOOD : scheduler.Rating.EASY, 300);
      const answerStatus = await scheduler.undoStatus();
      await scheduler.setFlag([id], 3);
      const raced = await scheduler.undoStatus();
      expect(raced.undo).not.toBe(answerStatus.undo);
      expect(flow.record(entry.card!, learning ? await search.getCard(id) : undefined, raced)).toBeUndefined();
      const shown = await head(flow);
      expect(await flow.undo(await scheduler.undoStatus())).toBeUndefined();
      const next = await head(flow);
      expect(next.card!.id).toEqual(shown.card!.id);
      expect(flow.counts.total).toBe(1);
      expect((await search.getCard(id)).flags & 7).toBe(3);
      if (learning) {
        expect(next.card!.id).toEqual(id);
        expect(next.card!.queue).toBe(1);
        expect((await search.getCard(id)).queue).toBe(1);
        expect(flow.counts.learning).toBe(1);
      } else {
        expect(toNumber(next.card!.deckId)).toBe(b);
        expect((await search.getCard(id)).queue).toBe(2);
      }
      await answer(flow, next);
      expect(await head(flow)).toBeUndefined();
    } finally { await tools.setPreferences(prefs); }
  });

  it('refuses a counter gap even if the newer operation is another answer', async ctx => {
    if (!proc) return ctx.skip();
    const flow = await make(stage(await newLearningDeck('TwoAnswers', 2), 2));
    const first = await head(flow);
    await scheduler.answerCard(first.card!.id!, first.states!, scheduler.Rating.EASY, 300);
    const second = (await scheduler.getQueuedCards()).cards[0];
    await scheduler.answerCard(second.card!.id!, second.states!, scheduler.Rating.EASY, 300);
    const raced = await scheduler.undoStatus();
    expect(flow.record(first.card!, undefined, raced)).toBeUndefined();
    expect(flow.canUndo(raced)).toBe(false);
  });

  for (const mode of [scheduler.BuryOrSuspendMode.BURY_USER, scheduler.BuryOrSuspendMode.SUSPEND]) {
    it(`updates two greens plus another deck immediately after hiding a card, mode=${mode}`, async ctx => {
      if (!proc) return ctx.skip();
      const a = await coreDeck('EditA' + mode, 2, 2);
      const b = await coreDeck('EditB' + mode, 1, 1);
      ctx.onTestFinished(async () => { await decks.removeDecks([a.deckId, b.deckId]); });
      const flow = await make(a.review, b.review);
      const shown = (await head(flow)).card!;
      expect(flow.counts.reviews).toBe(3);
      await flow.hide(shown, false, mode);
      const tree = vi.spyOn(decks, 'deckTree');
      try {
        const other = await head(flow);
        expect(other.card!.id).not.toEqual(shown.id);
        expect(toNumber(other.card!.deckId)).toBe(a.deckId);
        expect(flow.counts.reviews).toBe(2);
        const status = await scheduler.undoStatus();
        flow.observeStatus(status);
        expect(flow.canUndo(status)).toBe(false);
        await answer(flow, other);
        expect(toNumber((await head(flow)).card!.deckId)).toBe(b.deckId);
        expect(flow.counts.reviews).toBe(1);
        expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
        expect((await head(flow)).card!.id).toEqual(other.card!.id);
        expect(flow.counts.reviews).toBe(2);
        expect(tree).toHaveBeenCalledOnce();
      } finally { tree.mockRestore(); }
    });

    it(`excludes only available NEW siblings from a quiet stock change, mode=${mode}`, async ctx => {
      if (!proc) return ctx.skip();
      const a = await decks.createSimpleDeck('NoteA' + mode);
      const b = await newLearningDeck('NoteB' + mode, 5);
      const child = await decks.createSimpleDeck('NoteB' + mode + '::Child');
      const c = await newLearningDeck('NoteC' + mode, 2);
      ctx.onTestFinished(async () => { await decks.removeDecks([a, b, c]); });
      const type = await notetypes.addNotetype({
        name: 'New siblings ' + mode, config: { kind: notetypes.NotetypeKind.KIND_NORMAL },
        fields: [{ name: 'Test', config: {} }],
        templates: [0, 1, 2, 3].map(i => ({ name: String(i), config: { qFormat: '{{Test}}' + i, aFormat: 'A' } })),
      });
      const added = await notes.addNote({ notetypeId: type.id, fields: ['S'], tags: [] }, a);
      const [, sibling, buried, limited] = await notes.cardsOfNote(added.noteId);
      await search.setDeck([sibling, buried], child);
      await search.setDeck([limited], c);
      await scheduler.buryOrSuspendCards([buried], [], scheduler.BuryOrSuspendMode.BURY_USER);
      const flow = await make(stage(a), { ...stage(b, 3), stock: { remaining: 6 } }, stage(c, 3));
      const shown = (await head(flow)).card!;
      const [other] = await search.searchCards('deck:NoteB' + mode + ' -deck:NoteB' + mode + '::Child');
      await search.updateCards([{ ...await search.getCard(other), ctype: 2, queue: 2, reps: 1, interval: 1, due: 99999 }]);
      const deck = await decks.getDeck(c);
      await decks.updateDeck({ ...deck, normal: { ...deck.normal, newLimit: 1 } });
      await flow.prepareRefresh(2);
      await flow.hide(shown, true, mode);
      expect(toNumber((await head(flow)).card!.deckId)).toBe(b);
      expect(flow.work.stages).toMatchObject([
        { deckId: b, stock: { remaining: 4 }, slots: 2 }, { deckId: c, stock: { remaining: 2 }, slots: 1 },
      ]);
      await flow.refresh(3);
      expect(flow.counts.fresh).toBe(3);
    });

    it(`does not treat hiding the only card as a grade after switching decks, mode=${mode}`, async ctx => {
      if (!proc) return ctx.skip();
      const a = await newLearningDeck('HideA' + mode, 1);
      const b = await newLearningDeck('HideB' + mode, 1);
      const flow = await make(stage(a), stage(b));
      const shown = (await head(flow)).card!;
      await flow.hide(shown, false, mode);
      expect(toNumber((await head(flow)).card!.deckId)).toBe(b);
      const status = await scheduler.undoStatus();
      expect(flow.canUndo(status)).toBe(false);
      expect(await flow.undo(status)).toBeUndefined();
      expect((await search.getCard(shown.id!)).queue).toBe(mode === scheduler.BuryOrSuspendMode.SUSPEND ? -1 : -3);
    });
  }

  type Shown = NonNullable<scheduler.QueuedCards['cards'][number]['card']>;
  const { BURY_USER, SUSPEND } = scheduler.BuryOrSuspendMode;
  const edits: Record<string, (flow: TodayStudy, card: Shown) => Promise<number | undefined>> = {
    flag: (flow, c) => flow.edit('flag', c, () => scheduler.setFlag([c.id!], 1)),
    star: (flow, c) => flow.edit('star', c, () => search.addNoteTags([c.noteId!], 'marked')),
    bury: (flow, c) => flow.edit('hide', c, () => flow.hide(c, false, BURY_USER)),
    'bury note': (flow, c) => flow.edit('hide', c, () => flow.hide(c, true, BURY_USER)),
    suspend: (flow, c) => flow.edit('hide', c, () => flow.hide(c, false, SUSPEND)),
    'suspend note': (flow, c) => flow.edit('hide', c, () => flow.hide(c, true, SUSPEND)),
    due: (flow, c) => flow.edit('due', c, () => scheduler.setDueDate([c.id!], '3')),
    forget: (flow, c) => flow.edit('forget', c, () => scheduler.forgetCards([c.id!], true)),
    delete: (flow, c) => flow.edit('remove', c, () => notes.removeNotes([c.noteId!])),
  };
  const annotation = (name: string) => name === 'flag' || name === 'star';
  // Only the engine's own order can take back an edit that moves a card.
  const final = (name: string) => !engineOrder && !annotation(name);
  const plan = (flow: TodayStudy) => structuredClone({ goal: flow.goal, blocked: flow.work.blocked,
    stages: flow.work.stages.map(({ course, deckId, slots, greens, reds, stock }) => ({ course, deckId, slots, greens, reds, stock })) });
  // Everything Undo must bring back, apart from the change stamps.
  const stored = async (card: Shown) => ({
    card: await rows('select did,ord,type,queue,due,ivl,factor,reps,lapses,left,odue,odid,flags,data from cards where id=?', [toNumber(card.id)]),
    tags: await rows('select tags from notes where id=?', [toNumber(card.noteId)]),
    log: await rows('select id,ease from revlog where cid=? order by id', [toNumber(card.id)]),
  });
  const undo = async (flow: TodayStudy) => flow.undo(await scheduler.undoStatus());
  const undoable = async (flow: TodayStudy) => flow.canUndo(await scheduler.undoStatus());
  const reps = async (card: Shown) => (await search.getCard(card.id!)).reps;
  async function finish(flow: TodayStudy) {
    const seen: number[] = [];
    for (let entry = await head(flow); entry; entry = await head(flow)) {
      const { card } = entry;
      const before = await reps(card!);
      await answer(flow, entry);
      expect(await reps(card!)).toBe(before + 1);
      seen.push(toNumber(card!.id));
    }
    return seen;
  }

  for (const [name, edit] of Object.entries(edits)) {
    for (const kind of ['green', 'red', 'new'] as const) {
      // Resetting a NEW card changes nothing.
      if (name === 'forget' && kind === 'new') continue;
      it(`takes back ${name} on a ${kind} card, then the grade before it`, async ctx => {
        if (!proc || final(name)) return ctx.skip();
        const a = await coreDeck('Take' + name.replace(' ', '') + kind, 3, kind === 'green' ? 3 : 1);
        const b = await newLearningDeck('TakeNew' + name.replace(' ', '') + kind, 3);
        ctx.onTestFinished(async () => { await decks.removeDecks([a.deckId, b]); });
        const last: Stage = { ...stage(b, 2), stock: { remaining: 3 } };
        const flow = await make(...(kind === 'green' ? [a.review, last] :
          [a.review, { ...stage(a.deckId, 2), course: 'kanji' as const, stock: { remaining: 2 } }, last]));
        let entry = await head(flow);
        await answer(flow, entry, kind === 'red' ? scheduler.Rating.AGAIN : undefined);
        entry = await head(flow);
        while (entry.card!.queue !== { green: 2, red: 1, new: 0 }[kind]) {
          await answer(flow, entry);
          entry = await head(flow);
        }
        const shown = entry.card!;
        const total = flow.counts.total;
        const before = { plan: plan(flow), db: await stored(shown) };

        for (let round = 0; round < 2; round++) {
          const step = await edit(flow, shown);
          expect(step).toBe(flow.undoStep);
          expect(await stored(shown)).not.toEqual(before.db);
          expect(flow.undoKeepsCard).toBe(annotation(name));
          if (annotation(name)) expect(plan(flow)).toEqual(before.plan);
          else {
            const next = await head(flow);
            expect(next.card!.id).not.toEqual(shown.id);
            // A grade given after the edit is taken back first.
            if (round) {
              await answer(flow, next);
              await head(flow);
              expect(await undo(flow)).toBeTruthy();
              expect((await head(flow)).card!.id).toEqual(next.card!.id);
              expect(flow.undoStep).toBe(step);
            }
          }
          expect(await undoable(flow)).toBe(true);
          expect((await undo(flow))!.counter).toBe(step);
          expect(flow.canRedo(await scheduler.undoStatus())).toBe(false);
          if (!annotation(name)) expect((await head(flow)).card!.id).toEqual(shown.id);
          expect(await stored(shown)).toEqual(before.db);
          expect(plan(flow)).toEqual(before.plan);
        }

        // The grade before the edit is next, and comes back with Redo.
        const previous = flow.counts.total;
        expect(await undo(flow)).toBeTruthy();
        const back = (await head(flow)).card!;
        expect(await reps(back)).toBe(back.reps);
        expect(await flow.redo()).toBeTruthy();
        const resumed = await head(flow);
        expect(resumed.card!.id).toEqual(shown.id);
        expect(flow.counts.total).toBe(previous);
        expect(plan(flow)).toEqual(before.plan);

        // The displayed card takes one grade, also with the states it was shown with.
        await answer(flow, annotation(name) ? { ...resumed, states: entry.states } : resumed);
        expect(await reps(shown)).toBe(shown.reps! + 1);
        const seen = await finish(flow);
        expect(new Set(seen).size).toBe(seen.length);
        expect(seen).not.toContain(toNumber(shown.id));
        expect(seen).toHaveLength(total - 1);
        expect(flow.counts.total).toBe(0);
      }, 20000);
    }

    it(`returns to the earlier stage when ${name} emptied it`, async ctx => {
      if (!proc || final(name)) return ctx.skip();
      const a = await coreDeck('Only' + name.replace(' ', ''), 1, 1);
      const b = await newLearningDeck('After' + name.replace(' ', ''), 2);
      ctx.onTestFinished(async () => { await decks.removeDecks([a.deckId, b]); });
      const flow = await make(a.review, stage(b, 2));
      const shown = (await head(flow)).card!;
      const before = { plan: plan(flow), db: await stored(shown) };
      await edit(flow, shown);
      if (!annotation(name)) {
        const next = await head(flow);
        expect(toNumber(next.card!.deckId)).toBe(b);
        expect(flow.stage.course).toBe('words');
        await answer(flow, next);
        await head(flow);
        expect(await undo(flow)).toBeTruthy();
      }
      expect(await undo(flow)).toBeTruthy();
      const back = await head(flow);
      expect(back.card!.id).toEqual(shown.id);
      expect(plan(flow)).toEqual(before.plan);
      expect(await stored(shown)).toEqual(before.db);
      expect(await undoable(flow)).toBe(false);
      await answer(flow, back);
      expect(await finish(flow)).toHaveLength(2);
    }, 20000);

    it(`takes back ${name} while a sync waits, but not once it was merged`, async ctx => {
      if (!proc || final(name)) return ctx.skip();
      const a = await coreDeck('Sync' + name.replace(' ', ''), 5, 4);
      ctx.onTestFinished(async () => { await decks.removeDecks([a.deckId]); });
      const flow = await make(a.review);
      await answer(flow, await head(flow));
      await head(flow);
      await flow.refresh(2);
      const shown = (await head(flow)).card!;
      const db = await stored(shown);
      const left = flow.counts.total;
      expect(await edit(flow, shown)).toBeDefined();
      if (!annotation(name)) await head(flow);
      expect(await flow.quietRefresh(3)).toEqual({ undo: true, redo: false });
      expect(await undo(flow)).toBeTruthy();
      expect((await head(flow)).card!.id).toEqual(shown.id);
      expect(await stored(shown)).toEqual(db);
      await flow.refresh(3);
      expect((await head(flow)).card!.id).toEqual(shown.id);
      expect(flow.counts.total).toBe(left);

      const step = await edit(flow, shown);
      await flow.refresh(4);
      const status = await scheduler.undoStatus();
      const next = await head(flow);
      if (annotation(name)) {
        // Nothing about the plan has to come back, so this stays safe.
        expect((await undo(flow))!.counter).toBe(step);
        expect(await stored(shown)).toEqual(db);
        return;
      }
      expect(flow.undoStep).toBeUndefined();
      expect(await undoable(flow)).toBe(false);
      expect(await undo(flow)).toBeUndefined();
      expect(await scheduler.undoStatus()).toEqual(status);
      // A later grade can still be undone. Undo then stops at the edit.
      await answer(flow, next);
      await head(flow);
      expect(await undo(flow)).toBeTruthy();
      expect((await head(flow)).card!.id).toEqual(next.card!.id);
      expect(await undoable(flow)).toBe(false);
      expect(await finish(flow)).toHaveLength(left - 1);
    }, 20000);
  }

  it('restores slots and shared stock of a hidden NEW note with siblings', async ctx => {
    if (!proc || !engineOrder) return ctx.skip();
    const a = await newLearningDeck('ShareA', 3);
    const b = await newLearningDeck('ShareB', 1);
    ctx.onTestFinished(async () => { await decks.removeDecks([a, b]); });
    const type = await notetypes.addNotetype({
      name: 'Undo siblings', config: { kind: notetypes.NotetypeKind.KIND_NORMAL },
      fields: [{ name: 'Test', config: {} }],
      templates: [0, 1].map(i => ({ name: String(i), config: { qFormat: '{{Test}}' + i, aFormat: 'A' } })),
    });
    const { noteId } = await notes.addNote({ notetypeId: type.id, fields: ['S'], tags: [] }, a);
    const [own, sibling] = await notes.cardsOfNote(noteId);
    await search.setDeck([sibling], b);
    // First in line, while both levels of the deck still have slots.
    await search.updateCards([{ ...await search.getCard(own), due: 0 }]);
    const stock = { remaining: 4 };
    const flow = await make({ ...stage(a, 2), stock }, { ...stage(a, 2), label: 'Y', stock }, { ...stage(b, 2), stock: { remaining: 2 } });
    const entry = await head(flow);
    expect(toNumber(entry.card!.id)).toBe(own);
    const before = plan(flow);
    await flow.edit('hide', entry.card!, () => flow.hide(entry.card!, true, SUSPEND));
    await head(flow);
    expect(flow.counts.total).toBeLessThan(before.stages.reduce((n, s) => n + s.slots, 0));
    expect(await undo(flow)).toBeTruthy();
    const back = await head(flow);
    expect(plan(flow)).toEqual(before);
    const stocks = flow.work.stages.filter(s => s.deckId === a).map(s => s.stock);
    expect(stocks).toHaveLength(2);
    expect(stocks[0]).toBe(stocks[1]);
    await answer(flow, back);
    await finish(flow);
    expect(flow.counts.total).toBe(0);
  });

  it('undoes several edits and grades one by one in order', async ctx => {
    if (!proc || !engineOrder) return ctx.skip();
    const a = await coreDeck('Chain', 5, 5);
    ctx.onTestFinished(async () => { await decks.removeDecks([a.deckId]); });
    const flow = await make(a.review);
    const trail: [Shown, ReturnType<typeof plan>][] = [];
    for (const name of ['star', 'bury', '', 'flag', 'suspend note', 'bury note', '']) {
      const entry = await head(flow);
      trail.push([entry.card!, plan(flow)]);
      if (name) expect(await edits[name](flow, entry.card!)).toBeDefined();
      else await answer(flow, entry);
    }
    await head(flow);
    for (const [card, before] of trail.reverse()) {
      expect(await undo(flow)).toBeTruthy();
      expect((await head(flow)).card!.id).toEqual(card.id);
      expect(plan(flow)).toEqual(before);
    }
    expect(await undo(flow)).toBeUndefined();
    expect(await finish(flow)).toHaveLength(5);
  });

  it('offers no undo for an edit it cannot be certain about', async ctx => {
    if (!proc) return ctx.skip();
    const a = await coreDeck('Unsure', 6, 6);
    ctx.onTestFinished(async () => { await decks.removeDecks([a.deckId]); });
    const flow = await make(a.review);
    let other = 0;
    const elsewhere = () => scheduler.setFlag([a.ids[5]], ++other);
    const start = async () => {
      await answer(flow, await head(flow));
      const { card } = await head(flow);
      expect(await undoable(flow)).toBe(true);
      return card!;
    };
    const blocked = async () => {
      const status = await scheduler.undoStatus();
      expect(flow.undoStep).toBeUndefined();
      expect(flow.canUndo(status)).toBe(false);
      expect(await undo(flow)).toBeUndefined();
      expect(await scheduler.undoStatus()).toEqual(status);
    };
    // Something else wrote as well.
    let card = await start();
    expect(await flow.edit('flag', card, async () => { await scheduler.setFlag([card.id!], 1); return elsewhere(); })).toBeUndefined();
    await blocked();
    // Something else wrote instead.
    card = await start();
    expect(await flow.edit('star', card, elsewhere)).toBeUndefined();
    await blocked();
    // The response was lost although the edit was stored.
    card = await start();
    await expect(flow.edit('flag', card, async () => {
      await scheduler.setFlag([card.id!], 3);
      throw new TypeError('Failed to fetch');
    })).rejects.toThrow('Failed to fetch');
    await blocked();
    // Refused before anything was stored: the grade can still be undone.
    card = await start();
    await expect(flow.edit('due', card, async () => { throw Error('refused'); })).rejects.toThrow('refused');
    expect(await undoable(flow)).toBe(true);
    // Someone wrote after the edit.
    expect(await edits.flag(flow, card)).toBeDefined();
    await elsewhere();
    expect(flow.canUndo(await scheduler.undoStatus())).toBe(false);
    expect(await undo(flow)).toBeUndefined();
  });

  it('keeps the meaning of Undo when a tap changes nothing', async ctx => {
    if (!proc || !engineOrder) return ctx.skip();
    const a = await coreDeck('NoChange', 5, 5);
    ctx.onTestFinished(async () => { await decks.removeDecks([a.deckId]); });
    const flow = await make(a.review);
    const flag = (card: Shown, value: number) => flow.edit('flag', card, () => scheduler.setFlag([card.id!], value));
    const unstar = (card: Shown) => flow.edit('star', card, () => search.removeNoteTags([card.noteId!], 'marked'));
    const flags = async (card: Shown) => (await search.getCard(card.id!)).flags;

    // Right after a grade that grade stays next.
    const first = (await head(flow)).card!;
    const graded = await answer(flow, await head(flow));
    const card = (await head(flow)).card!;
    expect(await flag(card, 0)).toBeUndefined();
    expect(await unstar(card)).toBeUndefined();
    expect(flow.undoStep).toBe(graded);
    expect(await undoable(flow)).toBe(true);

    // Red, none, none: one Undo brings back red, the next one no flag.
    const red = await flag(card, 1);
    const none = await flag(card, 0);
    expect(await flag(card, 0)).toBeUndefined();
    expect(flow.undoStep).toBe(none);
    expect((await undo(flow))!.counter).toBe(none);
    expect(await flags(card)).toBe(1);
    expect((await undo(flow))!.counter).toBe(red);
    expect(await flags(card)).toBe(0);

    // The same on a later card, whose own flag was never set.
    const kept = await flag(card, 2);
    expect(await edits.bury(flow, card)).toBeDefined();
    const next = (await head(flow)).card!;
    const hidden = flow.undoStep;
    expect(await flag(next, 0)).toBeUndefined();
    expect(flow.undoStep).toBe(hidden);
    expect(await flags(card)).toBe(2);

    // Hiding, moving or deleting what is already gone.
    const gone = [999];
    for (const [kind, run] of [
      ['hide', () => scheduler.buryOrSuspendCards([card.id!], [], BURY_USER)],
      ['due', () => scheduler.setDueDate(gone, '3')],
      ['forget', () => scheduler.forgetCards(gone, true)],
      ['remove', () => notes.removeNotes(gone)],
    ] as const) {
      expect(await flow.edit(kind, next, run)).toBeUndefined();
      expect(flow.undoStep).toBe(hidden);
      expect(await undoable(flow)).toBe(true);
    }
    expect((await head(flow)).card!.id).toEqual(next.id);
    expect(flow.counts.total).toBe(3);
    expect((await undo(flow))!.counter).toBe(hidden);
    expect((await head(flow)).card!.id).toEqual(card.id);
    expect((await undo(flow))!.counter).toBe(kept);
    expect((await undo(flow))!.counter).toBe(graded);
    expect((await head(flow)).card!.id).toEqual(first.id);

    // A star whose response was lost, then tapped again.
    const { card: lost } = await head(flow);
    await answer(flow, await head(flow));
    await head(flow);
    await expect(flow.edit('star', lost!, async () => {
      await search.addNoteTags([lost!.noteId!], 'marked');
      throw new TypeError('Failed to fetch');
    })).rejects.toThrow('Failed to fetch');
    expect(await edits.star(flow, lost!)).toBeUndefined();
    expect(flow.undoStep).toBeUndefined();
    expect(await undoable(flow)).toBe(false);
    expect(await undo(flow)).toBeUndefined();

    // The same for a deleted note. It is counted out once.
    const { card: last } = await head(flow);
    const left = flow.counts.total;
    await expect(flow.edit('remove', last!, async () => {
      await notes.removeNotes([last!.noteId!]);
      throw new TypeError('Failed to fetch');
    })).rejects.toThrow('Failed to fetch');
    expect(await edits.delete(flow, last!)).toBeUndefined();
    await head(flow);
    expect(flow.counts.total).toBe(left - 1);
    expect(await finish(flow)).toHaveLength(left - 1);
  });

  it('keeps one stock between levels after taking back a hide and the grade before it', async ctx => {
    if (!proc || !engineOrder) return ctx.skip();
    const a = await newLearningDeck('OneStock', 4);
    ctx.onTestFinished(async () => { await decks.removeDecks([a]); });
    const stock = { remaining: 4 };
    const flow = await make({ ...stage(a, 1), course: 'kanji', stock }, { ...stage(a, 3), stock });
    await answer(flow, await head(flow));
    const { card } = await head(flow);
    expect(flow.work.stages).toHaveLength(1);
    await edits.bury(flow, card!);
    await head(flow);
    expect(await undo(flow)).toBeTruthy();
    await head(flow);
    expect(await undo(flow)).toBeTruthy();
    await head(flow);
    expect(flow.work.stages.map(s => [s.course, s.slots])).toEqual([['kanji', 1], ['words', 3]]);
    for (const s of flow.work.stages) expect(s.stock).toBe(stock);
    expect(stock.remaining).toBe(4);
    expect(await finish(flow)).toHaveLength(4);
  });

  for (const name of ['due', 'forget', 'delete']) {
    it(`counts the reviews left right after ${name}`, async ctx => {
      if (!proc || final(name)) return ctx.skip();
      const a = await coreDeck('Left' + name, 4, 4);
      ctx.onTestFinished(async () => { await decks.removeDecks([a.deckId]); });
      const flow = await make(a.review);
      for (let left = 4; left; left--) {
        const { card } = await head(flow);
        expect(flow.counts.total).toBe(left);
        expect(await edits[name](flow, card!)).toBeDefined();
        await head(flow);
        expect(flow.counts.total).toBe(left - 1);
        expect(await undo(flow)).toBeTruthy();
        expect((await head(flow)).card!.id).toEqual(card!.id);
        expect(flow.counts.total).toBe(left);
        await edits[name](flow, card!);
      }
      expect((await flow.next()).cards).toHaveLength(0);
      expect(flow.counts.total).toBe(0);
    });
  }

  it('counts a step or a NEW card moved to today as one review', async ctx => {
    if (!proc || !engineOrder) return ctx.skip();
    const a = await coreDeck('MovedToday', 6, 3);
    ctx.onTestFinished(async () => { await decks.removeDecks([a.deckId]); });
    const flow = await make(a.review, { ...stage(a.deckId, 3), course: 'kanji' });
    const today = (card: Shown) => flow.edit('due', card, () => scheduler.setDueDate([card.id!], '0'));
    // A red, with other reviews left.
    const { card: red } = await head(flow);
    await answer(flow, await head(flow), scheduler.Rating.AGAIN);
    await head(flow);
    await search.updateCards([{ ...await search.getCard(red!.id!), due: Math.floor(Date.now() / 1000) - 5 }]);
    flow.observeStatus(await scheduler.undoStatus());
    const due = (await search.getCard(red!.id!));
    expect(due.queue).toBe(1);
    expect(flow.counts).toMatchObject({ reviews: 2, learning: 1, fresh: 3 });
    expect(await today(due)).toBeDefined();
    expect(flow.counts).toMatchObject({ reviews: 3, learning: 0, fresh: 3 });
    await head(flow);
    expect(flow.counts).toMatchObject({ reviews: 3, learning: 0, fresh: 3 });
    let entry = await head(flow);
    while (entry.card!.queue === 2) { await answer(flow, entry); entry = await head(flow); }
    // A NEW card.
    expect(flow.counts).toMatchObject({ reviews: 0, learning: 0, fresh: 3 });
    const before = plan(flow);
    expect(await today(entry.card!)).toBeDefined();
    const moved = await head(flow);
    expect(moved.card!.id).toEqual(entry.card!.id);
    expect(moved.card!.queue).toBe(2);
    expect(flow.counts).toMatchObject({ reviews: 1, learning: 0, fresh: 2 });
    expect(await undo(flow)).toBeTruthy();
    await head(flow);
    expect(plan(flow)).toEqual(before);
    await today(entry.card!);
    await head(flow);
    expect(await finish(flow)).toHaveLength(3);
    expect(flow.counts.total).toBe(0);
  });

  // Grades, edits, taps that change nothing, Undo, Redo, sync and other
  // writers in any order, against a plain list of what Undo has to restore.
  for (const seed of [6004, 6010, 6022, 6037, 6043, 6074, 6101, 6118, 6120, 6133]) {
    it(`survives a random session, seed=${seed}`, async ctx => {
      if (!proc || !engineOrder) return ctx.skip();
      let x = seed;
      const random = (n: number) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return (x >>> 8) % n; };
      const a = await coreDeck('RandomA' + seed, 6, 3);
      const b = await coreDeck('RandomB' + seed, 3, 1);
      const both = [a.deckId, b.deckId];
      ctx.onTestFinished(async () => { await decks.removeDecks(both); });
      const stock = { remaining: 3 };
      const flow = await make(a.review, b.review,
        { ...stage(a.deckId, 1), course: 'kanji', stock }, { ...stage(a.deckId, 2), stock },
        { ...stage(b.deckId, 2), course: 'grammar' });
      const where = `did in (${both.join(',')})`;
      const everything = async () => ({
        cards: await rows(`select id,did,queue,type,due,ivl,factor,reps,lapses,left,flags,data from cards where ${where} order by id`, []),
        tags: await rows(`select id,tags from notes where id in (select nid from cards where ${where}) order by id`, []),
        log: await rows(`select id,cid,ease from revlog where cid in (${[...a.ids, ...b.ids].join(',')}) order by id`, []),
      });
      type State = { id: number; db: unknown; plan: ReturnType<typeof plan>; epoch: number; moves: boolean };
      const epoch = () => (flow as unknown as { epoch: number }).epoch;
      const state = async (card: Shown, moves = false): Promise<State> =>
        ({ id: toNumber(card.id), db: await everything(), plan: plan(flow), epoch: epoch(), moves });
      let done: State[] = [], version = 1;
      let entry = await head(flow);
      const trace: string[] = [];
      const show = async () => {
        entry = await head(flow);
        flow.observeStatus(await scheduler.undoStatus());
        const queues = await rows<[number, number]>(`select queue,count(*) from cards where ${where} and queue>=0
          and (queue!=2 or due<=${(await timing()).today}) group by queue`, []);
        const count = (queue: number) => queues.find(([q]) => q === queue)?.[1] ?? 0;
        expect(flow.counts).toMatchObject({ reviews: count(2), learning: count(1), fresh: count(0) });
        // Both levels of the first deck draw on one stock.
        for (const s of flow.work.stages) if (s.deckId === a.deckId && s.course !== 'review') expect(s.stock).toBe(stock);
      };
      const shift = () => { if (done.length > 30) done.shift(); };
      try {
        for (let i = 0; i < 45; i++) {
          const roll = random(100);
          const offered = await undoable(flow);
          const top = done.at(-1);
          expect(offered).toBe(!!top && (!top.moves || top.epoch === epoch()));
          if (roll < 30 || !entry) {
            trace.push('undo');
            const keeps = flow.undoKeepsCard;
            expect(!!await undo(flow)).toBe(offered);
            if (!offered) { if (!entry) break; continue; }
            done.pop();
            expect(await everything()).toEqual(top!.db);
            if (!keeps) {
              await show();
              expect(toNumber(entry.card!.id)).toBe(top!.id);
              // A finished stage may be gone already.
              const open = ({ stages, ...rest }: State['plan']) =>
                ({ ...rest, stages: stages.filter(s => s.slots + s.greens + s.reds.size) });
              if (top!.epoch === epoch()) expect(open(plan(flow))).toEqual(open(top!.plan));
            }
          } else if (roll < 35) {
            const before = flow.canRedo(await scheduler.undoStatus()) && await state(entry.card!);
            if (!before) continue;
            trace.push('redo');
            expect(await flow.redo()).toBeTruthy();
            done.push(before);
            await show();
          } else if (roll < 60) {
            const { card } = entry;
            // Resetting a NEW card changes nothing that is compared here.
            const names = [...Object.keys(edits).filter(n => n !== 'forget'), 'today'];
            const name = names[random(names.length)], value = random(3);
            const before = await state(card!, !annotation(name));
            trace.push(name);
            const step = name === 'flag' ? await flow.edit('flag', card!, () => scheduler.setFlag([card!.id!], value))
              : name === 'today' ? await flow.edit('due', card!, () => scheduler.setDueDate([card!.id!], '0'))
              : name === 'star' && value ? await flow.edit('star', card!, () => search.removeNoteTags([card!.noteId!], 'marked'))
              : await edits[name](flow, card!);
            const same = name !== 'today' && JSON.stringify(await everything()) === JSON.stringify(before.db);
            expect(step === undefined).toBe(same);
            if (!same) { done.push(before); shift(); }
            if (!annotation(name)) await show();
          } else if (roll < 65) {
            trace.push('elsewhere');
            await setConfigJson('randomSession', x);
            done = [];
            flow.observeStatus(await scheduler.undoStatus());
          } else if (roll < 72) {
            trace.push('sync');
            await flow.quietRefresh(++version);
          } else {
            trace.push('grade');
            const { card } = entry;
            const before = await state(card!);
            const rate = [scheduler.Rating.AGAIN, scheduler.Rating.GOOD, scheduler.Rating.EASY][random(3)];
            entry = { ...entry, states: await scheduler.getSchedulingStates(card!.id!) };
            expect(await answer(flow, entry, rate)).toBeDefined();
            done.push(before); shift();
            await show();
          }
        }
        for (let left = 100; entry && left; left--) {
          await answer(flow, entry);
          await show();
        }
        expect(entry).toBeUndefined();
        expect(flow.counts.total).toBe(0);
      } catch (error) {
        (error as Error).message += '\n' + trace.join(' ');
        throw error;
      }
    }, 30000);
  }

  for (const name of ['bury', 'due', 'forget', 'delete']) {
    it(`leaves ${name} final without the engine order`, async ctx => {
      if (!proc || engineOrder) return ctx.skip();
      const a = await coreDeck('Final' + name, 3, 3);
      ctx.onTestFinished(async () => { await decks.removeDecks([a.deckId]); });
      const flow = await make(a.review);
      await answer(flow, await head(flow));
      const { card } = await head(flow);
      expect(await edits[name](flow, card!)).toBeUndefined();
      const next = (await head(flow)).card!;
      expect(next.id).not.toEqual(card!.id);
      expect(flow.counts.total).toBe(1);
      expect(flow.undoStep).toBeUndefined();
      expect(await undoable(flow)).toBe(false);
      expect(await undo(flow)).toBeUndefined();
      expect(await edits.flag(flow, next)).toBeDefined();
      expect(await undo(flow)).toBeTruthy();
      expect(await undoable(flow)).toBe(false);
      expect(await finish(flow)).toHaveLength(1);
    });
  }

  it('takes back no edit after the study day ended', async ctx => {
    if (!proc || !engineOrder) return ctx.skip();
    const a = await coreDeck('LateEdit', 2, 2);
    ctx.onTestFinished(async () => { await decks.removeDecks([a.deckId]); });
    const flow = await make(a.review);
    const { card } = await head(flow);
    await edits.bury(flow, card!);
    await head(flow);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(flow.cutoff);
    try { expect(await undo(flow)).toBeUndefined(); } finally { clock.mockRestore(); }
    expect((await search.getCard(card!.id!)).queue).toBe(-3);
  });

  it('removes hidden note siblings across decks, including a future learning step', async ctx => {
    if (!proc) return ctx.skip();
    const a = await coreDeck('SiblingA', 1, 1);
    const b = await coreDeck('SiblingB', 1, 1);
    ctx.onTestFinished(async () => { await decks.removeDecks([a.deckId, b.deckId]); });
    const type = await notetypes.addNotetype({
      name: 'Synthetic siblings', config: { kind: notetypes.NotetypeKind.KIND_NORMAL },
      fields: [{ name: 'Test', config: {} }],
      templates: [0, 1, 2].map(i => ({ name: String(i), config: { qFormat: '{{Test}}' + i, aFormat: 'A' } })),
    });
    const added = await notes.addNote({ notetypeId: type.id, fields: ['S'], tags: [] }, a.deckId);
    const [green, sibling, red] = await notes.cardsOfNote(added.noteId);
    await search.setDeck([sibling, red], b.deckId);
    const due = Math.floor(Date.now() / 1000) + 3000;
    await search.updateCards(await Promise.all([green, sibling, red].map(async id => ({
      ...await search.getCard(id), reps: 1, interval: 1,
      ...(id === red ? { ctype: 1, queue: 1, due, remainingSteps: 1001 } : { ctype: 2, queue: 2, due: 0 }),
    }))));
    const flow = await make({ ...a.review, greens: 2 }, { ...b.review, greens: 2, reds: new Map([[red, due]]) });
    let shown = await head(flow);
    if (toNumber(shown.card!.id) !== green) {
      await answer(flow, shown);
      shown = await head(flow);
    }
    expect(toNumber(shown.card!.id)).toBe(green);
    const before = flow.counts.reviews;
    await flow.hide(shown.card!, true, scheduler.BuryOrSuspendMode.SUSPEND);
    expect(await head(flow)).toBeDefined();
    expect(flow.counts.reviews).toBe(before - 2);
    expect(flow.counts.learning).toBe(0);
    expect(flow.work.stages.some(s => s.reds.has(red))).toBe(false);
  });

  for (const [slots, greens, untilGreen] of [[2, 1, 1], [25, 2, 8]]) {
    it(`reverses the mixed offer after introduction ${untilGreen} of ${slots} exactly once`, async ctx => {
      // The engine order leaves no review behind NEW.
      if (!proc || engineOrder) return ctx.skip();
      const { deckId } = await coreDeck('MixedOffer' + slots, slots + greens, greens);
      ctx.onTestFinished(async () => { await decks.removeDecks([deckId]); });
      const deck = await decks.getDeck(deckId);
      await decks.updateDeck({ ...deck, normal: { ...deck.normal, newLimit: 50 } });
      const flow = await make(stage(deckId, slots));
      for (let i = 1; i < untilGreen; i++) await answer(flow, await head(flow));
      const before = await head(flow);
      const header = () => ({ ...flow.counts, goal: flow.goal });
      const original = header();
      expect(before.card!.queue).toBe(0);
      expect(original).toMatchObject({ reviews: 0, fresh: slots - untilGreen + 1, goal: slots });
      await answer(flow, before);
      const green = await head(flow);
      const exposed = header();
      expect(green.card!.queue).toBe(2);
      expect(exposed).toMatchObject({ reviews: 1, fresh: slots - untilGreen, goal: slots + 1 });
      for (let cycle = 0; cycle < 2; cycle++) {
        expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
        expect((await head(flow)).card!.id).toEqual(before.card!.id);
        expect(header()).toEqual(original);
        expect(await flow.redo()).toBeTruthy();
        expect((await head(flow)).card!.id).toEqual(green.card!.id);
        expect(header()).toEqual(exposed);
      }
      await flow.hide(green.card!, false, scheduler.BuryOrSuspendMode.BURY_USER);
      expect((await head(flow)).card!.queue).toBe(0);
      expect(flow.counts.reviews).toBe(0);
    });
  }

  it('keeps a newly discovered review when undoing a mixed offer', async ctx => {
    if (!proc || engineOrder) return ctx.skip();
    const a = await coreDeck('MixedLocal', 3, 1);
    const b = await coreDeck('MixedRemote', 1, 1);
    ctx.onTestFinished(async () => { await decks.removeDecks([a.deckId, b.deckId]); });
    const flow = await make(stage(a.deckId, 2));
    const first = await head(flow);
    await answer(flow, first);
    const green = await head(flow);
    expect(green.card!.queue).toBe(2);
    await flow.refresh(2);
    expect(flow.work.stages.find(s => s.deckId === b.deckId)?.greens).toBe(1);
    expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
    expect((await head(flow)).card!.id).toEqual(first.card!.id);
    expect(flow.counts).toMatchObject({ fresh: 2, reviews: 1 });
    expect(flow.goal).toBe(3);
    expect(await flow.redo()).toBeTruthy();
    expect((await head(flow)).card!.id).toEqual(green.card!.id);
    expect(flow.counts).toMatchObject({ fresh: 1, reviews: 2 });
    expect(flow.goal).toBe(4);
  });

  it('quietly disables lost history without changing the question and accepts the next grade', async ctx => {
    if (!proc) return ctx.skip();
    const deckId = await newLearningDeck('LostHistory', 2);
    const next = await newLearningDeck('AfterLoss', 1);
    const flow = await make(stage(deckId, 2), stage(next));
    await answer(flow, await head(flow));
    const shown = await head(flow);
    const before = flow.counts;
    expect(await flow.quietRefresh(2)).toEqual({ undo: true, redo: false });
    await scheduler.resetStudyQueue();
    const queue = engineOrder ? vi.spyOn(today, 'queue') : vi.spyOn(scheduler, 'getQueuedCards');
    try {
      expect(await flow.quietRefresh(3)).toEqual({ undo: false, redo: false });
      expect(queue).not.toHaveBeenCalled();
      expect(flow.counts).toEqual(before);
    } finally { queue.mockRestore(); }
    flow.observeStatus(await scheduler.undoStatus());
    await answer(flow, { ...shown, states: await checkedStates(shown.card!, () => 3) });
    expect(toNumber((await head(flow)).card!.deckId)).toBe(next);
    expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
    const rebuild = engineOrder ? vi.spyOn(today, 'queue') : vi.spyOn(scheduler, 'getQueuedCards');
    try {
      expect((await head(flow)).card!.id).toEqual(shown.card!.id);
      expect(rebuild).not.toHaveBeenCalled();
    } finally { rebuild.mockRestore(); }
    expect(await flow.quietRefresh(4)).toEqual({ undo: false, redo: true });
    expect(await flow.redo()).toBeTruthy();
    expect(toNumber((await head(flow)).card!.deckId)).toBe(next);
    expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
    expect((await head(flow)).card!.id).toEqual(shown.card!.id);
    await scheduler.resetStudyQueue();
    expect(await flow.quietRefresh(5)).toEqual({ undo: false, redo: false });
    await flow.refresh(5);
  });

  it('documents the non-atomic engine gap between checked states and answer submission', async ctx => {
    if (!proc) return ctx.skip();
    const flow = await make(stage(await newLearningDeck('LastGap', 1)));
    await answer(flow, await head(flow), scheduler.Rating.GOOD);
    const card = (await head(flow)).card!;
    const states = await checkedStates(card, () => 2);
    expect(states).toBeDefined();
    await scheduler.buryOrSuspendCards([card.id!], [], scheduler.BuryOrSuspendMode.SUSPEND);
    expect((await search.getCard(card.id!)).queue).toBe(-1);
    // Inject a write outside the reviewer lock. Revisit when Anki offers a conditional answer.
    await scheduler.answerCard(card.id!, states!, scheduler.Rating.EASY, 300);
    expect((await search.getCard(card.id!)).queue).toBe(2);
    expect(await rows('select ease from revlog where cid=? order by id', [toNumber(card.id)])).toEqual([[3], [4]]);
  });

  it('keeps entry and grading live but reconciles before switching during a slow version refresh', async ctx => {
    if (!proc) return ctx.skip();
    const a = await newLearningDeck('SlowFirst', 2);
    const b = await newLearningDeck('SlowNext', 1);
    const flow = await make(stage(a, 2), stage(b));
    const root = await decks.deckTree();
    let release!: () => void;
    const held = new Promise<decks.DeckTreeNode>(resolve => { release = () => resolve(root); });
    const read = vi.spyOn(decks, 'deckTree').mockReturnValue(held);
    try {
      const entry = head(flow);
      flow.prepareRefresh(2);
      const first = await entry;
      expect(toNumber(first.card!.deckId)).toBe(a);
      expect(flow.version).toBe(1);
      await answer(flow, first);
      const second = await head(flow);
      expect(second.card!.id).not.toEqual(first.card!.id);
      await answer(flow, second);
      const switching = head(flow);
      expect(flow.version).toBe(1);
      flow.prepareRefresh(3);
      release();
      expect(toNumber((await switching).card!.deckId)).toBe(b);
      expect(read).toHaveBeenCalled();
      expect(flow.version).toBe(3);
      expect(flow.stage.deckId).toBe(b);
    } finally { release(); read.mockRestore(); }
  });
});

describe('Today with reviews first', () => {
  useDesktopHost();
  beforeAll(() => { reviewsFirst = true; });
  afterAll(() => { reviewsFirst = false; });

  // One deck holds more due reviews and more NEW than a day needs.
  async function wordDeck(name: string, mix: number, reviews: number, fresh: number) {
    const type = (await notetypes.getNotetypeNames()).find(t => t.name === 'JLPT MAX덱 어휘')?.id ??
      (await notetypes.addNotetype({
        name: 'JLPT MAX덱 어휘', config: { kind: notetypes.NotetypeKind.KIND_NORMAL },
        fields: [{ name: 'Word', config: {} }],
        templates: [{ name: '어휘', config: { qFormat: '{{Word}}', aFormat: 'A' } }],
      })).id;
    const deck = await decks.createSimpleDeck(name);
    await setOrder(mix);
    const ids: number[] = [];
    for (let i = 0; i < reviews + fresh; i++) {
      const note = await notes.addNote({ notetypeId: type!, fields: [name + i], tags: ['jlpt::N5'] }, deck);
      const [id] = await notes.cardsOfNote(note.noteId);
      if (i < reviews) await search.updateCards([{ ...await search.getCard(id), ctype: 2, queue: 2, reps: 1, interval: 2, due: 0 }]);
      ids.push(id);
    }
    return { deck, ids };
  }
  const presets = () => rows<[string, string]>('select cast(id as text),hex(config) from deck_config', []);
  async function plan(words: number) {
    const { today, reviews, progress } = await loadSnapshot(undefined, undefined, DEFAULT_GOAL, undefined, undefined, reviewsFirst);
    return studyPlan(checklist({ ...today, reviews: reviews! }, '2027-01-01', DEFAULT_GOAL, { ...DEFAULT_DAILY, words }, 0, progress));
  }

  it.for([0, 1, 2])('serves 24 reviews, then 16 NEW, and ends once with newMix=%i', { timeout: 30000 }, async (mix, ctx) => {
    if (!proc) return ctx.skip();
    const { deck, ids } = await wordDeck('First' + mix, mix, 24, 35);
    ctx.onTestFinished(async () => { await decks.removeDecks([deck]); });
    const before = await presets();
    const work = await plan(16);
    expect(work.blocked.size).toBe(0);
    const flow = await make(...work.stages);
    expect(flow.counts).toEqual({ reviews: 24, fresh: 16, learning: 0, total: 40 });
    const first = await head(flow);
    await answer(flow, first, scheduler.Rating.AGAIN);
    expect((await head(flow)).card!.queue).toBe(2);
    await flow.refresh(2);
    expect(flow.counts).toEqual({ reviews: 23, fresh: 16, learning: 1, total: 40 });
    expect(flow.counts.total).toBe(40);
    expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
    const seen: number[] = [];
    const queues: number[] = [];
    for (let entry = await head(flow); entry; entry = await head(flow)) {
      seen.push(toNumber(entry.card!.id));
      queues.push(entry.card!.queue!);
      expect(flow.counts.total).toBe(41 - seen.length);
      await answer(flow, entry);
    }
    expect(seen).toHaveLength(40);
    expect(new Set(seen.slice(0, 24))).toEqual(new Set(ids.slice(0, 24)));
    expect(new Set(seen).size).toBe(40);
    expect(queues).toEqual([...Array(24).fill(2), ...Array(16).fill(0)]);
    expect(flow.work.blocked.size).toBe(0);
    expect((await plan(16)).stages).toEqual([]);
    expect(await presets()).toEqual(before);
  });

  it('stops at the portion, finishes its steps, and leaves the other reviews as they were', { timeout: 60000 }, async ctx => {
    if (!proc) return ctx.skip();
    const a = await wordDeck('Portion A', 1, 14, 5), b = await wordDeck('Portion B', 1, 6, 0);
    ctx.onTestFinished(async () => { await decks.removeDecks([a.deck, b.deck]); });
    const before = await presets();
    const all = [...a.ids, ...b.ids];
    const read = () => rows<[number, number, number, number]>(
      `select id,queue,due,reps from cards where id in (${all.join(',')}) order by id`, []);
    const cards = await read();
    const daily = async (more = 0) => {
      const { today, reviews, progress } = await loadSnapshot(undefined, undefined, DEFAULT_GOAL, undefined, undefined, true);
      return studyPlan(checklist({ ...today, reviews: reviews! }, '2027-01-01', DEFAULT_GOAL,
        { ...DEFAULT_DAILY, reviewCap: 10, ...(more && { more: { day: '2027-01-01', cards: more } }) }, 0, progress));
    };
    const cutoff = (await timing()).cutoff * 1000;
    const work = await daily();
    expect(work.stages.map(s => [s.course, s.greens])).toEqual([['review', 7], ['review', 3]]);
    const flow = new TodayStudy(work, cutoff, 1, 'N2', true);
    const seen = new Set<number>();
    const first = await head(flow);
    await answer(flow, first, scheduler.Rating.AGAIN);
    seen.add(toNumber(first.card!.id));
    expect(flow.counts).toEqual({ reviews: 9, fresh: 0, learning: 1, total: 10 });
    // A sync reads everything again. The answered card still counts.
    await flow.refresh(2);
    expect(flow.counts).toEqual({ reviews: 9, fresh: 0, learning: 1, total: 10 });
    expect(flow.work.portion).toEqual({ size: 10, goal: 10, done: 1, rest: 10, limited: 0, held: [a.deck, b.deck] });
    expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
    expect(flow.counts).toEqual({ reviews: 10, fresh: 0, learning: 0, total: 10 });
    seen.clear();
    let answers = 0;
    for (let q = await flow.next(); q.cards[0]; q = await flow.next()) {
      expect(q.cards.filter(c => c.card!.queue === 2).length).toBeLessThanOrEqual(flow.stage.greens);
      seen.add(toNumber(q.cards[0].card!.id));
      await answer(flow, q.cards[0], answers++ === 4 ? scheduler.Rating.AGAIN : scheduler.Rating.EASY);
    }
    expect(seen.size).toBe(10);
    expect(answers).toBeGreaterThan(10);
    expect((await read()).filter(([id]) => !seen.has(id))).toEqual(cards.filter(([id]) => !seen.has(id)));
    expect((await daily()).stages).toEqual([]);

    expect(flow.work.portion).toEqual({ size: 10, goal: 10, done: 10, rest: 10, limited: 0, held: [a.deck, b.deck] });

    // Undoing the last answer gives back exactly that card, also after the end.
    expect(await flow.undo(await scheduler.undoStatus())).toBeTruthy();
    const last = await head(flow);
    expect(seen.has(toNumber(last.card!.id))).toBe(true);
    await answer(flow, last);
    expect(await head(flow)).toBeUndefined();

    const next = await daily(10);
    expect(next.stages.reduce((n, s) => n + s.greens, 0)).toBe(10);
    const second = new TodayStudy(next, cutoff, 1, 'N2', true);
    for (let entry = await head(second); entry; entry = await head(second)) {
      seen.add(toNumber(entry.card!.id));
      await answer(second, entry);
    }
    expect(seen).toEqual(new Set([...a.ids.slice(0, 14), ...b.ids]));
    expect(second.work.portion!.rest).toBe(0);
    // Every review is done, so the new cards are back.
    expect((await daily(10)).stages.map(s => s.course)).toEqual(['words']);
    expect(await presets()).toEqual(before);
  });

  it('gives new kanji after the portion from a deck whose reviews all fit, and never more than the portion', { timeout: 60000 }, async ctx => {
    if (!proc) return ctx.skip();
    const near = await wordDeck('Kanji near', 1, 4, 6), far = await wordDeck('Kanji far', 1, 20, 0);
    ctx.onTestFinished(async () => { await decks.removeDecks([near.deck, far.deck]); });
    const cutoff = (await timing()).cutoff * 1000;
    const { today, reviews, progress } = await loadSnapshot(undefined, undefined, DEFAULT_GOAL, undefined, undefined, true);
    const target = { deckId: near.deck, label: 'K', newCount: 5, uncapped: 6, available: 6 };
    const kanji = { introduced: 0, target, targets: [target], available: 6, stats: { basic: 500, basicStarted: 0, bookRemaining: 0 },
      history: { counts: Array(14).fill(0), carried: 0, oldest: 9 }, related: [], upcoming: 0, query: '' } as never;
    const plan = checklist({ ...today, reviews: reviews!, kanji }, '2027-01-01', DEFAULT_GOAL, { ...DEFAULT_DAILY, reviewCap: 10 }, 0, progress);
    expect(plan.portion).toMatchObject({ rest: 14, held: [far.deck] });
    const flow = new TodayStudy(studyPlan(plan), cutoff, 1, 'N2', true);
    const queues: number[] = [];
    for (let entry = await head(flow); entry; entry = await head(flow)) {
      queues.push(entry.card!.queue!);
      await answer(flow, entry);
      if (queues.length === 3) await flow.refresh(2);
    }
    expect(queues).toEqual([...Array(10).fill(2), ...Array(5).fill(0)]);
  });

  it.for([[4, 5], [20, 0]])('gives the kanji of a deck only when the %i reviews of its subdeck fit', { timeout: 60000 }, async ([under, given], ctx) => {
    if (!proc) return ctx.skip();
    const top = await wordDeck('Kanji top' + under, 1, 0, 6), sub = await wordDeck(`Kanji top${under}::Sub`, 1, under, 0), far = await wordDeck('Kanji away' + under, 1, 20, 0);
    ctx.onTestFinished(async () => { await decks.removeDecks([top.deck, sub.deck, far.deck]); });
    const cutoff = (await timing()).cutoff * 1000;
    const { today, reviews, progress } = await loadSnapshot(undefined, undefined, DEFAULT_GOAL, undefined, undefined, true);
    const before = subtree(findDeck(await decks.deckTree(), top.deck)!);
    expect(before.due).toBe(under);
    const target = { deckId: top.deck, label: 'K', newCount: 5, uncapped: 6, available: 6, before };
    const kanji = { introduced: 0, target, targets: [target], available: 6, stats: { basic: 500, basicStarted: 0, bookRemaining: 0 },
      history: { counts: Array(14).fill(0), carried: 0, oldest: 9 }, related: [], upcoming: 0, query: '' } as never;
    const work = studyPlan(checklist({ ...today, reviews: reviews!, kanji }, '2027-01-01', DEFAULT_GOAL, { ...DEFAULT_DAILY, reviewCap: 10 }, 0, progress));
    // What the plan promises is what the session gives.
    expect(work.stages.reduce((n, s) => s.course === 'kanji' ? n + s.slots : n, 0)).toBe(given);
    const flow = new TodayStudy(work, cutoff, 1, 'N2', true);
    const queues: number[] = [];
    for (let entry = await head(flow); entry; entry = await head(flow)) {
      queues.push(entry.card!.queue!);
      await answer(flow, entry);
    }
    expect(queues).toEqual([...Array(10).fill(2), ...Array(given).fill(0)]);
  });

  it('fills the places of hidden cards, and never counts a step from yesterday as one of the due reviews', { timeout: 60000 }, async ctx => {
    if (!proc) return ctx.skip();
    const { deck, ids } = await wordDeck('Places', 1, 20, 4);
    ctx.onTestFinished(async () => { await decks.removeDecks([deck]); });
    const cutoff = (await timing()).cutoff * 1000;
    const read = async (reviewCap: number) => {
      const { today, reviews, progress } = await loadSnapshot(undefined, undefined, DEFAULT_GOAL, undefined, undefined, true);
      return checklist({ ...today, reviews: reviews! }, '2027-01-01', DEFAULT_GOAL, { ...DEFAULT_DAILY, reviewCap }, 0, progress);
    };
    const flow = new TodayStudy(studyPlan(await read(10)), cutoff, 1, 'N2', true);
    for (let i = 0; i < 3; i++) await flow.hide((await head(flow)).card!, false, scheduler.BuryOrSuspendMode.BURY_USER);
    let answered = 0;
    for (let entry = await head(flow); entry; entry = await head(flow)) { await answer(flow, entry); answered++; }
    expect(answered).toBe(10);
    expect(flow.work.portion).toMatchObject({ done: 10, rest: 7 });
    expect((await read(10)).reviews.total).toBe(0);

    // A day of 17 reviews. The step answered now began yesterday and was no due review this morning.
    expect((await read(17)).portion).toBeUndefined();
    const start = cutoff - 86400000;
    const log = (at: number, last: number, cid = ids[21], ivl = -600) => rpc('runDbCommand', anki.generic.Json, anki.generic.Json, {
      json: new TextEncoder().encode(JSON.stringify({ kind: 'query', first_row_only: false, args: [],
        sql: `insert into revlog(id,cid,usn,ease,ivl,lastIvl,factor,time,type) values(${at},${cid},-1,3,${ivl},${last},0,1000,0)` })),
    });
    await search.updateCards([{ ...await search.getCard(ids[21]), ctype: 2, queue: 2, reps: 2, interval: 3, due: 9999 }]);
    await log(start - 1200000, 0);
    await log(start + 60000, -600);
    const carried = (await read(17)).reviews.rows.words!;
    expect(carried.finished).toBe(11);
    expect((await read(17)).portion).toBeUndefined();
    // One that ran past the end of yesterday was among the due reviews this morning, like a step of a day.
    await search.updateCards([{ ...await search.getCard(ids[20]), ctype: 2, queue: 2, reps: 2, interval: 3, due: 9999 }]);
    await log(start - 300000, 0, ids[20]);
    await log(start + 60002, -600, ids[20]);
    expect((await read(17)).portion).toMatchObject({ done: 11, rest: 1 });
    await search.updateCards([{ ...await search.getCard(ids[22]), ctype: 2, queue: 2, reps: 2, interval: 3, due: 9999 }]);
    await log(start - 600001, 0, ids[22], -86400);
    await log(start + 60001, -86400, ids[22]);
    expect((await read(17)).portion).toMatchObject({ done: 12, rest: 2 });
    // The next answer writes the first step, whatever was given. After Hard the step really ended before the day did.
    await search.updateCards([{ ...await search.getCard(ids[23]), ctype: 2, queue: 2, reps: 2, interval: 3, due: 9999 }]);
    await log(start - 400000, 0, ids[23], -330);
    await log(start + 60003, -600, ids[23]);
    expect((await read(17)).portion).toMatchObject({ done: 12 });
  });

  it('asks the engine as often as ordinary study does', { timeout: 30000 }, async ctx => {
    if (!proc) return ctx.skip();
    const calls: Record<string, number>[] = [];
    for (const first of [false, true]) {
      reviewsFirst = first;
      try {
        const { deck } = await wordDeck('Calls' + first, 1, 6, 6);
        const flow = await make({ ...stage(deck, 0), course: 'review', greens: 6 }, stage(deck, 6));
        const probe = vi.spyOn(globalThis, 'fetch');
        const methods: Record<string, number> = {};
        try {
          for (let entry = await head(flow); entry; entry = await head(flow)) await answer(flow, entry);
          for (const [url] of probe.mock.calls) {
            const name = String(url).split('/').pop()!.replace('myamgiTodayQueue', 'getQueuedCards').replace('myamgiTodayAnswer', 'answerCard');
            methods[name] = (methods[name] ?? 0) + 1;
          }
        } finally { probe.mockRestore(); }
        calls.push(methods);
        await decks.removeDecks([deck]);
      } finally { reviewsFirst = true; }
    }
    expect(calls[1]).toEqual({ ...calls[0], myamgiTodayBegin: 1 });
  });

  it('refuses the shown card once something else studied, then offers it again', async ctx => {
    if (!proc) return ctx.skip();
    const { deck, ids } = await wordDeck('Stale', 2, 2, 2);
    ctx.onTestFinished(async () => { await decks.removeDecks([deck]); });
    const flow = await make({ ...stage(deck, 0), course: 'review', greens: 2 });
    const shown = await head(flow);
    // The preset puts NEW first, so this also moves the queue.
    expect((await scheduler.getQueuedCards()).cards[0].card!.queue).toBe(0);
    await expect(answer(flow, shown)).rejects.toMatchObject({ status: 409, message: 'today-stale' });
    expect((await search.getCard(shown.card!.id!)).reps).toBe(1);
    const again = await head(flow);
    expect(again.card!.id).toEqual(shown.card!.id);
    expect(flow.counts.total).toBe(2);
    // A new session is not the one this card was shown in.
    await scheduler.getQueuedCards();
    await flow.fetch();
    await expect(answer(flow, again)).rejects.toMatchObject({ status: 409, message: 'today-stale' });
    await answer(flow, await head(flow));
    expect((await search.getCard(shown.card!.id!)).reps).toBe(2);
    expect(ids).toContain(toNumber((await head(flow)).card!.id));
  });

  it('counts again instead of resending when the response to a grade is lost', async ctx => {
    if (!proc) return ctx.skip();
    const { deck } = await wordDeck('Lost', 0, 2, 2);
    ctx.onTestFinished(async () => { await decks.removeDecks([deck]); });
    const flow = await make({ ...stage(deck, 0), course: 'review', greens: 2 }, stage(deck, 2));
    for (const total of [3, 2, 1, 0]) {
      const shown = await head(flow);
      const { reps } = await search.getCard(shown.card!.id!);
      const real = globalThis.fetch;
      let sent = 0;
      const lost = vi.spyOn(globalThis, 'fetch').mockImplementation(async (...args) => {
        const response = await real(...args);
        if (!String(args[0]).endsWith('/myamgiTodayAnswer')) return response;
        sent++;
        throw new TypeError('Failed to fetch');
      });
      try { await expect(answer(flow, shown)).rejects.toThrow('Failed to fetch'); } finally { lost.mockRestore(); }
      await flow.recount();
      const next = await head(flow);
      expect(sent).toBe(1);
      expect((await search.getCard(shown.card!.id!)).reps).toBe(reps + 1);
      expect(flow.counts.total).toBe(total);
      expect(next?.card!.id).not.toEqual(shown.card!.id);
      expect(flow.canUndo(await scheduler.undoStatus())).toBe(false);
    }
  });

  it('offers nothing after a lost response until the collection was counted', async ctx => {
    if (!proc) return ctx.skip();
    const { deck } = await wordDeck('Uncounted', 0, 0, 5);
    ctx.onTestFinished(async () => { await decks.removeDecks([deck]); });
    const flow = await make({ ...stage(deck, 2), stock: { remaining: 5 } });
    const shown = await head(flow);
    const real = globalThis.fetch;
    const down = vi.spyOn(globalThis, 'fetch').mockImplementation(async (...args) => {
      if (String(args[0]).endsWith('/myamgiTodayAnswer')) await real(...args);
      throw new TypeError('Failed to fetch');
    });
    try {
      await expect(answer(flow, shown)).rejects.toThrow();
      await expect(flow.recount()).rejects.toThrow();
      await expect(flow.next()).rejects.toThrow();
      await expect(flow.next()).rejects.toThrow();
    } finally { down.mockRestore(); }
    const next = await head(flow);
    expect(next?.card!.id).not.toEqual(shown.card!.id);
    expect(flow.counts.fresh).toBe(1);
    await answer(flow, next);
    expect(await head(flow)).toBeUndefined();
  });

  it('changes nothing once the study day is over', async ctx => {
    if (!proc) return ctx.skip();
    const { deck } = await wordDeck('Midnight', 0, 3, 0);
    ctx.onTestFinished(async () => { await decks.removeDecks([deck]); });
    const flow = await make({ ...stage(deck, 0), course: 'review', greens: 3 });
    const first = await head(flow);
    await answer(flow, first);
    await head(flow);
    let before = await scheduler.undoStatus();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(flow.cutoff);
    try {
      expect(await flow.undo(before)).toBeUndefined();
      expect(await head(flow)).toBeUndefined();
    } finally { clock.mockRestore(); }
    expect(flow.rollover).toBe(true);
    expect(await scheduler.undoStatus()).toEqual(before);
    const later = await make({ ...stage(deck, 0), course: 'review', greens: 2 });
    await answer(later, await head(later));
    await head(later);
    expect(await later.undo(await scheduler.undoStatus())).toBeTruthy();
    before = await scheduler.undoStatus();
    expect(later.canRedo(before)).toBe(true);
    const over = vi.spyOn(Date, 'now').mockReturnValue(later.cutoff);
    try { expect(await later.redo()).toBeUndefined(); } finally { over.mockRestore(); }
    expect(await scheduler.undoStatus()).toEqual(before);
    // A plan from another day never starts either.
    const old = new TodayStudy(flow.work, flow.cutoff + 86400000, 1, 'N2', true);
    expect(await head(old)).toBeUndefined();
    expect(old.rollover).toBe(true);
  });
});

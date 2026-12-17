import { vi } from 'vitest';
import * as anki from '../anki';
import proto from '../anki/generated';
import type { HostPrefs } from '../host';
import { createStudyGame, type ProfileClient, type Snapshot } from '../components/study/studyGame';
import { merged, packBookmark, readGame, settleGame, type Evidence } from '../components/study/settlement';

export const date = '2026-12-16';
export const now = new Date(2026,11,16,12);
export const nonce = (c: string) => c.repeat(32);

export function evidence(time = now, count = 0, recent = 0): Evidence {
  return { stamp:[nonce('1'),nonce('2'),String(time.getTime()),String(time.getTime())],
    activity: {count,latest:time.getTime(),recent} };
}
export function stats(actual: number, today = 0, past: Record<string, number> = {}): anki.GraphsResponse {
  const counts = Object.fromEntries(Object.entries(past).map(([key, young]) => [key, { young }]));
  const response = proto.stats.GraphsResponse;
  return response.decode(response.encode({
    buttons: { allTime: { learning: [actual, 0, 0, 0], young: [0, 0, 0, 0], mature: [0, 0, 0, 0] } },
    reviews: { count: { ...counts, 0: { learn: today } } }, today: { answerCount: today }, rolloverHour: 4,
  }).finish());
}
export function legacy(work=0, coins=0, at=work, earned=coins): HostPrefs {
  return {
    'room.start':date,'room.day':date,'friends.hatched':0,
    'room.wallet':{coins,earned,work,at},
    'room.goal':packBookmark({origin:0,shownWork:work,shownEarned:earned,fenced:false}),
  };
}
export function migrated(initial:HostPrefs, count=readGame(initial)?.wallet.at ?? 0, recent=0) {
  const result=settleGame(initial,stats(count,recent),evidence(now,count,recent));
  if (!result) throw new Error('Bad fixture');
  return merged(initial,result.patch);
}
export function storage(initial: HostPrefs, count=readGame(initial)?.wallet.at ?? 0) {
  let prefs=structuredClone(initial);
  const env={count, recent:0, ms:0, epoch:nonce('a')};
  const graphs=vi.spyOn(anki,'graphs').mockImplementation(async()=>stats(env.count,env.recent));
  const persist=(patch:HostPrefs)=>{
    prefs=structuredClone(merged(prefs,patch));
    return structuredClone(prefs);
  };
  const read=vi.fn(async():Promise<Snapshot>=>({
    epoch:env.epoch,generation:(prefs['room.history'] as HostPrefs|undefined)?.token as string??null,
    ...evidence(new Date(+now+env.ms),env.count,env.recent),prefs:structuredClone(prefs),
  }));
  const save=vi.fn(async(patch:HostPrefs)=>persist(patch));
  const commit=vi.fn<ProfileClient['commit']>(async req=>{
    const s=readGame(prefs);
    if(req.rev!==String(s?.mill.rev??0) || req.epoch!==env.epoch ||
       req.generation!==((prefs['room.history'] as HostPrefs|undefined)?.token??null)) throw new Error('conflict');
    return save(req.reconcile && req.generation ? {...req.patch,'room.history':null}:req.patch);
  });
  const publish=vi.fn(),notify=vi.fn(),reload=vi.fn();
  const game=createStudyGame({read,commit},notify,publish,reload);
  return {game,env,persist,read,save,commit,graphs,notify,publish,reload,get:()=>prefs,
    mill:()=>readGame(prefs)!.mill};
}

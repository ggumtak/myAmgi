import { afterEach, describe, expect, it, vi } from 'vitest';
import { host, HostApiError, watchHistory } from '../../host';
import { date, legacy, migrated, nonce, storage } from '../../game/testProfile';
import { offer } from '../../game/offers';
import { GRID, UNIT, remaining } from '../../game/work';

afterEach(()=>vi.restoreAllMocks());

describe('profile transactions', () => {
  it('keeps paid credit and the receipt distinct on a retry of initialization', async()=>{
    const before=legacy(1300,0);
    delete before['room.goal'];
    const {game,save,mill,env,get}=storage(before);
    env.recent=15;
    save.mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error());
    expect(await game.settle()).toBeUndefined();
    expect(get()).toEqual(before);
    await game.settle();
    expect(mill().bal).toBe(13000n*UNIT);
    expect(mill().gross-mill().last.gross).toBe(0n);
    expect(mill().welcome).toBe(15n);
    await game.settle();
    expect(mill().bal).toBe(13000n*UNIT);
    expect(mill().weight).toBe(15n*BigInt(GRID));
  });

  it.each([false,true])('recovers a committed opening after lost responses, including failed reread %s', async failRead=>{
    const {game,read,save,persist,publish,get}=storage(migrated(legacy(300,200)));
    save.mockImplementationOnce(async patch=>{
      persist(patch);
      if(failRead) read.mockRejectedValueOnce(Error());
      throw Error('response lost');
    });
    const req={number:1,all:true};
    const [opened,duplicate]=await Promise.all([game.settle(req),game.settle(req)]);
    expect(duplicate).toBeNull();
    expect(opened?.total).toBe(15);
    expect(get()['friends.hatched']).toBe(15);
    expect(save).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledOnce();
    expect(await game.settle(req)).toBeNull();
  });

  it('orders appearance, home, purchases and acknowledgements after a pending settlement',async()=>{
    const initial=migrated({...legacy(20,1000),'friends.album':{곰:[date]},'friends.draws':{곰:10}});
    const {game,env,save,persist,mill,get}=storage(initial);
    env.count+=300;
    let release!:()=>void;
    const gate=new Promise<void>(done=>{release=done;});
    save.mockImplementationOnce(async patch=>{await gate;return persist(patch);});
    const stale=offer(mill(),'T')!;
    const queue=[game.settle(),game.dress('곰','scarf'),game.pin('곰',undefined),
      game.buy([stale]),game.buy([stale]),game.acknowledge()];
    await vi.waitFor(()=>expect(save).toHaveBeenCalledOnce());
    release();
    const [,look,pin,buy,dup]=await Promise.all(queue);
    expect([look,pin,buy,dup]).toEqual([true,true,true,null]);
    expect(await game.buy([stale])).toBeNull();
    expect(get()).toMatchObject({'friends.home':{friend:'곰'},'friends.outfits':{곰:'scarf'}});
    expect(mill().work).toBe(320n);
    expect(mill().last.work).toBe(320n);
    expect(mill().bal).toBe(999n*UNIT);
    expect(mill().notice).toBe(false);
  });

  it('never applies part of a stale bundle or a repeated tap',async()=>{
    const {game,mill,get,env}=storage(migrated(legacy(10,500),10,10));
    const expected=get();
    const next=offer(mill(),'T')!;
    expect(await game.buy([next,next])).toBeNull();
    expect(get()).toEqual(expected);
    expect(await game.tap()).toBeTruthy();
    expect(await game.tap()).toBeNull();
    env.ms+=499;
    expect(await game.tap()).toBeNull();
    env.ms++;
    expect(await game.tap()).toBeTruthy();
    expect(mill().tap[0]).toBe(2n);
  });

  it('never retries a destructive action on a failed preparation or lost reply',async()=>{
    const {game,save,persist,mill,env}=storage(migrated(legacy(40,300)));
    const run=vi.fn(async()=>{
      persist({'room.history':{token:nonce('3'),base:'805',credit:'2'}});
      env.count=805;
      throw Error('lost import reply');
    });
    save.mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error());
    await expect(game.collection('replace',run)).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
    await expect(game.collection('replace',run)).rejects.toThrow('lost import reply');
    expect(run).toHaveBeenCalledOnce();
    expect(mill().work).toBe(42n);
    expect(mill().at).toBe(805n);
    expect(mill().bal).toBe(300n*UNIT);
    env.count++;
    await game.settle();
    expect(mill().work).toBe(43n);
  });

  it('separates ordinary sync and a replacement signaled by the host',async()=>{
    const {game,env,persist,mill}=storage(migrated(legacy(20,10)));
    await game.collection('sync',async()=>{ env.count+=3; });
    expect(mill().work).toBe(23n);
    await game.collection('sync',async()=>{
      env.count=10000;
      persist({'room.history':{token:nonce('4'),base:'10000',credit:'0'}});
    });
    expect(mill().work).toBe(23n);
    expect(mill().at).toBe(10000n);
    const left=remaining(mill());
    await game.collection('sync',async()=>{env.count=8000;});
    expect(remaining(mill())).toBe(left);
  });

  it('makes no requests or writes between entering and leaving review',async()=>{
    const {game,env,read,save,graphs,mill}=storage(legacy());
    await game.beginReview();
    const before=read.mock.calls.length;
    for(let n=0;n<300;n++) env.count++;
    await game.collection('sync',async()=>true);
    expect(read).toHaveBeenCalledTimes(before);
    expect(save).toHaveBeenCalledOnce();
    expect(graphs).toHaveBeenCalledOnce();
    await game.endReview();
    expect(graphs).toHaveBeenCalledTimes(2);
    expect(mill().weight).toBe(300n*BigInt(GRID));
    expect(mill().bal).toBe(0n);
  });

  it('abandons stale UI after another profile is installed',async()=>{
    const {game,env,reload,save}=storage(legacy());
    await game.settle();
    env.epoch=nonce('b');
    expect(await game.settle()).toBeUndefined();
    expect(reload).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledOnce();
  });

  it.each([false,true])('blocks late writes after a profile transfer (lost reply %s)',async lost=>{
    const {game,save,reload}=storage(legacy());
    const transfer=game.collection('transfer',async()=>{
      if(lost) throw Error('lost');
      return {ok:true};
    });
    const stale=game.settle();
    if(lost) await expect(transfer).rejects.toThrow();
    else expect(await transfer).toEqual({ok:true});
    expect(await stale).toBeUndefined();
    expect(save).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(lost?1:0);
  });

  it('keeps the profile usable on a confirmed rejection before transfer',async()=>{
    const {game,save}=storage(legacy());
    await expect(game.collection('transfer',async()=>{
      throw new HostApiError('transfer',400,'rejected');
    })).rejects.toThrow();
    await game.settle();
    expect(save).toHaveBeenCalledOnce();
  });

  it('guards destructive routes even when invoked outside the settings screen', async () => {
    const actions: string[] = [];
    const stop = watchHistory(async <T>(kind: string) => { actions.push(kind); return {} as T; });
    try {
      await host.importFile({ path: 'test.colpkg', replace: true });
      await host.backupRestore('test.colpkg');
      await host.syncRun('normal');
      await host.syncRun('download');
      await host.transferExport();
      await host.transferPreview({ backup: 'test' });
      await host.transferApply({ id: 'test', replace: true });
      expect(actions).toEqual(['replace', 'replace', 'sync', 'replace', 'snapshot', 'snapshot', 'transfer']);
    } finally { stop(); }
  });
});

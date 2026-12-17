import { describe, expect, it } from 'vitest';
import { encode, newMill, validateMill } from '../../game/ledger';
import { affordable, bundle, goal, market, offer, pinOf, purchase } from '../../game/offers';
import { amountText, benefit, exact, priceText, SCALE, walletText, whole } from '../../game/numbers';
import { advance, AREA, copy, deposit, elapsedSince, forecast, GRID, rate, remaining, strengthen,
  tap, UNIT, type Mill } from '../../game/work';
import { date, evidence, legacy, migrated, nonce, now, stats } from '../../game/testProfile';
import { merged, readGame, settleGame } from './settlement';
import { PAIRS } from './friendIncome';
import { FRIENDS } from './friends';
import { boundary } from '../../game/world/counter';

const read=(n=10, money=0)=>readGame(migrated(legacy(n,money),n,n))!.mill;
function introduced(n: number, money: number) {
  const initial=migrated(legacy(n,money),n,n);
  const open=settleGame(initial,stats(n,n),evidence(now,n,n),{number:1,all:true})!;
  return readGame(merged(initial,open.patch))!.mill;
}
const seed=20261216;
const active=64_800_000;

describe('study-backed income',()=>{
  it('applies one exact denomination to every credit, inherited balance and bill',()=>{
    const s=read(10,21);
    expect(SCALE).toBe(10000n);
    expect(exact(s.bal)).toBe('210,000');
    expect(priceText(1)).toBe('1만');
    expect(whole(rate(s))).toBeGreaterThan(1n);
    const cost=offer(s,'T')!;
    const before=s.bal;
    expect(purchase(s,cost)).toBe(true);
    expect(whole(before-s.bal)).toBe(cost.price*SCALE);
    expect(amountText(UNIT/SCALE/2n)).toBe('0.5');
    expect(amountText(UNIT/SCALE/1000n)).toBe('0.001');
    expect(amountText(UNIT/SCALE)).toBe('1');
    expect(priceText(10000n**3n)).toBe('1경');
    expect(priceText(10000n**2n)).toBe('1조');
    expect(priceText(10000n)).toBe('1억');
    expect(priceText(10n**90n)).toContain('10^94');
    s.bal=UNIT*100000000n;
    const start=walletText(s);
    advance(s,1000);
    expect(walletText(s)).not.toBe(start);
  });
  it('moves a visible group even for a large wallet earning exactly one 만 per second',()=>{
    const s=read(10);
    s.bal=UNIT*100000000n;
    strengthen(s,648000000n);
    expect(whole(rate(s))).toBe(10000n);
    const start=walletText(s);
    advance(s,1000);
    expect(walletText(s)).not.toBe(start);
    expect(walletText(s)).toContain('0001만');
  });
  it('keeps the carry visible when most of a large wallet stays still',()=>{
    const s=read(10);
    strengthen(s,9378n*64800n);
    s.bal=8999999999995630n*UNIT;
    advance(s,1000);
    expect(walletText(s)).toBe('8,999경 9,999조 9,999억 5,630만 9378');
    advance(s,1000);
    expect(walletText(s)).toBe('8,999경 9,999조 9,999억 5,631만 8756');
    s.bal=100000000n*UNIT;
    advance(s,2000);
    expect(walletText(s)).toBe('1조 1만 8756');
  });
  it('shows the change between the same two whole rates the player sees',()=>{
    const s=read(10,50000);
    for (let i=0;i<10;i++) {
      const next=offer(s,'T')!;
      const before=whole(rate(s));
      const advertised=benefit(s,next.power);
      expect(purchase(s,next)).toBe(true);
      expect(advertised).toBe('초당 +'+(whole(rate(s))-before)+'콩');
    }
  });
  it('does not fund a single tap, tick or bonus from a zero-work wallet',()=>{
    const s=read(0,20);
    const before=s.bal;
    for(let i=0;i<100;i++){
      advance(s,999999999);
      expect(tap(s,seed)).toBe(0n);
    }
    expect(s.bal).toBe(before);
    expect(rate(s)).toBe(0n);
    expect(boundary(s,false)).toBe(0);
    const expected=forecast(s);
    deposit(s,10n);
    expect(s.bal).toBe(before);
    advance(s,active+GRID);
    expect(s.bal-before).toBe(expected);
    expect(s.ink).toBe(0n);
    expect(s.duty).toBe(BigInt(999999999*100%GRID ? active+GRID-(999999999*100%GRID) : active));
    const final=s.bal;
    advance(s,50*365*86400000);
    expect(s.bal).toBe(final);
  });
  it('adds full parallel work at any phase, with no rounding loss or backlog',()=>{
    for (const phase of [0,1,500,1793,GRID/2,GRID-1]){
      const s=newMill(evidence().stamp);
      advance(s,phase);
      deposit(s,800n);
      const initial=rate(s);
      const before=remaining(s);
      expect(before).toBe(800n*AREA);
      advance(s,746);
      const earned=s.bal;
      deposit(s,50000n);
      expect(s.bal).toBe(earned);
      expect(rate(s)).toBe(initial*50800n/800n);
      expect(remaining(s)+s.used).toBe(50800n*AREA);
      const projected=copy(s);
      advance(projected,active+2*GRID);
      for(let n=0;n<active+2*GRID;n+=13711) advance(s,13711);
      expect(projected.bal).toBe(s.bal);
      expect(s.bal).toBe(forecast(s)*5080n);
      expect(s.weight).toBe(0n);
      expect(s.used).toBe(50800n*AREA);
    }
  });
  it('compounds genuine animal collection before and after opening, with meaningful pairs',()=>{
    const rates=[10,30,60,100,300,800].map(n=>rate(read(n)));
    for(let i=1;i<rates.length;i++) expect(rates[i]).toBeGreaterThan(rates[i-1]);
    const s=read(10);
    s.all=FRIENDS.map(()=>0n);
    s.order=PAIRS[0].map(f=>FRIENDS.indexOf(f));
    for(const id of s.order) s.all[id]=1n;
    const before=s.power;
    strengthen(s);
    expect(s.power).toBeGreaterThan(before);
    const together=rate(s);
    s.all[s.order[0]]+=100n;
    strengthen(s);
    expect(rate(s)).toBeGreaterThan(together);
  });
  it('tracks affordability at the true millisecond even when the visible number is truncated',()=>{
    const s=read(10);
    const next=offer(s,'T')!;
    for(let i=0;i<10 && !affordable(s,next);i++){
      const ms=boundary(s,false);
      expect(ms).toBeGreaterThan(0);
      advance(s,ms-1);
      expect(affordable(s,next)).toBe(false);
      advance(s,1);
    }
    expect(affordable(s,next)).toBe(true);
  });
  it('retires the entire tap reserve once, including during a boost and after a visitor',()=>{
    for(const n of [1,10,300,800]){
      const s=read(n), passive=copy(s);
      const seen=new Set<number>();
      for(let i=0;i<2000 && s.ink;i++){
        expect(tap(s,seed)).toBeGreaterThan(0n);
        expect(tap(s,seed)).toBe(0n);
        seen.add(s.tap[2]);
        advance(s,500);
      }
      expect(seen.has(3)).toBe(true);
      expect(seen.has(5)).toBe(true);
      expect(s.ink).toBe(0n);
      expect(tap(s,seed)).toBe(0n);
      expect(rate(s)).toBeGreaterThan(0n);
      advance(passive,active);
      advance(s,active);
      expect(s.bal).toBe(passive.bal);
    }
  });
  it('matches arbitrary checkpoints through purchases, visitor expiry and closing the app',()=>{
    const s=read(300,1000000);
    for(let i=0;i<5;i++){ advance(s,500); tap(s,seed); }
    expect(s.tap[2]).toBeGreaterThan(1);
    const op=offer(s,'T',0,4n)!;
    expect(op.big).toBe(true);
    expect(purchase(s,op)).toBe(true);
    const through=copy(s);
    advance(through,75012345);
    let split=s;
    let ms=0;
    for(const dt of [7,5,499,30,7999,60,38,GRID,GRID-1,GRID+1,59*GRID,81]){
      advance(split,dt); ms+=dt;
      const prefs=migrated(legacy(300,1000000),300,300);
      split=validateMill({...prefs,'room.ledger':encode(split)},date).mill;
    }
    advance(split,75012345-ms);
    expect(encode(split)).toEqual(encode(through));
  });
  it('uses only monotonic time on the same boot and bounds a wall clock jump by actual work',()=>{
    const [device]=evidence().stamp;
    const boot='2'.padStart(32,'0');
    const forward=elapsedSince([device,boot,'40','1000'],[device,boot,'45','5000000']);
    expect(forward.ms).toBe(5);
    const rollback=elapsedSince(forward.stamp,[device,boot,'145','0']);
    expect(rollback.ms).toBe(100);
    const restart=elapsedSince(rollback.stamp,[device,'3'.padStart(32,'0'),'38','0']);
    expect(restart.ms).toBe(38);
    const elsewhere=elapsedSince(restart.stamp,[nonce('4'),nonce('5'),'1000','90000']);
    expect(elsewhere.ms).toBe(0);
    const s=read(10);
    const expected=forecast(s);
    for(let i=0;i<10;i++) advance(s,elapsedSince(elsewhere.stamp,[device,nonce('7'),'0','315360000000']).ms);
    expect(s.bal).toBe(expected);
  });

  it('counts sleep while a process survives without a boot count, ignoring wall time',()=>{
    const original = [nonce('5'),nonce('a'),'172000','100000000'] as const;
    const slept=elapsedSince([...original],[original[0],original[1],'43372000','90000000']);
    expect(slept.ms).toBe(43200000);
    expect(elapsedSince(slept.stamp,slept.stamp).ms).toBe(0);
  });
  it('never counts device uptime on a process restart or when boot information recovers',()=>{
    const [device,unknown]=evidence().stamp;
    const next=elapsedSince([device,unknown,'172000','4000'],[device,nonce('f'),'700000','4130']);
    expect(next.ms).toBe(130);
    const restored=elapsedSince(next.stamp,[device,'7'.padStart(32,'0'),'701250','4000']);
    expect(restored.ms).toBe(0);
    const stale=elapsedSince(restored.stamp,[device,restored.stamp[1],'701000','4150']);
    expect(stale.ms).toBe(0);
    expect(elapsedSince(stale.stamp,restored.stamp).ms).toBe(0);
  });
});

describe('shopping',()=>{
  it('counts unopened eggs without exposing a hire or granting their power a second time',()=>{
    const before=read(60,100000);
    const after=introduced(60,100000);
    expect(before.order.length).toBeGreaterThan(0);
    expect(market(before).some(o=>o.kind==='A')).toBe(false);
    expect(bundle(before,new Set()).rows.some(o=>o.kind==='A')).toBe(false);
    expect(offer(before,'A',0)).toBeNull();
    expect(offer(after,'A',0)).toBeTruthy();
    expect(after.order).toEqual(before.order);
    expect(after.bal).toBe(before.bal);
    expect(rate(after)).toBe(rate(before));
    expect(encode(after)).not.toHaveProperty('revealed');
  });
  it('prices each row from live levels and keeps every purchase productive',()=>{
    const s=introduced(100000,9_000_000_000_000_000);
    for(let i=0;i<10;i++){
      for(const op of market(s)){
        const draft=copy(s);
        if(!affordable(s,op))continue;
        expect(purchase(draft,op)).toBe(true);
        expect(purchase(draft,op)).toBe(false);
        expect(draft.bal+op.price*UNIT).toBe(s.bal);
        expect(rate(draft)).toBeGreaterThan(rate(s));
      }
      const result=bundle(s,new Set());
      if(!result.rows.length)break;
      expect(result.rows.every(op=>purchase(s,op))).toBe(true);
      expect(s).toEqual(result.after);
    }
    expect(market(s).length).toBeGreaterThan(0);
    expect(goal(s).power).toBeGreaterThan(s.power);
  });
  it('supports a pinned part, exact five-level quotes, bulk exclusion and endless goals',()=>{
    const s=read(300,9_000_000_000_000_000);
    const pin=offer(s,'M')!;
    s.pin=pinOf(pin);
    expect(goal(s)).toEqual(pin);
    const next=offer(s,'T',0,5n)!;
    const split=copy(s);
    for(let i=0;i<5;i++)purchase(split,offer(split,'T')!);
    purchase(s,next);
    expect(s).toEqual(split);
    purchase(s,pin);
    expect(s.pin).toBeNull();
    const pack=bundle(s,new Set(['T0']));
    expect(pack.rows.length).toBeGreaterThan(1);
    expect(pack.after.tools[0]).toBe(s.tools[0]);
    expect(pack.after.bal).toBe(s.bal-pack.price*UNIT);
    for(let j=0;j<150;j++){
      const next=offer(s,'B')!;
      const old=s.power;
      s.bal=next.price*UNIT;
      expect(purchase(s,next)).toBe(true);
      expect(s.power).toBeGreaterThan(old);
    }
    expect(offer(s,'B')!.price).toBeGreaterThan(10n**100n);
  });
  it('lets an expensive hire and a milestone visibly change live production',()=>{
    const s:Mill=introduced(110000,9_000_000_000_000_000);
    let special=false;
    for(let i=0;i<s.order.length;i++){
      const op=offer(s,'A',i)!;
      if(op.exceptional){
        special=true;
        expect(op.power-s.power).toBeGreaterThan(0n);
        expect(op.big || op.exceptional).toBe(true);
        break;
      }
      expect(purchase(s,op)).toBe(true);
    }
    expect(special).toBe(true);
  });
});

import { useEffect, useRef, useState } from 'react';
import { STAT_POINTS_PER_LEVEL } from './raidBosses';
import {
  JOBS,
  activePetOf,
  bossDef,
  combatPower,
  hitsToKill,
  isBossStage,
  jobTier,
  levelInfo,
  petLevel,
  petOwned,
  type RaidState,
} from './raidRules';
import { HeroEmblem, RaidBossArt } from './raidArt';
import { CHESTS, PETS } from './raidItems';
import { PetArt } from './raidPetArt';
import { ChestArt } from './raidItemArt';
import { playRaidSound } from './raidSound';
import { requestRaidSection } from './raidStore';
import type { RaidReviewer } from './useRaidReviewer';
import './raid.css';

const COUNT_UP_MS = 600;

/** Pets met or evolved between `start` and `state`. */
const petNews = (start: RaidState, state: RaidState) =>
  PETS.map((p) => ({ id: p.id, stage: petLevel(state, p.id).stage, fresh: !petOwned(start, p.id) })).filter(
    (m) => petOwned(state, m.id) && (m.fresh || m.stage > petLevel(start, m.id).stage)
  );

/** Counts from `from` to `target` once (spec §4); shows the number at once without motion. */
export function useCountUp(target: number, animate: boolean, from = 0): number {
  const [shown, setShown] = useState(animate ? from : target);
  useEffect(() => {
    if (!animate) {
      setShown(target);
      return;
    }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / COUNT_UP_MS);
      setShown(Math.round(from + (target - from) * (1 - (1 - t) ** 3)));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, animate, from]);
  return shown;
}

function Stat({ label, value, animate, prefix = '' }: { label: string; value: number; animate: boolean; prefix?: string }) {
  const shown = useCountUp(value, animate);
  return (
    <div className="raid-loot-stat">
      <span className="raid-loot-num tabular">
        {prefix}
        {shown.toLocaleString()}
      </span>
      <span className="raid-loot-label">{label}</span>
    </div>
  );
}

function Before({ from, to, animate, unit = '' }: { from: number; to: number; animate: boolean; unit?: string }) {
  const shown = useCountUp(to, animate, from);
  return (
    <span className="tabular">
      {from.toLocaleString()}
      {unit} → <strong>{shown.toLocaleString()}</strong>
      {unit}
    </span>
  );
}

const pct = (x: number) => `${Math.floor(x / 10)}%`;
const haul = (r: { gold: number; dust: number; shards: number; cores: number }) =>
  [
    r.gold ? `골드 +${r.gold.toLocaleString()}` : '',
    r.dust ? `룬 가루 +${r.dust}` : '',
    r.shards ? `기억 조각 +${r.shards}` : '',
    r.cores ? `코어 +${r.cores}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

/**
 * The end-of-queue block: what the session brought in, how much stronger the hero got, and
 * the big moments (level-up, 전직, raid clears) with larger art and a fanfare.
 */
export function RaidLoot({ raid, onForge }: { raid: RaidReviewer; onForge: () => void }) {
  const go = (section: string) => {
    requestRaidSection(section);
    onForge();
  };
  const { loot, motion, sound, state, start } = raid;
  const lv = levelInfo(state.xp);
  const startLevel = levelInfo(start.xp).level;
  const newJob = jobTier(lv.level) > jobTier(startLevel) ? jobTier(lv.level) : null;
  const powerFrom = combatPower(start);
  const powerTo = combatPower(state);
  // An ordinary monster of the current stage (a stage boss has 4× HP and would skew it).
  const refStage = isBossStage(state.stage) ? state.stage + 1 : state.stage;
  const hitsFrom = hitsToKill(start, refStage);
  const hitsTo = hitsToKill(state, refStage);
  const wins = loot.raids.filter((r) => r.won);
  const pets = petNews(start, state);
  const big = newJob !== null || lv.level > startLevel || wins.length > 0 || pets.length > 0;
  const chestCount = loot.chests.reduce((a, b) => a + b, 0);
  const companion = activePetOf(state);
  const bestChest = [...CHESTS].reverse().find((c) => loot.chests[c.id] > 0)?.id ?? 0;

  const playedRef = useRef(false);
  useEffect(() => {
    if (playedRef.current || !sound || !big || loot.answers === 0) return;
    playedRef.current = true;
    playRaidSound(wins.length > 0 ? 'raid' : 'levelup');
  }, [sound, big, loot.answers, wins.length]);

  if (loot.answers === 0) return null;
  return (
    <section className="amgi-card raid-loot" aria-label="오늘의 전리품">
      {(newJob !== null || lv.level > startLevel) && (
        <div className="raid-moment">
          <HeroEmblem job={jobTier(lv.level)} size={72} />
          <div>
            <p className="raid-moment-title">{newJob !== null ? `전직! ${JOBS[newJob]}` : '레벨 업!'}</p>
            <p className="raid-moment-text tabular">
              Lv {startLevel} → Lv {lv.level}
              {newJob !== null ? ' · 새 스킬을 배울 수 있어요' : ''}
            </p>
            <p className="raid-moment-haul tabular">
              스탯 포인트 +{STAT_POINTS_PER_LEVEL * (lv.level - startLevel)} · 스킬 포인트 +{lv.level - startLevel}
            </p>
            <button type="button" className="amgi-btn amgi-btn-secondary amgi-btn-sm raid-moment-link" onClick={() => go('hero')}>
              영웅 키우러 가기
            </button>
          </div>
        </div>
      )}

      {loot.raids.map((r, i) => {
        const b = bossDef(r.bossId);
        return (
          <div key={i} className={`raid-moment ${r.won ? 'is-win' : ''}`}>
            <RaidBossArt art={b.art} wall={b.wall} size={r.won ? 72 : 48} silhouette={false} />
            <div>
              <p className="raid-moment-title">
                {r.won ? (r.firstClear ? `${b.name} 첫 처치!` : `${b.name} 처치`) : `${b.name} 도전`}
              </p>
              <p className="raid-moment-text tabular">
                {r.won
                  ? r.firstClear
                    ? r.attempt <= 1
                      ? '첫 도전에 처치!'
                      : `${r.attempt}번째 도전 · 지난 최고 ${pct(r.prevBest)} → 처치`
                    : '다시 처치'
                  : `이번 ${pct(Math.round((1000 * (b.hp - r.hpLeft)) / b.hp))} · 최고 ${pct(state.raidBest[r.bossId] ?? 0)}`}
              </p>
              {haul(r.reward) && <p className="raid-moment-haul tabular">{haul(r.reward)}</p>}
            </div>
          </div>
        );
      })}

      {pets.map((m, i) => (
        <div key={m.id} className="raid-moment is-win">
          <PetArt species={m.id} stage={m.stage} size={72} />
          <div>
            <p className="raid-moment-title">
              {m.fresh ? `새 친구! ${PETS[m.id].names[m.stage]}` : `진화! ${PETS[m.id].names[m.stage]}`}
            </p>
            <p className="raid-moment-text">
              {!m.fresh
                ? `${PETS[m.id].names[m.stage - 1]}에서 진화했어요`
                : m.id === companion
                  ? '알에서 깨어나 영웅 곁을 지켜요'
                  : '알에서 깨어났어요'}
            </p>
            {i === pets.length - 1 && (
              <button type="button" className="amgi-btn amgi-btn-secondary amgi-btn-sm raid-moment-link" onClick={() => go('pets')}>
                펫 보러 가기
              </button>
            )}
          </div>
        </div>
      ))}

      {chestCount > 0 && (
        <div className="raid-moment is-chest">
          <ChestArt type={bestChest} size={56} />
          <div>
            <p className="raid-moment-title tabular">상자 {chestCount}개 획득!</p>
            <p className="raid-moment-text">
              {CHESTS.filter((c) => loot.chests[c.id] > 0)
                .map((c) => `${c.name} ${loot.chests[c.id]}`)
                .join(' · ')}
            </p>
            <button type="button" className="amgi-btn amgi-btn-secondary amgi-btn-sm raid-moment-link" onClick={() => go('chests')}>
              상자 열러 가기
            </button>
          </div>
        </div>
      )}

      <h3 className="raid-loot-title">오늘의 전리품</h3>
      <div className="raid-loot-grid">
        <Stat label="입힌 피해" value={loot.damage} animate={motion} />
        <Stat label={loot.bosses > 0 ? `처치 (보스 ${loot.bosses})` : '처치'} value={loot.kills} animate={motion} />
        <Stat label="최고 콤보" value={loot.bestCombo} animate={motion} />
        <Stat label="골드" value={loot.gold} animate={motion} prefix="+" />
        <Stat label="경험치" value={loot.xp} animate={motion} prefix="+" />
        <Stat label="코어" value={loot.cores} animate={motion} prefix="+" />
        {loot.dust > 0 && <Stat label="룬 가루" value={loot.dust} animate={motion} prefix="+" />}
        {loot.shards > 0 && <Stat label="기억 조각" value={loot.shards} animate={motion} prefix="+" />}
      </div>

      <div className="raid-growth">
        {powerTo > powerFrom && (
          <p className="raid-growth-row">
            <span>전투력</span>
            <Before from={powerFrom} to={powerTo} animate={motion} />
          </p>
        )}
        {hitsTo < hitsFrom && (
          <p className="raid-growth-row">
            <span>같은 몬스터 처치</span>
            <Before from={hitsFrom} to={hitsTo} animate={motion} unit="타" />
          </p>
        )}
        {companion >= 0 && petOwned(start, companion) && petLevel(state, companion).level > petLevel(start, companion).level && (
          <p className="raid-growth-row">
            <span>{PETS[companion].names[petLevel(state, companion).stage]} 레벨</span>
            <Before from={petLevel(start, companion).level} to={petLevel(state, companion).level} animate={motion} unit="" />
          </p>
        )}
        {(loot.expeditionDecks > 0 || loot.dailyClaimed > 0) && (
          <p className="raid-growth-row">
            <span>오늘</span>
            <span className="tabular">
              {[
                loot.expeditionDecks > 0 ? `원정 ${loot.expeditionDecks}덱` : '',
                loot.dailyClaimed > 0 ? `누적 보상 ${loot.dailyClaimed}단계` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </p>
        )}
      </div>

      <div className="raid-levelbar">
        <div className="raid-levelbar-row tabular">
          <span>Lv {lv.level}</span>
          <span>
            {lv.into.toLocaleString()} / {lv.need.toLocaleString()}
          </span>
        </div>
        <div
          className="amgi-progress amgi-progress-sm"
          role="progressbar"
          aria-label="다음 레벨까지"
          aria-valuemin={0}
          aria-valuemax={lv.need}
          aria-valuenow={lv.into}
        >
          <div className="amgi-progress-fill" style={{ width: `${(100 * lv.into) / lv.need}%` }} />
        </div>
      </div>
      <button type="button" className="amgi-btn amgi-btn-secondary amgi-btn-block" onClick={() => go('forge')}>
        대장간 가기
      </button>
    </section>
  );
}

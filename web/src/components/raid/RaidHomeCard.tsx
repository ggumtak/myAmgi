import { useEffect, useMemo, useState } from 'react';
import * as anki from '../../anki';
import { useApp } from '../../context/AppContext';
import { IconChevronRight } from '../../ui';
import { EXPEDITION, RELICS, RUNES } from './raidBosses';
import {
  JOBS,
  SKILLS,
  bossDef,
  canForge,
  canLearn,
  canRaiseRelic,
  canRaiseRune,
  chestsWaiting,
  chestsWaitingAll,
  combatPower,
  equipBest,
  eggCracks,
  incubating,
  petLevel,
  tripBack,
  dailyThreshold,
  jobTier,
  levelOf,
  nextBossId,
  statPointsFree,
} from './raidRules';
import { HeroEmblem, WeaponArt } from './raidArt';
import { CHESTS } from './raidItems';
import { ChestArt } from './raidItemArt';
import { EggArt, PetArt } from './raidPetArt';
import { raidSettings, useRaidSnapshot, useReducedMotion } from './raidStore';
import { ankiDay } from './useRaidReviewer';
import './raid.css';

/**
 * The compact raid card under the home goal card (spec §4, §7–§10): level, job and 전투력, the
 * next raid boss with the best result so far, today's expedition pips and the daily reward
 * bar. A dot marks the weapon when something can be raised. Hidden while the raid is off.
 */
export function RaidHomeCard() {
  const { prefs, info, resolvedTheme, navigate, collectionVersion } = useApp();
  const reduced = useReducedMotion();
  const { enabled } = useMemo(
    () => raidSettings(prefs, info, resolvedTheme === 'eink', reduced),
    [prefs, info, resolvedTheme, reduced]
  );
  const { state, ready } = useRaidSnapshot();
  const [rollover, setRollover] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void anki
      .getPreferences()
      .then((p) => !cancelled && setRollover(p.scheduling?.rollover ?? 4))
      .catch(() => !cancelled && setRollover(4));
    return () => {
      cancelled = true;
    };
  }, [enabled, collectionVersion]);

  if (!enabled || !ready) return null;
  const level = levelOf(state.xp);
  const job = jobTier(level);
  const growReady =
    canForge(state) ||
    RUNES.some((r) => canRaiseRune(state, r.id)) ||
    RELICS.some((r) => canRaiseRelic(state, r.id)) ||
    SKILLS.some((s) => canLearn(state, s.id)) ||
    statPointsFree(state) > 0 ||
    equipBest(state, 0) !== state;
  const nextId = nextBossId(state);
  const next = bossDef(nextId);
  const best = state.raidBest[nextId] ?? 0;
  const today = rollover === null ? null : ankiDay(Date.now(), rollover);
  const decks = today !== null && state.expedition.day === today ? state.expedition.decks.length : 0;
  const hits = today !== null && state.daily.day === today ? state.daily.hits : 0;
  const claimed = today !== null && state.daily.day === today ? state.daily.claimed : 0;
  const goal = dailyThreshold(claimed);
  const prevGoal = claimed > 0 ? dailyThreshold(claimed - 1) : 0;
  const power = combatPower(state);
  const chests = chestsWaitingAll(state);
  // A pet back from its trip waits to be greeted.
  const back = state.petTrips.find((t) => tripBack(state, t))?.species ?? -1;
  // The cracking egg, so each session's answers are seen bringing the next pet closer.
  const egg = incubating(state) ? eggCracks(state) : -1;
  const bestChest = [...CHESTS].reverse().find((c) => chestsWaiting(state, c.id) > 0)?.id ?? 0;
  const target = state.challenge
    ? `${bossDef(state.challenge.bossId).name} 도전 중 · 남은 공격 ${state.challenge.answersLeft}`
    : `다음 목표: ${next.name}${best > 0 ? ` · 최고 ${Math.floor(best / 10)}%` : ''}`;

  return (
    <button
      type="button"
      className="amgi-card amgi-card-pressable raid-home"
      aria-label={`기억 레이드: Lv ${level} ${JOBS[job]}, 전투력 ${power}, ${target}, 원정 ${decks}덱, 오늘 ${hits}장${
        chests > 0 ? `, 열 상자 ${chests}개` : ''
      }${egg >= 0 ? ', 알이 깨어나는 중' : ''}${back >= 0 ? ', 여행에서 돌아온 펫이 있어요' : ''
      }${growReady ? ', 강화할 수 있는 것이 있어요' : ''}`}
      onClick={() => navigate('#/raid')}
    >
      <span className="raid-home-top">
        <HeroEmblem job={job} size={44} />
        <span className="raid-home-body">
          <span className="raid-home-title tabular">
            Lv {level} {JOBS[job]}
          </span>
          <span className="raid-home-sub tabular">전투력 {power.toLocaleString()}</span>
          <span className="raid-home-target">{target}</span>
        </span>
        <span className="raid-home-forge">
          <WeaponArt form={state.weaponForm} plus={state.weaponPlus} size={30} />
          {growReady && <span className="raid-dot" aria-hidden="true" />}
        </span>
        <IconChevronRight size={20} className="raid-home-chevron" aria-hidden="true" />
      </span>
      <span className="raid-home-today tabular" aria-hidden="true">
        <span className="raid-home-left">
          <span className="raid-pips">
            {EXPEDITION.shards.map((_, i) => (
              <i key={i} className={i < decks ? 'is-on' : ''} />
            ))}
          </span>
          {egg >= 0 && <EggArt cracks={egg} size={22} className="raid-home-egg" />}
          {back >= 0 && (
            <span className="raid-home-chest raid-home-pet">
              <PetArt species={back} stage={petLevel(state, back).stage} size={22} />!
            </span>
          )}
          {chests > 0 && (
            <span className="raid-home-chest">
              <ChestArt type={bestChest} size={22} />
              {chests}
            </span>
          )}
        </span>
        <span className="raid-home-daily">
          오늘 {hits}장 · 다음 {goal}
        </span>
        <span className="raid-home-dailybar">
          <span style={{ width: `${Math.min(100, (100 * (hits - prevGoal)) / (goal - prevGoal))}%` }} />
        </span>
      </span>
    </button>
  );
}

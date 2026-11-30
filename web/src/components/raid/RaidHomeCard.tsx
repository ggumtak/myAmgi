import { useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { IconChevronRight } from '../../ui';
import { JOBS, canForge, gold, heroTitle, jobTier, levelOf, skillPointsFree, weaponLabel } from './raidRules';
import { CoinIcon, HeroEmblem, WeaponArt } from './raidArt';
import { raidSettings, useRaidSnapshot, useReducedMotion } from './raidStore';
import './raid.css';

/** The compact raid card under the home goal card (spec §4, §7). Hidden while the raid is off. */
export function RaidHomeCard() {
  const { prefs, info, resolvedTheme, navigate } = useApp();
  const reduced = useReducedMotion();
  const { enabled } = useMemo(
    () => raidSettings(prefs, info, resolvedTheme === 'eink', reduced),
    [prefs, info, resolvedTheme, reduced]
  );
  const { state, ready } = useRaidSnapshot();
  if (!enabled || !ready) return null;
  const level = levelOf(state.xp);
  const job = jobTier(level);
  const forgeReady = canForge(state);
  const points = skillPointsFree(state);
  return (
    <button
      type="button"
      className="amgi-card amgi-card-pressable raid-home"
      aria-label={`기억 레이드: Lv ${level} ${JOBS[job]}, ${weaponLabel(state)}, ${state.stage}단계, 골드 ${gold(state)}${
        forgeReady ? ', 강화 가능' : ''
      }${points > 0 ? `, 스킬 포인트 ${points}` : ''}`}
      onClick={() => navigate('#/raid')}
    >
      <HeroEmblem job={job} size={40} />
      <span className="raid-home-body">
        <span className="raid-home-title tabular">
          Lv {level} {JOBS[job]} · {heroTitle(level)}
        </span>
        <span className="raid-home-sub tabular">
          {weaponLabel(state)} · {state.stage.toLocaleString()}단계 ·
          <CoinIcon size={15} />
          {gold(state).toLocaleString()}
        </span>
      </span>
      {points > 0 && <span className="raid-dot" aria-hidden="true" title="스킬 포인트" />}
      <span className="raid-home-forge">
        <WeaponArt form={state.weaponForm} size={30} />
        {forgeReady && <span className="raid-dot" aria-hidden="true" />}
      </span>
      <IconChevronRight size={20} className="raid-home-chevron" aria-hidden="true" />
    </button>
  );
}

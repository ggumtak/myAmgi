import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { IconArrowLeft, IconPlus, LoadingState, SheetOrDialog } from '../../ui';
import {
  JOBS,
  RAID,
  SKILLS,
  SPECIES,
  canForge,
  canLearn,
  canResetSkills,
  cores,
  forge,
  forgeAction,
  gold,
  heroAttack,
  heroTitle,
  jobTier,
  learn,
  levelInfo,
  nextWeapon,
  regionOf,
  resetCost,
  resetSkills,
  skillPointsFree,
  skillPointsSpent,
  weaponAttack,
  weaponLabel,
} from './raidRules';
import { CoinIcon, CoreIcon, HeroEmblem, MonsterArt, SkillIcon, WeaponArt } from './raidArt';
import { playRaidSound, primeRaidSound } from './raidSound';
import {
  RAID_ENABLED_PREF,
  RAID_JOB_SEEN_PREF,
  commitRaid,
  raidSettings,
  useRaidSnapshot,
  useReducedMotion,
} from './raidStore';
import './raid.css';

const TICK_MS = 400;

/** A number that ticks from its last value to the new one (static without motion). */
function Ticking({ value, animate }: { value: number; animate: boolean }) {
  const [shown, setShown] = useState(value);
  const fromRef = useRef(value);
  useEffect(() => {
    const from = fromRef.current;
    fromRef.current = value;
    if (!animate || from === value) {
      setShown(value);
      return;
    }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / TICK_MS);
      setShown(Math.round(from + (value - from) * t));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, animate]);
  return <>{shown.toLocaleString()}</>;
}

/** `#/raid`: 영웅 → 대장간 → 스킬 → 도감 (spec §4, §7). */
export function RaidView() {
  const { prefs, info, resolvedTheme, setPref, goBack } = useApp();
  const reduced = useReducedMotion();
  const eink = resolvedTheme === 'eink';
  const settings = useMemo(() => raidSettings(prefs, info, eink, reduced), [prefs, info, eink, reduced]);
  const motion = settings.motion && !eink && !reduced;
  const { state, ready } = useRaidSnapshot();
  const [hammerSeq, setHammerSeq] = useState(0);
  const [resetOpen, setResetOpen] = useState(false);

  useEffect(() => {
    if (settings.enabled && settings.sound) return primeRaidSound();
  }, [settings.enabled, settings.sound]);

  // Job advancement is announced here once (and on the session-end screen), never in review.
  const lv = levelInfo(state.xp);
  const job = jobTier(lv.level);
  const seenRaw = prefs[RAID_JOB_SEEN_PREF];
  const seen = typeof seenRaw === 'number' ? seenRaw : 0;
  const [announce, setAnnounce] = useState<number | null>(null);
  useEffect(() => {
    if (!ready || !settings.enabled || job <= seen) return;
    setAnnounce(job);
    void setPref(RAID_JOB_SEEN_PREF, job);
  }, [ready, settings.enabled, job, seen, setPref]);

  const topbar = (
    <header className="amgi-topbar has-back">
      <div className="amgi-topbar-left">
        <button
          type="button"
          className="amgi-btn amgi-btn-ghost amgi-btn-icon"
          aria-label="뒤로 가기"
          onClick={() => goBack('#/decks')}
        >
          <IconArrowLeft size={24} />
        </button>
        <h1 className="amgi-topbar-title">기억 레이드</h1>
      </div>
    </header>
  );

  if (!settings.enabled) {
    return (
      <div className="raid-view-root">
        {topbar}
        <div className="raid-view-body">
          <div className="amgi-state raid-off">
            <h2 className="amgi-state-title">기억 레이드가 꺼져 있어요</h2>
            <p className="amgi-state-body">켜면 카드를 맞힐 때마다 영웅이 몬스터를 공격해요.</p>
            <button
              type="button"
              className="amgi-btn amgi-btn-primary"
              onClick={() => void setPref(RAID_ENABLED_PREF, true)}
            >
              기억 레이드 켜기
            </button>
          </div>
        </div>
      </div>
    );
  }
  if (!ready) {
    return (
      <div className="raid-view-root">
        {topbar}
        <LoadingState fill label="레이드를 불러오는 중…" />
      </div>
    );
  }

  const region = regionOf(state.stage);
  const regionDone = state.stage - region.firstStage;
  const action = forgeAction(state);
  const after = nextWeapon(state);
  const attackNow = Math.round(heroAttack(state));
  const attackAfter = Math.round(
    attackNow - weaponAttack(state.weaponForm, state.weaponPlus) + weaponAttack(after.weaponForm, after.weaponPlus)
  );
  const affordable = canForge(state);
  const goldShort = Math.max(0, action.gold - gold(state));
  const coresShort = action.kind === 'evolve' ? Math.max(0, action.cores - cores(state)) : 0;
  const free = skillPointsFree(state);

  const doForge = () => {
    const next = forge(state);
    if (next === state) return;
    commitRaid(next);
    setHammerSeq((n) => n + 1);
    if (settings.sound) playRaidSound('forge');
  };

  return (
    <div className="raid-view-root" data-testid="raid-view">
      {topbar}
      <div className="raid-view-body">
        {announce !== null && (
          <p className="raid-news" role="status">
            전직 완료! 이제 {JOBS[announce]}입니다.{' '}
            {SKILLS.filter((s) => s.tier === announce).length > 0 &&
              `새 스킬: ${SKILLS.filter((s) => s.tier === announce)
                .map((s) => s.name)
                .join(', ')}`}
          </p>
        )}

        <h2 className="amgi-section-label">영웅</h2>
        <section className="amgi-card">
          <div className="raid-hero">
            <HeroEmblem job={job} size={64} />
            <div className="raid-hero-main">
              <p className="raid-hero-level tabular">Lv {lv.level}</p>
              <p className="raid-hero-title">
                {JOBS[job]} · {heroTitle(lv.level)}
              </p>
            </div>
          </div>
          <div className="raid-levelbar">
            <div className="raid-levelbar-row tabular">
              <span>경험치</span>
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
          <div className="raid-totals">
            <div className="raid-loot-stat">
              <span className="raid-loot-num tabular">{state.kills.toLocaleString()}</span>
              <span className="raid-loot-label">처치</span>
            </div>
            <div className="raid-loot-stat">
              <span className="raid-loot-num tabular">{state.bossKills.toLocaleString()}</span>
              <span className="raid-loot-label">보스</span>
            </div>
            <div className="raid-loot-stat">
              <span className="raid-loot-num tabular">{state.bestCombo.toLocaleString()}</span>
              <span className="raid-loot-label">최고 콤보</span>
            </div>
          </div>
          <div className="raid-region">
            <div className="raid-region-row">
              <span>{region.name}</span>
              <span className="tabular">
                {state.stage.toLocaleString()}단계 · {regionDone + 1}/{RAID.regionStages}
              </span>
            </div>
            <div
              className="amgi-progress amgi-progress-sm"
              role="progressbar"
              aria-label={`${region.name} 진행`}
              aria-valuemin={0}
              aria-valuemax={RAID.regionStages}
              aria-valuenow={regionDone}
            >
              <div className="amgi-progress-fill" style={{ width: `${(100 * regionDone) / RAID.regionStages}%` }} />
            </div>
          </div>
        </section>

        <h2 className="amgi-section-label">대장간</h2>
        <section className="amgi-card raid-forge">
          <div className={`raid-forge-art ${motion && hammerSeq ? 'is-hammering' : ''}`} key={hammerSeq}>
            <WeaponArt form={state.weaponForm} size={112} />
            {motion && hammerSeq > 0 && <span className="raid-forge-spark" aria-hidden="true" />}
          </div>
          <p className="raid-forge-name">{weaponLabel(state)}</p>
          <p className="raid-forge-atk tabular">
            공격력 <strong><Ticking value={attackNow} animate={motion} /></strong> →{' '}
            <span className="raid-forge-next">{attackAfter.toLocaleString()}</span>
          </p>
          <p className="raid-wallet tabular">
            <span>
              <CoinIcon size={18} />
              {gold(state).toLocaleString()}
            </span>
            <span>
              <CoreIcon size={18} />
              {cores(state).toLocaleString()}
            </span>
          </p>
          <div className="raid-forge-actions">
            <button
              type="button"
              className={`amgi-btn amgi-btn-lg amgi-btn-block ${action.kind === 'evolve' ? 'amgi-btn-blue' : 'amgi-btn-primary'}`}
              disabled={!affordable}
              onClick={doForge}
            >
              {action.kind === 'evolve' ? '진화' : '강화'}
              <span className="tabular">
                · {action.gold.toLocaleString()} G{action.kind === 'evolve' ? ` · 코어 ${action.cores}` : ''}
              </span>
            </button>
            {!affordable && (
              <p className="raid-forge-hint tabular">
                {[goldShort > 0 ? `골드 ${goldShort.toLocaleString()}` : '', coresShort > 0 ? `코어 ${coresShort}` : '']
                  .filter(Boolean)
                  .join(', ')}{' '}
                더 필요해요{coresShort > 0 ? ' · 코어는 보스가 줘요' : ''}
              </p>
            )}
          </div>
        </section>

        <h2 className="amgi-section-label">스킬</h2>
        <section className="amgi-card amgi-card-list">
          <div className="raid-points">
            <span>
              스킬 포인트 <strong className="tabular">{free}</strong>
            </span>
            <button
              type="button"
              className="amgi-btn amgi-btn-ghost amgi-btn-sm"
              disabled={skillPointsSpent(state) === 0}
              onClick={() => setResetOpen(true)}
            >
              초기화
            </button>
          </div>
          {SKILLS.map((skill) => {
            const level = state.skills[skill.id] ?? 0;
            const locked = job < skill.tier;
            return (
              <div key={skill.id} className={`raid-skill ${locked ? 'is-locked' : ''}`}>
                <span className="raid-skill-badge">
                  <SkillIcon id={skill.id} />
                </span>
                <span className="raid-skill-body">
                  <span className="raid-skill-name">
                    {skill.name}
                    {level > 0 && (
                      <span className="raid-skill-lv tabular">
                        Lv {level}/{RAID.skillMaxLevel}
                      </span>
                    )}
                  </span>
                  <span className="raid-skill-desc tabular">
                    {locked
                      ? `${JOBS[skill.tier]} 전직 후 (Lv ${RAID.jobLevels[skill.tier]})`
                      : level >= RAID.skillMaxLevel
                        ? skill.describe(level)
                        : level > 0
                          ? `${skill.describe(level)} → 다음 ${skill.describe(level + 1)}`
                          : skill.describe(1)}
                  </span>
                </span>
                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-btn-icon"
                  aria-label={`${skill.name} 배우기`}
                  disabled={!canLearn(state, skill.id)}
                  onClick={() => commitRaid(learn(state, skill.id))}
                >
                  <IconPlus size={20} />
                </button>
              </div>
            );
          })}
        </section>

        <h2 className="amgi-section-label">도감</h2>
        <section className="amgi-card amgi-card-list">
          <div className="raid-codex">
            {SPECIES.map((sp) => {
              const seenSp = state.codex.includes(sp.id);
              return (
                <div key={sp.id} className={`raid-codex-tile ${seenSp ? '' : 'is-unseen'}`}>
                  <MonsterArt speciesId={sp.id} size={56} silhouette={!seenSp} />
                  <span className="raid-codex-name">{seenSp ? sp.name : '???'}</span>
                  {sp.boss && <span className="raid-codex-boss">보스</span>}
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <SheetOrDialog
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="스킬 초기화"
        footer={
          <>
            <button type="button" className="amgi-btn amgi-btn-secondary" onClick={() => setResetOpen(false)}>
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-danger"
              disabled={!canResetSkills(state)}
              onClick={() => {
                commitRaid(resetSkills(state));
                setResetOpen(false);
              }}
            >
              초기화 · {resetCost(state).toLocaleString()} G
            </button>
          </>
        }
      >
        <p className="amgi-prose amgi-sheet-text tabular">
          배운 스킬 {skillPointsSpent(state)}포인트를 모두 돌려받고 다시 배울 수 있어요. 골드{' '}
          {resetCost(state).toLocaleString()}이 들어요
          {gold(state) < resetCost(state) ? ` (지금 ${gold(state).toLocaleString()})` : ''}.
        </p>
      </SheetOrDialog>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { IconArrowLeft, IconPlus, LoadingState, SheetOrDialog } from '../../ui';
import { RAID_BOSSES, RELICS, RUNES, STATS, statEffectValue } from './raidBosses';
import {
  JOBS,
  RAID,
  SKILL,
  SKILLS,
  SPECIES,
  WEAPON_NAMES,
  abandonChallenge,
  bossDef,
  canChallenge,
  canForge,
  canLearn,
  canRaiseRelic,
  canRaiseRune,
  canResetSkills,
  canResetStats,
  chestsWaitingAll,
  equipBest,
  codexKind,
  codexMilestones,
  combatPower,
  cores,
  dust,
  forge,
  forgeAction,
  gold,
  heroTitle,
  jobTier,
  learn,
  levelInfo,
  lightningChargeFor,
  masteryInfo,
  nextBossId,
  nextCodexMilestone,
  raiseRelic,
  raiseRune,
  regionOf,
  relicCap,
  relicCost,
  relicLevel,
  relicUnlocked,
  resetCost,
  resetSkills,
  resetStats,
  raiseStat,
  statPointsFree,
  statPointsSpent,
  runeCost,
  runeLevel,
  shards,
  skillLevel,
  skillLevelCost,
  skillPointsFree,
  skillPointsSpent,
  startChallenge,
  weaponLabel,
  type RaidState,
} from './raidRules';
import { CoinIcon, CoreIcon, HeroEmblem, MonsterArt, RaidBossArt, SkillIcon, WeaponArt } from './raidArt';
import { powerBands } from './raidSim';
import { getRaidGauges } from './raidSession';
import { playRaidSound, primeRaidSound } from './raidSound';
import {
  RAID_ENABLED_PREF,
  RAID_JOB_SEEN_PREF,
  commitRaid,
  raidSettings,
  takeRaidSection,
  useRaidSnapshot,
  useReducedMotion,
} from './raidStore';
import { useCountUp } from './RaidLoot';
import { RaidChests } from './RaidChests';
import { RaidGear } from './RaidGear';
import { RaidPets } from './RaidPets';
import { petsReady } from './raidPet';
import { KIND_NUMBER, KIND_SHORT, KIND_TEXT } from './raidText';
import './raid.css';

const SECTIONS = [
  { id: 'hero', label: '영웅' },
  { id: 'forge', label: '대장간' },
  { id: 'gear', label: '장비' },
  { id: 'pets', label: '펫' },
  { id: 'chests', label: '상자' },
  { id: 'relics', label: '유물' },
  { id: 'skills', label: '스킬' },
  { id: 'raid', label: '레이드' },
  { id: 'codex', label: '도감' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

const CODEX_KIND_TEXT = { attack: '공격', gold: '골드', xp: '경험치' } as const;

const pct = (x: number) => `${Math.floor(x / 10)}%`;

/** `#/raid`: 영웅 · 대장간(강화/진화/룬) · 유물 · 스킬 · 레이드 · 도감 (spec §4, §7, §8, §10). */
export function RaidView() {
  const { prefs, info, resolvedTheme, setPref, goBack } = useApp();
  const reduced = useReducedMotion();
  const eink = resolvedTheme === 'eink';
  const settings = useMemo(() => raidSettings(prefs, info, eink, reduced), [prefs, info, eink, reduced]);
  const motion = settings.motion && !eink && !reduced;
  const { state, ready } = useRaidSnapshot();
  const [hammerSeq, setHammerSeq] = useState(0);
  const [evolvedFrom, setEvolvedFrom] = useState<number | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [statResetOpen, setStatResetOpen] = useState(false);
  const [change, setChange] = useState<{ from: number; to: number; seq: number } | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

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
    if (settings.sound) playRaidSound('levelup');
  }, [ready, settings.enabled, settings.sound, job, seen, setPref]);

  // A session-end link may name the section to open at.
  useEffect(() => {
    if (!ready || !settings.enabled) return;
    const id = takeRaidSection();
    if (id) bodyRef.current?.querySelector(`#raid-${id}`)?.scrollIntoView({ block: 'start' });
  }, [ready, settings.enabled]);

  const power = combatPower(state);
  const shownPower = useCountUp(power, motion && change !== null, change?.from ?? power);

  const topbar = (
    <header className="amgi-topbar has-back">
      <div className="amgi-topbar-left">
        <button type="button" className="amgi-btn amgi-btn-ghost amgi-btn-icon" aria-label="뒤로 가기" onClick={() => goBack('#/decks')}>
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
            <button type="button" className="amgi-btn amgi-btn-primary" onClick={() => void setPref(RAID_ENABLED_PREF, true)}>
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

  /** Every growth action: commit, its sound (unless the caller plays its own), 전투력 before → after. */
  const grow = (next: RaidState, sound: 'forge' | 'reward' | null = 'reward') => {
    if (next === state) return;
    commitRaid(next);
    const to = combatPower(next);
    if (to !== power || sound !== null) setChange({ from: power, to, seq: (change?.seq ?? 0) + 1 });
    if (settings.sound && sound) playRaidSound(sound);
  };

  const action = forgeAction(state);
  const forgeOk = canForge(state);
  const runeOk = RUNES.some((r) => canRaiseRune(state, r.id));
  const relicOk = RELICS.some((r) => canRaiseRelic(state, r.id));
  const free = skillPointsFree(state);
  const nextId = nextBossId(state);
  const nextBands = powerBands(nextId);
  const raidOk = !state.challenge && power >= nextBands.min;
  const dots: Record<SectionId, boolean> = {
    hero: statPointsFree(state) > 0,
    forge: forgeOk || runeOk,
    gear: equipBest(state, 0) !== state,
    pets: petsReady(state),
    chests: chestsWaitingAll(state) > 0,
    relics: relicOk,
    skills: SKILLS.some((s) => canLearn(state, s.id)),
    raid: raidOk,
    codex: false,
  };
  const region = regionOf(state.stage);
  const regionDone = state.stage - region.firstStage;
  const mastery = masteryInfo(state.hits);
  const gauges = getRaidGauges();
  const boltNeed = lightningChargeFor(state);

  const doForge = () => {
    const next = forge(state);
    if (next === state) return;
    if (next.weaponForm > state.weaponForm) setEvolvedFrom(state.weaponForm);
    setHammerSeq((n) => n + 1);
    grow(next, 'forge');
  };

  const jump = (id: SectionId) => {
    const el = bodyRef.current?.querySelector(`#raid-${id}`);
    el?.scrollIntoView({ behavior: motion ? 'smooth' : 'auto', block: 'start' });
  };

  const bandTone = (bossId: number) => {
    const b = powerBands(bossId);
    return power >= b.recommended ? 'is-above' : power >= b.min ? 'is-between' : 'is-below';
  };
  const bandText = { 'is-above': '권장 이상', 'is-between': '도전 가능', 'is-below': '최소 미만' } as const;

  const bossCard = (id: number, featured: boolean) => {
    const b = bossDef(id);
    const bands = powerBands(id);
    const tone = bandTone(id);
    const clears = id < RAID_BOSSES.length ? state.raidClears[id] ?? 0 : 0;
    const attempts = id < RAID_BOSSES.length ? state.raidAttempts[id] ?? 0 : 0;
    const best = id < RAID_BOSSES.length ? state.raidBest[id] ?? 0 : 0;
    const armed = state.challenge?.bossId === id;
    return (
      <div key={id} className={`raid-boss ${featured ? 'is-featured' : ''} ${b.wall ? 'is-wall' : ''}`}>
        <RaidBossArt art={b.art} wall={b.wall} size={featured ? 88 : 48} />
        <div className="raid-boss-body">
          <p className="raid-boss-name">
            {b.wall && <span className="raid-badge">관문 보스</span>}
            {b.name}
          </p>
          <p className="raid-boss-meta tabular">
            HP {b.hp.toLocaleString()} · {b.answers}회 공격
            {clears > 0 ? ` · 처치 ${clears}회` : attempts > 0 ? ` · 도전 ${attempts}회 · 최고 ${pct(best)}` : ''}
          </p>
          <p className={`raid-boss-power tabular ${tone}`}>
            최소 {bands.min.toLocaleString()} · 권장 {bands.recommended.toLocaleString()} · 내 전투력{' '}
            <strong>{power.toLocaleString()}</strong> <span className="raid-boss-tone">{bandText[tone]}</span>
          </p>
          {featured && attempts > 0 && clears === 0 && (
            <div className="amgi-progress amgi-progress-sm raid-boss-best" aria-label={`최고 기록 ${pct(best)}`}>
              <div className="amgi-progress-fill" style={{ width: `${best / 10}%` }} />
            </div>
          )}
        </div>
        {armed ? (
          <span className="raid-badge is-armed">도전 중</span>
        ) : (
          <button
            type="button"
            className={`amgi-btn amgi-btn-sm ${featured ? 'amgi-btn-primary' : 'amgi-btn-secondary'}`}
            disabled={!canChallenge(state, id)}
            onClick={() => grow(startChallenge(state, id, Date.now()))}
          >
            {clears > 0 ? '다시 도전' : '도전'}
          </button>
        )}
      </div>
    );
  };

  const cleared = RAID_BOSSES.filter((b) => (state.raidClears[b.id] ?? 0) > 0).map((b) => b.id).reverse();

  return (
    <div className="raid-view-root" data-testid="raid-view">
      {topbar}
      <div className="raid-tabs-wrap">
        <nav className="raid-tabs" aria-label="기억 레이드 구역">
          {SECTIONS.map((s) => (
            <button key={s.id} type="button" className="amgi-chip raid-tab" onClick={() => jump(s.id)}>
              {s.label}
              {dots[s.id] && <span className="raid-dot" aria-label="할 수 있는 것이 있어요" />}
            </button>
          ))}
        </nav>
      </div>
      <div className="raid-view-body" ref={bodyRef}>
        {announce !== null && (
          <div className="raid-moment is-win" role="status">
            <HeroEmblem job={announce} size={72} />
            <div>
              <p className="raid-moment-title">전직 완료! {JOBS[announce]}</p>
              <p className="raid-moment-text">
                {SKILLS.filter((s) => s.tier === announce).length > 0
                  ? `새 스킬: ${SKILLS.filter((s) => s.tier === announce).map((s) => s.name).join(', ')}`
                  : '더 강해졌어요'}
              </p>
            </div>
          </div>
        )}

        <h2 className="amgi-section-label" id="raid-hero">영웅</h2>
        <section className="amgi-card">
          <div className="raid-hero">
            <HeroEmblem job={job} size={64} />
            <div className="raid-hero-main">
              <p className="raid-hero-level tabular">Lv {lv.level}</p>
              <p className="raid-hero-title">
                {JOBS[job]} · {heroTitle(lv.level)}
              </p>
            </div>
            <div className="raid-power">
              <span className="raid-power-label">전투력</span>
              <span className="raid-power-num tabular">{shownPower.toLocaleString()}</span>
            </div>
          </div>
          {change && (
            <p className="raid-power-change tabular" key={change.seq} role="status">
              전투력 {change.from.toLocaleString()} → {change.to.toLocaleString()} (+{(change.to - change.from).toLocaleString()})
            </p>
          )}
          <div className="raid-levelbar">
            <div className="raid-levelbar-row tabular">
              <span>경험치</span>
              <span>
                {lv.into.toLocaleString()} / {lv.need.toLocaleString()}
              </span>
            </div>
            <div className="amgi-progress amgi-progress-sm" role="progressbar" aria-label="다음 레벨까지" aria-valuemin={0} aria-valuemax={lv.need} aria-valuenow={lv.into}>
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
            <div className="amgi-progress amgi-progress-sm" role="progressbar" aria-label={`${region.name} 진행`} aria-valuemin={0} aria-valuemax={RAID.regionStages} aria-valuenow={regionDone}>
              <div className="amgi-progress-fill" style={{ width: `${(100 * regionDone) / RAID.regionStages}%` }} />
            </div>
          </div>
          <div className="raid-stats">
            <div className="raid-points">
              <span>
                스탯 포인트 <strong className="tabular">{statPointsFree(state)}</strong>
              </span>
              <button
                type="button"
                className="amgi-btn amgi-btn-ghost amgi-btn-sm"
                disabled={statPointsSpent(state) === 0}
                onClick={() => setStatResetOpen(true)}
              >
                초기화
              </button>
            </div>
            {STATS.map((st) => {
              const pts = state.stats[st.id] ?? 0;
              const main = st.effects[0];
              const free = statPointsFree(state);
              // The exact gain of the next points, so a spend is seen before it is made.
              const gainOf = (n: number) => statEffectValue(main, pts + n) - statEffectValue(main, pts);
              const gain = (n: number) => KIND_SHORT[main.kind](gainOf(n));
              return (
                <div key={st.id} className="raid-skill raid-stat">
                  <span className="raid-skill-body">
                    <span className="raid-skill-name">
                      {st.name}
                      <span className="raid-skill-lv tabular">{pts}</span>
                    </span>
                    <span className="raid-skill-desc tabular">
                      {st.effects.map((e) => KIND_TEXT[e.kind](statEffectValue(e, pts))).join(' · ')}
                    </span>
                  </span>
                  {[1, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className="amgi-btn amgi-btn-secondary amgi-btn-sm raid-stat-btn"
                      aria-label={`${st.name} ${n} 올리기: ${gain(n)}`}
                      disabled={free < n}
                      onClick={() => grow(raiseStat(state, st.id, n))}
                    >
                      <span className="raid-stat-btn-n tabular">+{n}</span>
                      <span className="raid-stat-btn-gain tabular">+{KIND_NUMBER[main.kind](gainOf(n))}</span>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </section>

        <h2 className="amgi-section-label" id="raid-forge">대장간</h2>
        <section className="amgi-card raid-forge">
          {evolvedFrom !== null ? (
            <div className="raid-evolve" role="status">
              <WeaponArt form={evolvedFrom} plus={10} size={72} />
              <span className="raid-evolve-arrow" aria-hidden="true">→</span>
              <div className={`raid-forge-art ${motion ? 'is-hammering' : ''}`} key={hammerSeq}>
                <WeaponArt form={state.weaponForm} plus={state.weaponPlus} size={112} />
              </div>
            </div>
          ) : (
            <div className={`raid-forge-art ${motion && hammerSeq ? 'is-hammering' : ''}`} key={hammerSeq}>
              <WeaponArt form={state.weaponForm} plus={state.weaponPlus} size={112} />
              {motion && hammerSeq > 0 && <span className="raid-forge-spark" aria-hidden="true" />}
            </div>
          )}
          <p className="raid-forge-name">
            {evolvedFrom !== null ? `진화! ${WEAPON_NAMES[evolvedFrom]} → ` : ''}
            {weaponLabel(state)}
          </p>
          <div className="raid-mastery">
            <div className="raid-levelbar-row tabular">
              <span>숙련도 {mastery.level} · 공격력 +{mastery.level}%</span>
              <span>
                {mastery.into} / {mastery.need}
              </span>
            </div>
            <div className="amgi-progress amgi-progress-sm" aria-label="다음 숙련도까지">
              <div className="amgi-progress-fill" style={{ width: `${(100 * mastery.into) / mastery.need}%` }} />
            </div>
          </div>
          <p className="raid-wallet tabular">
            <span>
              <CoinIcon size={18} />
              {gold(state).toLocaleString()}
            </span>
            <span>
              <CoreIcon size={18} />
              {cores(state).toLocaleString()}
            </span>
            <span className="raid-wallet-dust">룬 가루 {dust(state).toLocaleString()}</span>
          </p>
          <div className="raid-forge-actions">
            <button
              type="button"
              className={`amgi-btn amgi-btn-lg amgi-btn-block ${action.kind === 'evolve' ? 'amgi-btn-blue' : 'amgi-btn-primary'}`}
              disabled={!forgeOk}
              onClick={doForge}
            >
              {action.kind === 'evolve' ? '진화' : '강화'}
              <span className="tabular">
                · {action.gold.toLocaleString()} G{action.kind === 'evolve' ? ` · 코어 ${action.cores}` : ''}
              </span>
            </button>
            {!forgeOk && (
              <p className="raid-forge-hint tabular">
                {[
                  gold(state) < action.gold ? `골드 ${(action.gold - gold(state)).toLocaleString()}` : '',
                  action.kind === 'evolve' && cores(state) < action.cores ? `코어 ${action.cores - cores(state)}` : '',
                ]
                  .filter(Boolean)
                  .join(', ')}{' '}
                더 필요해요
              </p>
            )}
          </div>
          <div className="raid-runes">
            {RUNES.map((r) => (
              <div key={r.id} className="raid-skill">
                <span className="raid-skill-body">
                  <span className="raid-skill-name">
                    {r.name}
                    <span className="raid-skill-lv tabular">Lv {runeLevel(state, r.id)}</span>
                  </span>
                  <span className="raid-skill-desc tabular">
                    {KIND_TEXT[r.kind](r.perLevel * runeLevel(state, r.id))} · 다음 {runeCost(runeLevel(state, r.id)).toLocaleString()} 가루
                  </span>
                </span>
                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-btn-icon"
                  aria-label={`${r.name} 올리기`}
                  disabled={!canRaiseRune(state, r.id)}
                  onClick={() => grow(raiseRune(state, r.id), 'forge')}
                >
                  <IconPlus size={20} />
                </button>
              </div>
            ))}
          </div>
        </section>

        <h2 className="amgi-section-label" id="raid-gear">장비</h2>
        <RaidGear state={state} commit={(next) => grow(next, null)} />

        <h2 className="amgi-section-label" id="raid-pets">펫</h2>
        <RaidPets state={state} sound={settings.sound} commit={(next) => grow(next, null)} />

        <h2 className="amgi-section-label" id="raid-chests">상자</h2>
        <RaidChests state={state} motion={motion} sound={settings.sound} commit={(next) => grow(next, null)} />

        <h2 className="amgi-section-label" id="raid-relics">
          유물 <span className="tabular">· 기억 조각 {shards(state).toLocaleString()}</span>
        </h2>
        <section className="amgi-card amgi-card-list">
          {RELICS.map((r) => {
            const open = relicUnlocked(state, r.id);
            const level = relicLevel(state, r.id);
            const holder = RAID_BOSSES.find((b) => b.relicId === r.id);
            return (
              <div key={r.id} className={`raid-skill ${open ? '' : 'is-locked'}`}>
                <span className="raid-skill-body">
                  <span className="raid-skill-name">
                    {r.name}
                    {open && (
                      <span className="raid-skill-lv tabular">
                        Lv {level}/{relicCap(state, r.id)}
                      </span>
                    )}
                  </span>
                  <span className="raid-skill-desc tabular">
                    {open
                      ? `${KIND_TEXT[r.kind](r.kind === 'charge' ? Math.floor(level / r.perLevel) : r.perLevel * level)}${
                          level < relicCap(state, r.id) ? ` · 다음 ${relicCost(level)} 조각` : ' · 최대'
                        }`
                      : `${holder ? holder.name : '레이드 보스'} 첫 처치로 열려요`}
                  </span>
                </span>
                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-btn-icon"
                  aria-label={`${r.name} 올리기`}
                  disabled={!canRaiseRelic(state, r.id)}
                  onClick={() => grow(raiseRelic(state, r.id))}
                >
                  <IconPlus size={20} />
                </button>
              </div>
            );
          })}
        </section>

        <h2 className="amgi-section-label" id="raid-skills">스킬</h2>
        <section className="amgi-card amgi-card-list">
          <div className="raid-points">
            <span>
              스킬 포인트 <strong className="tabular">{free}</strong>
            </span>
            <button type="button" className="amgi-btn amgi-btn-ghost amgi-btn-sm" disabled={skillPointsSpent(state) === 0} onClick={() => setResetOpen(true)}>
              초기화
            </button>
          </div>
          {SKILLS.map((skill) => {
            const level = state.skills[skill.id] ?? 0;
            const locked = job < skill.tier;
            return (
              <div key={skill.id} className={`raid-skill ${locked ? 'is-locked' : ''}`}>
                <span className={`raid-skill-badge tier-${skill.tier}`}>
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
                    {!locked && level < RAID.skillMaxLevel ? ` · ${skillLevelCost(level + 1)}포인트` : ''}
                    {!locked && [5, 10, 20].includes(level + 1) ? ' · 다음 레벨에 효과가 커져요' : ''}
                  </span>
                </span>
                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-btn-icon"
                  aria-label={`${skill.name} 배우기`}
                  disabled={!canLearn(state, skill.id)}
                  onClick={() => grow(learn(state, skill.id))}
                >
                  <IconPlus size={20} />
                </button>
              </div>
            );
          })}
        </section>

        <h2 className="amgi-section-label" id="raid-raid">레이드</h2>
        <section className="amgi-card raid-raid">
          <p className="raid-tip">
            공략 팁: 스킬·룬·유물 조합에 따라 강한 보스가 달라요. 번개 충전이 가득하거나 기억의 폭풍이 남아 있을 때 도전하면 그
            기세로 시작하고, 오래된 카드가 많은 덱은 장기기억 일격이 자주 터져요.
          </p>
          <p className="raid-gauges tabular">
            지금 기세 · 콤보 {gauges.combo}
            {boltNeed > 0 ? ` · 번개 충전 ${Math.min(gauges.charge, boltNeed)}/${boltNeed}` : ''}
            {skillLevel(state, SKILL.storm) > 0 && gauges.storm > 0 ? ` · 기억의 폭풍 ${gauges.storm}회` : ''}
          </p>
          {state.challenge && (
            <div className="raid-armed" role="status">
              <span className="tabular">
                {bossDef(state.challenge.bossId).name} 도전 중 · 남은 공격 {state.challenge.answersLeft} · 남은 HP{' '}
                {Math.max(0, bossDef(state.challenge.bossId).hp - state.challenge.damage).toLocaleString()}
              </span>
              <button type="button" className="amgi-btn amgi-btn-ghost amgi-btn-sm" onClick={() => grow(abandonChallenge(state))}>
                포기
              </button>
            </div>
          )}
          {bossCard(nextId, true)}
          {[nextId + 1, nextId + 2].map((id) => {
            const b = bossDef(id);
            return (
              <div key={id} className="raid-boss is-locked">
                <RaidBossArt art={b.art} wall={b.wall} size={40} silhouette />
                <div className="raid-boss-body">
                  <p className="raid-boss-name">
                    {b.wall && <span className="raid-badge">관문 보스</span>}
                    {b.name}
                  </p>
                  <p className="raid-boss-meta tabular">앞의 보스를 처치하면 열려요</p>
                </div>
              </div>
            );
          })}
          {cleared.length > 0 && <p className="raid-sub">처치한 보스 · 다시 도전하면 보상을 또 받아요</p>}
          {cleared.map((id) => bossCard(id, false))}
          <p className="raid-sub tabular">보스 {RAID_BOSSES.length}마리 중 {cleared.length}마리 처치{state.endless > 0 ? ` · 무한 레이드 ${state.endless}단계` : ''}</p>
        </section>

        <h2 className="amgi-section-label" id="raid-codex">도감</h2>
        <section className="amgi-card amgi-card-list">
          <div className="raid-codex">
            {SPECIES.map((sp) => {
              const seenSp = state.codex.includes(sp.id);
              const kills = state.speciesKills[sp.id] ?? 0;
              const nextM = nextCodexMilestone(kills);
              return (
                <div key={sp.id} className={`raid-codex-tile ${seenSp ? '' : 'is-unseen'}`}>
                  <MonsterArt speciesId={sp.id} size={56} silhouette={!seenSp} />
                  <span className="raid-codex-name">{seenSp ? sp.name : '???'}</span>
                  {sp.boss && <span className="raid-codex-boss">보스</span>}
                  {seenSp && (
                    <span className="raid-codex-kills tabular">
                      처치 {kills.toLocaleString()}
                      {nextM ? `/${nextM}` : ''} · {CODEX_KIND_TEXT[codexKind(sp.id)]} +{codexMilestones(kills)}%
                    </span>
                  )}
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
                grow(resetSkills(state));
                setResetOpen(false);
              }}
            >
              초기화 · {resetCost(state).toLocaleString()} G
            </button>
          </>
        }
      >
        <p className="amgi-prose amgi-sheet-text tabular">
          배운 스킬 {skillPointsSpent(state)}포인트를 모두 돌려받고 다시 배울 수 있어요. 골드 {resetCost(state).toLocaleString()}이 들어요
          {gold(state) < resetCost(state) ? ` (지금 ${gold(state).toLocaleString()})` : ''}.
        </p>
      </SheetOrDialog>
      <SheetOrDialog
        open={statResetOpen}
        onClose={() => setStatResetOpen(false)}
        title="스탯 초기화"
        footer={
          <>
            <button type="button" className="amgi-btn amgi-btn-secondary" onClick={() => setStatResetOpen(false)}>
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-danger"
              disabled={!canResetStats(state)}
              onClick={() => {
                grow(resetStats(state));
                setStatResetOpen(false);
              }}
            >
              초기화 · {resetCost(state).toLocaleString()} G
            </button>
          </>
        }
      >
        <p className="amgi-prose amgi-sheet-text tabular">
          나눠 준 스탯 {statPointsSpent(state)}포인트를 모두 돌려받아요. 골드 {resetCost(state).toLocaleString()}이 들어요
          {gold(state) < resetCost(state) ? ` (지금 ${gold(state).toLocaleString()})` : ''}.
        </p>
      </SheetOrDialog>
    </div>
  );
}

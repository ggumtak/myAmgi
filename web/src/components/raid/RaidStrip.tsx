import { useEffect, useState } from 'react';
import {
  AURA_MIN_COMBO,
  SKILL,
  activePetOf,
  bossDef,
  levelOf,
  petLevel,
  lightningChargeFor,
  monsterOf,
  regionOf,
  skillLevel,
  weaponLabel,
  type AnswerOutcome,
} from './raidRules';
import { MonsterArt, RaidBossArt, WeaponArt } from './raidArt';
import { CHESTS, PET, PETS } from './raidItems';
import { PetArt } from './raidPetArt';
import type { RaidReviewer } from './useRaidReviewer';
import './raid.css';

const NOTICE_MS = 2000;

interface Notice {
  text: string;
  tone: 'gold' | 'raid' | 'level' | 'pet';
}

/**
 * The one-line announcements an answer earned, biggest first. Each takes over the sub-label
 * line for 2 s in turn, so two in one answer (a kill that levels up) never overlap.
 */
function noticesOf(o: AnswerOutcome, levelNow: number): Notice[] {
  const out: Notice[] = [];
  const r = o.raid;
  if (r?.won) {
    const name = bossDef(r.bossId).name;
    out.push({ text: r.firstClear ? `레이드 승리! ${name} 첫 처치` : `레이드 승리! ${name}`, tone: 'raid' });
  } else if (r?.lost) {
    out.push({ text: `레이드 종료 · ${bossDef(r.bossId).name} 다음에 다시`, tone: 'raid' });
  }
  if (o.kills.some((k) => k.boss)) {
    out.push({ text: `보스 처치! 코어 +${o.cores}${o.dust > 0 ? ` · 룬 가루 +${o.dust}` : ''}`, tone: 'gold' });
  }
  if (o.levelsGained > 0) out.push({ text: `레벨 업! Lv ${levelNow}`, tone: 'level' });
  if (o.expedition) out.push({ text: `원정 ${o.expedition.decks}덱째 · 기억 조각 +${o.expedition.shards}`, tone: 'gold' });
  if (o.daily) out.push({ text: `오늘의 보상 · 골드 +${o.daily.gold.toLocaleString()} · 가루 +${o.daily.dust}`, tone: 'gold' });
  if (o.hatched) {
    const name = PETS[o.hatched.species].names[0];
    out.push({ text: o.hatched.duplicate ? `알에서 ${name} · 경험치 +${PET.duplicateXp}` : `알이 깨어났어요! ${name}`, tone: 'pet' });
  }
  if (o.evolved) out.push({ text: `진화! ${PETS[o.evolved.species].names[o.evolved.stage]}`, tone: 'pet' });
  for (const id of o.tripsBack) out.push({ text: `${PETS[id].names[0].split(' ').pop()} 귀환! 보물을 가져왔어요`, tone: 'pet' });
  // One quiet line for any chests; they are opened on #/raid, never here.
  const chests = CHESTS.filter((c) => o.chests[c.id] > 0).map((c) => `${c.name} +${o.chests[c.id]}`);
  if (chests.length) out.push({ text: chests.join(' · '), tone: 'gold' });
  return out;
}

/** Skill effects grow at levels 5, 10 and 20, so investing is seen. */
const tierOf = (lv: number) => (lv >= 20 ? 3 : lv >= 10 ? 2 : lv >= 5 ? 1 : 0);

/**
 * The one raid row in the reviewer (spec §4): monster (or the armed raid boss), its name with
 * level and stage, the HP bar and the weapon. Fixed height, no buttons, nothing focusable;
 * every effect stays inside the row, lasts at most 500 ms and is keyed on the event's `seq`.
 */
export function RaidStrip({ raid }: { raid: RaidReviewer }) {
  const { state, gauges, fx, motion, eink } = raid;
  const challenge = state.challenge;
  const boss = challenge ? bossDef(challenge.bossId) : null;
  const monster = monsterOf(state.stage);
  const maxHp = boss ? boss.hp : monster.hp;
  const hp = Math.max(0, boss ? boss.hp - challenge!.damage : monster.hp - state.stageDamage);
  const hpPct = (100 * hp) / maxHp;
  const level = levelOf(state.xp);
  const region = regionOf(state.stage);
  const boltNeed = lightningChargeFor(state);
  const auraOn = skillLevel(state, SKILL.aura) > 0 && gauges.combo >= AURA_MIN_COMBO;
  const stormOn = skillLevel(state, SKILL.storm) > 0 && gauges.storm > 0;
  const pet = activePetOf(state);

  const o = fx?.kind === 'answer' ? fx.outcome : null;
  const killed = o && o.kills.length > 0 ? o.kills[o.kills.length - 1] : null;
  const raidEnded = Boolean(o?.raid && (o.raid.won || o.raid.lost));

  // The HP the bar showed before this hit, for the white "lag" segment.
  const sameTarget = o && !killed && !raidEnded && (boss ? Boolean(o.raid) : !o.raid);
  const lagFrom = sameTarget && o ? Math.min(100, (100 * (hp + o.damage)) / maxHp) : hpPct;

  // Announcements queue on the sub-label line, one at a time.
  const [queue, setQueue] = useState<Array<Notice & { key: string }>>([]);
  useEffect(() => {
    if (!fx || fx.kind !== 'answer' || !fx.outcome) return;
    const fresh = noticesOf(fx.outcome, level).map((n, i) => ({ ...n, key: `${fx.seq}-${i}` }));
    if (fresh.length) setQueue((q) => [...q, ...fresh]);
    // `level` is read for the text only; a new event is the only trigger.
  }, [fx]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownNotice = queue[0] ?? null;
  useEffect(() => {
    if (!shownNotice) return;
    const id = window.setTimeout(() => setQueue((q) => q.slice(1)), NOTICE_MS);
    return () => window.clearTimeout(id);
  }, [shownNotice?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const seq = fx?.seq ?? 0;
  const name = boss ? boss.name : monster.name;
  const meta = boss
    ? `레이드 · 남은 공격 ${challenge!.answersLeft}`
    : `Lv ${level} · ${state.stage.toLocaleString()}단계`;
  const label = `${name}, HP ${hp}/${maxHp}, ${meta}, ${weaponLabel(state)}`;
  const staticText = !motion && o && !o.blocked ? `−${o.damage.toLocaleString()}` : '';
  const slashTier = tierOf(skillLevel(state, SKILL.doubleSlash));
  const critTier = tierOf(skillLevel(state, SKILL.weakSpot));
  const boltTier = tierOf(skillLevel(state, SKILL.lightning));
  const goldTier = tierOf(skillLevel(state, SKILL.goldenHand));
  const stormTier = tierOf(skillLevel(state, SKILL.storm));
  const gained = (o?.gold ?? 0) - (o && !o.blocked ? 1 : 0);

  return (
    <div className={`raid-strip raid-region-${region.kind} ${boss ? 'is-raid' : ''}`} role="img" aria-label={label}>
      <div className="raid-strip-monster">
        {motion && killed && !boss && (
          <MonsterArt key={`ghost-${seq}`} className="raid-fx-pop" speciesId={killed.speciesId} tier={monsterOf(killed.stage).tier} />
        )}
        {motion && o?.raid?.won && (
          <RaidBossArt key={`rghost-${seq}`} className="raid-fx-pop" art={bossDef(o.raid.bossId).art} />
        )}
        {boss ? (
          <RaidBossArt
            key={`b-${challenge!.startedAt}`}
            art={boss.art}
            wall={boss.wall}
            className={motion && o && !o.blocked ? `raid-fx-flinch seq-${seq % 2}` : ''}
          />
        ) : (
          <MonsterArt
            key={`m-${state.stage}`}
            className={
              motion && o ? (killed || raidEnded ? 'raid-fx-enter' : o.blocked ? '' : `raid-fx-flinch seq-${seq % 2}`) : ''
            }
            speciesId={monster.species.id}
            tier={monster.tier}
          />
        )}
        {motion && o?.blocked && <span key={`shield-${seq}`} className="raid-fx-shield" />}
        {motion && o && !o.blocked && (
          <span
            key={`dmg-${seq}`}
            className={`raid-fx-number tabular ${o.crit || o.lightning ? 'is-big' : ''} ${o.crit ? 'is-crit' : ''} ${
              o.lightning ? 'is-bolt' : ''
            }`}
          >
            {o.damage.toLocaleString()}
            {o.crit ? '!' : ''}
          </span>
        )}
      </div>

      <div className={`raid-strip-info ${shownNotice ? 'has-notice' : ''}`}>
        <span className="raid-strip-name">{name}</span>
        <span className={`raid-strip-meta tabular ${shownNotice ? `is-notice is-${shownNotice.tone}` : ''}`}>
          {shownNotice ? shownNotice.text : meta}
        </span>
      </div>

      <div className="raid-strip-bar">
        {/* Gold rises on the right, next to the weapon; damage rises from the monster. */}
        {motion && gained > 0 && (
          <span key={`gold-${seq}`} className="raid-fx-gold tabular">
            +{gained.toLocaleString()} G
          </span>
        )}

        {eink || !motion ? (
          <span className="raid-strip-hptext tabular">
            HP {hp.toLocaleString()}/{maxHp.toLocaleString()}
            {staticText && <span className="raid-strip-dmgtext"> {staticText}</span>}
          </span>
        ) : (
          <div className={`raid-hp ${boss ? 'is-raid' : ''}`} aria-hidden="true">
            <div className="raid-hp-fill" style={{ width: `${hpPct}%` }} />
            {lagFrom > hpPct && (
              <div key={`lag-${seq}`} className="raid-hp-lag" style={{ left: `${hpPct}%`, width: `${lagFrom - hpPct}%` }} />
            )}
          </div>
        )}
        {boltNeed > 0 && (
          <div className="raid-charge" aria-hidden="true">
            <div className="raid-charge-fill" style={{ width: `${Math.min(100, (100 * gauges.charge) / boltNeed)}%` }} />
          </div>
        )}
      </div>

      {stormOn && (
        <span className="raid-storm-marks" aria-hidden="true">
          {Array.from({ length: 2 + stormTier }, (_, i) => (
            <i key={i} />
          ))}
        </span>
      )}

      {pet >= 0 && (
        <div className="raid-strip-pet">
          <PetArt
            key={motion && o && o.pet > 0 ? `pet-${seq}` : 'pet'}
            species={pet}
            stage={petLevel(state, pet).stage}
            size={32}
            className={motion && o && o.pet > 0 ? 'raid-fx-pet-hop' : ''}
          />
          {motion && o && o.pet > 0 && (
            <span key={`pn-${seq}`} className="raid-fx-petnum tabular">
              +{o.pet.toLocaleString()}
            </span>
          )}
        </div>
      )}

      <div className={`raid-strip-weapon ${auraOn ? 'has-aura' : ''}`}>
        <WeaponArt form={state.weaponForm} plus={state.weaponPlus} size={26} />
        <span className="raid-strip-plus tabular">+{state.weaponPlus}</span>

      </div>

      {motion && o && (
        <div key={`fx-${seq}`} className="raid-fx-layer" aria-hidden="true">
          {o.slash > 0 && (
            <svg className={`raid-fx-slash tier-${slashTier}`} viewBox="0 0 60 44">
              <path d="M8 38C20 20 34 10 54 6" />
              <path d="M6 28C16 16 28 9 44 6" />
              {slashTier >= 1 && <path d="M14 42C26 28 38 18 58 14" />}
              {slashTier >= 2 && <path d="M4 20C14 10 24 4 38 3" />}
            </svg>
          )}
          {o.pet > 0 && (
            <svg className="raid-fx-paw" viewBox="0 0 34 34">
              <path className="under" d="M6 20 20 6M10 26 26 10M16 30 30 16" />
              <path className="over" d="M6 20 20 6M10 26 26 10M16 30 30 16" />
            </svg>
          )}
          {o.crit && (
            <svg className={`raid-fx-cross tier-${critTier}`} viewBox="0 0 44 44">
              <path d="M22 4v36M4 22h36" />
              {critTier >= 2 && <path className="raid-fx-cross-diag" d="M9 9l26 26M35 9 9 35" />}
            </svg>
          )}
          {o.lightning > 0 && (
            <>
              <span className="raid-fx-flash" />
              <svg className={`raid-fx-bolt tier-${boltTier}`} viewBox="0 0 24 44">
                <path d="M15 0 4 24h7l-4 20L20 16h-7l5-16z" />
              </svg>
              {boltTier >= 3 && (
                <svg className="raid-fx-bolt raid-fx-bolt-2 tier-3" viewBox="0 0 24 44">
                  <path d="M15 0 4 24h7l-4 20L20 16h-7l5-16z" />
                </svg>
              )}
            </>
          )}
          {killed && skillLevel(state, SKILL.goldenHand) > 0 && (
            <span className="raid-fx-coins">
              {Array.from({ length: 3 + goldTier }, (_, i) => (
                <i key={i} />
              ))}
            </span>
          )}
          {o.storm && (
            <span className={`raid-fx-sparks tier-${stormTier}`}>
              {Array.from({ length: 4 + stormTier }, (_, i) => (
                <i key={i} />
              ))}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

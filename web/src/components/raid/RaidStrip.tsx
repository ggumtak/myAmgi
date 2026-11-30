import { useEffect, useState } from 'react';
import {
  AURA_MIN_COMBO,
  SKILL,
  levelOf,
  lightningCharge,
  monsterOf,
  regionOf,
  skillLevel,
  weaponLabel,
} from './raidRules';
import { MonsterArt, WeaponArt } from './raidArt';
import type { RaidReviewer } from './useRaidReviewer';
import './raid.css';

const BOSS_LINE_MS = 2000;

/**
 * The one raid row in the reviewer (spec §4): monster, its name with level and stage, the HP
 * bar and the weapon. Fixed height, no buttons, nothing focusable; every effect stays inside
 * the row and is keyed on the event's `seq` so it plays once.
 */
export function RaidStrip({ raid }: { raid: RaidReviewer }) {
  const { state, gauges, fx, motion, eink } = raid;
  const monster = monsterOf(state.stage);
  const hp = Math.max(0, monster.hp - state.stageDamage);
  const hpPct = (100 * hp) / monster.hp;
  const level = levelOf(state.xp);
  const region = regionOf(state.stage);
  const boltLv = skillLevel(state, SKILL.lightning);
  const auraOn = skillLevel(state, SKILL.aura) > 0 && gauges.combo >= AURA_MIN_COMBO;
  const stormOn = skillLevel(state, SKILL.storm) > 0 && gauges.storm > 0;

  const o = fx?.kind === 'answer' ? fx.outcome : null;
  const killed = o && o.kills.length > 0 ? o.kills[o.kills.length - 1] : null;
  const bossKilled = Boolean(o?.kills.some((k) => k.boss));

  // The HP the bar showed before this hit, for the white "lag" segment.
  const before = fx && fx.kind === 'answer' && !killed ? monsterOf(fx.fromStage) : null;
  const lagFrom = before && o ? Math.min(100, (100 * (hp + o.damage)) / before.hp) : hpPct;

  const [bossLineSeq, setBossLineSeq] = useState<number | null>(null);
  useEffect(() => {
    if (!bossKilled || !fx) return;
    setBossLineSeq(fx.seq);
    const id = window.setTimeout(() => setBossLineSeq(null), BOSS_LINE_MS);
    return () => window.clearTimeout(id);
  }, [bossKilled, fx]);

  const seq = fx?.seq ?? 0;
  const label = `${monster.name}, HP ${hp}/${monster.hp}, 레벨 ${level}, ${state.stage}단계, ${weaponLabel(state)}`;
  const staticText = !motion && o && !o.blocked ? `−${o.damage.toLocaleString()}` : '';

  return (
    <div
      className={`raid-strip raid-region-${region.kind}`}
      role="img"
      aria-label={label}
    >
      <div className="raid-strip-monster">
        {motion && killed && (
          <MonsterArt
            key={`ghost-${seq}`}
            className="raid-fx-pop"
            speciesId={killed.speciesId}
            tier={monsterOf(killed.stage).tier}
          />
        )}
        <MonsterArt
          key={`m-${state.stage}`}
          className={
            motion && o
              ? killed
                ? 'raid-fx-enter'
                : o.blocked
                  ? ''
                  : `raid-fx-flinch seq-${seq % 2}`
              : ''
          }
          speciesId={monster.species.id}
          tier={monster.tier}
        />
        {motion && o?.blocked && <span key={`shield-${seq}`} className="raid-fx-shield" />}
        {motion && o && !o.blocked && (
          <span
            key={`dmg-${seq}`}
            className={`raid-fx-number tabular ${o.crit || o.lightning ? 'is-big' : ''} ${o.crit ? 'is-crit' : ''}`}
          >
            {o.damage.toLocaleString()}
            {o.crit ? '!' : ''}
          </span>
        )}
        {motion && killed && (
          <span key={`gold-${seq}`} className="raid-fx-gold tabular">
            +{o?.kills.reduce((a, k) => a + k.gold, 0).toLocaleString()} G
          </span>
        )}
      </div>

      <div className="raid-strip-info">
        <span className="raid-strip-name">{monster.name}</span>
        <span className={`raid-strip-meta tabular ${bossLineSeq !== null ? 'is-boss-line' : ''}`}>
          {bossLineSeq !== null
            ? '보스 처치! 코어 +1'
            : `Lv ${level} · ${state.stage.toLocaleString()}단계`}
        </span>
      </div>

      <div className="raid-strip-bar">
        {eink || !motion ? (
          <span className="raid-strip-hptext tabular">
            HP {hp.toLocaleString()}/{monster.hp.toLocaleString()}
            {staticText && <span className="raid-strip-dmgtext"> {staticText}</span>}
          </span>
        ) : (
          <div className="raid-hp" aria-hidden="true">
            <div className="raid-hp-fill" style={{ width: `${hpPct}%` }} />
            {before && lagFrom > hpPct && (
              <div
                key={`lag-${seq}`}
                className="raid-hp-lag"
                style={{ left: `${hpPct}%`, width: `${lagFrom - hpPct}%` }}
              />
            )}
          </div>
        )}
        {boltLv > 0 && (
          <div className="raid-charge" aria-hidden="true">
            <div
              className="raid-charge-fill"
              style={{ width: `${Math.min(100, (100 * gauges.charge) / lightningCharge(boltLv))}%` }}
            />
          </div>
        )}
      </div>

      {stormOn && (
        <span className="raid-storm-marks" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )}

      <div className={`raid-strip-weapon ${auraOn ? 'has-aura' : ''}`}>
        <WeaponArt form={state.weaponForm} size={26} />
        <span className="raid-strip-plus tabular">+{state.weaponPlus}</span>
      </div>

      {motion && o && (
        <div key={`fx-${seq}`} className="raid-fx-layer" aria-hidden="true">
          {o.slash > 0 && (
            <svg className="raid-fx-slash" viewBox="0 0 60 44">
              <path d="M8 38C20 20 34 10 54 6" />
              <path d="M6 28C16 16 28 9 44 6" />
            </svg>
          )}
          {o.crit && (
            <svg className="raid-fx-cross" viewBox="0 0 44 44">
              <path d="M22 4v36M4 22h36" />
            </svg>
          )}
          {o.lightning > 0 && (
            <>
              <span className="raid-fx-flash" />
              <svg className="raid-fx-bolt" viewBox="0 0 24 44">
                <path d="M15 0 4 24h7l-4 20L20 16h-7l5-16z" />
              </svg>
            </>
          )}
          {killed && skillLevel(state, SKILL.goldenHand) > 0 && (
            <span className="raid-fx-coins">
              <i />
              <i />
              <i />
              <i />
            </span>
          )}
          {o.storm && (
            <span className="raid-fx-sparks">
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
          )}
        </div>
      )}
    </div>
  );
}

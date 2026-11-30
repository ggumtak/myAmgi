import { useState } from 'react';
import type { GrowthKind } from './raidBosses';
import { GEAR, GEAR_FAMILIES, GEAR_MAX_LEVEL, GEAR_SLOTS, RARITIES } from './raidItems';
import { combatPower, equip, equipBest, gearBonus, gearLevel, setCounts, type RaidState } from './raidRules';
import { GearTile } from './raidItemArt';
import { KIND_TEXT, gearEffectText } from './raidText';

const KINDS: readonly GrowthKind[] = ['attack', 'damage', 'crit', 'bossDamage', 'skillDamage', 'comboStep', 'gold', 'xp', 'luck'];

/**
 * `#/raid` › 장비: the hero's five slots, the bonuses they add with their sets, and per slot the
 * pieces found so far (unknown ones as silhouettes, so there is always something to look for).
 */
export function RaidGear({ state, commit }: { state: RaidState; commit: (next: RaidState) => void }) {
  const [slot, setSlot] = useState(0);
  const [change, setChange] = useState<{ from: number; to: number; seq: number } | null>(null);
  const power = combatPower(state);
  const best = equipBest(state, Date.now());
  const bestGain = combatPower(best) - power;
  const owned = GEAR.filter((g) => (state.gear[g.id] ?? 0) > 0).length;

  const apply = (next: RaidState) => {
    if (next === state) return;
    commit(next);
    setChange((c) => ({ from: power, to: combatPower(next), seq: (c?.seq ?? 0) + 1 }));
  };

  const totals = KINDS.map((k) => ({ k, v: gearBonus(state, k) })).filter((x) => x.v > 0);
  const counts = setCounts(state);
  const sets = GEAR_FAMILIES.filter((f) => f.sets.length > 0 && counts[f.id] > 0);
  const inSlot = GEAR.filter((g) => g.slot === slot);
  const found = inSlot
    .filter((g) => (state.gear[g.id] ?? 0) > 0)
    .sort((a, b) => b.rarity - a.rarity || gearLevel(state, b.id) - gearLevel(state, a.id));
  const unknown = inSlot.filter((g) => (state.gear[g.id] ?? 0) === 0).sort((a, b) => a.rarity - b.rarity);

  return (
    <section className="amgi-card raid-gear-card">
      <div className="raid-loadout" role="tablist" aria-label="장비 칸">
        {GEAR_SLOTS.map((name, i) => {
          const id = state.equipped[i];
          const g = id >= 0 ? GEAR[id] : null;
          return (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={slot === i}
              className={`raid-slot ${slot === i ? 'is-active' : ''}`}
              aria-label={`${name}: ${g ? `${g.name} Lv ${gearLevel(state, g.id)}` : '비어 있음'}`}
              onClick={() => setSlot(i)}
            >
              {g ? <GearTile gear={g} level={gearLevel(state, g.id)} size={40} /> : <span className="raid-slot-empty" />}
              <span className="raid-slot-name">{name}</span>
            </button>
          );
        })}
      </div>

      {change && (
        <p className="raid-power-change tabular" key={change.seq} role="status">
          전투력 {change.from.toLocaleString()} → {change.to.toLocaleString()} ({change.to >= change.from ? '+' : ''}
          {(change.to - change.from).toLocaleString()})
        </p>
      )}

      <div className="raid-gear-sum">
        <p className="raid-gear-sum-row tabular">
          {totals.length ? totals.map((t) => KIND_TEXT[t.k](t.v)).join(' · ') : '아직 장비가 없어요. 상자를 열면 나와요.'}
        </p>
        {sets.map((f) => (
          <p key={f.id} className="raid-gear-set tabular">
            <strong>
              {f.name} 세트 {counts[f.id]}/4
            </strong>
            {f.sets.map((x) => (
              <span key={x.pieces} className={counts[f.id] >= x.pieces ? 'is-on' : ''}>
                {' · '}
                {x.pieces}세트 {x.bonus.map((b) => KIND_TEXT[b.kind](b.value)).join(', ')}
              </span>
            ))}
          </p>
        ))}
        <div className="raid-gear-actions">
          <span className="raid-sub tabular">
            수집 {owned}/{GEAR.length}
          </span>
          {bestGain > 0 && (
            <button type="button" className="amgi-btn amgi-btn-primary amgi-btn-sm" onClick={() => apply(best)}>
              최고로 장착 · 전투력 +{bestGain.toLocaleString()}
            </button>
          )}
        </div>
      </div>

      <h3 className="raid-gear-slot-title">{GEAR_SLOTS[slot]}</h3>
      {found.length === 0 && <p className="raid-tip">이 칸의 장비를 아직 찾지 못했어요.</p>}
      <ul className="raid-item-list">
        {found.map((g) => {
          const lv = gearLevel(state, g.id);
          const worn = state.equipped[slot] === g.id;
          const gain = worn ? 0 : combatPower(equip(state, g.id, 0)) - power;
          return (
            <li key={g.id} className={`raid-item-row raid-gear-row rarity-${g.rarity} ${worn ? 'is-worn' : ''}`}>
              <GearTile gear={g} level={lv} size={36} />
              <span className="raid-item-row-body">
                <span className="raid-item-row-name">
                  {g.name}
                  <span className={`raid-rarity-tag rarity-${g.rarity}`}>{RARITIES[g.rarity].name}</span>
                </span>
                <span className="raid-item-detail tabular">
                  Lv {lv}
                  {lv >= GEAR_MAX_LEVEL ? ' (최대)' : ''} · {gearEffectText(g, lv)}
                </span>
              </span>
              {worn ? (
                <span className="raid-badge is-worn">착용 중</span>
              ) : (
                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm raid-equip-btn"
                  aria-label={`${g.name} 장착`}
                  onClick={() => apply(equip(state, g.id, Date.now()))}
                >
                  장착
                  <span className={`raid-equip-gain tabular ${gain < 0 ? 'is-down' : ''}`}>
                    {gain >= 0 ? '+' : ''}
                    {gain.toLocaleString()}
                  </span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {unknown.length > 0 && (
        <div className="raid-gear-unknown">
          <span className="raid-sub">아직 못 찾은 장비</span>
          <span className="raid-gear-unknown-row">
            {unknown.map((g) => (
              <span key={g.id} className="raid-gear-unknown-item" aria-label={`${RARITIES[g.rarity].name} ${GEAR_SLOTS[g.slot]}`}>
                <GearTile gear={g} size={28} silhouette />
                <span className={`raid-rarity-dot rarity-${g.rarity}`}>{RARITIES[g.rarity].name}</span>
              </span>
            ))}
          </span>
        </div>
      )}
    </section>
  );
}

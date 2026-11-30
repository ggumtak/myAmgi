import { useState } from 'react';
import { CHESTS, PITY_EVERY, RARITIES } from './raidItems';
import { chestsWaiting, chestsWaitingAll, type RaidState } from './raidRules';
import { chestsToPity, openAllChests, openChest, type ChestItem } from './raidChest';
import { CoinIcon, CoreIcon } from './raidArt';
import { ChestArt, DustIcon, GearTile, ShardIcon } from './raidItemArt';
import { GEAR, GEAR_SLOTS } from './raidItems';
import { combatPower, equip } from './raidRules';
import { gearEffectText } from './raidText';
import { EggArt, FoodIcon } from './raidPetArt';
import { playRaidSound } from './raidSound';

const BUNDLE_NAMES = ['골드 주머니', '골드 꾸러미', '보물 꾸러미', '영웅의 보물', '전설의 보물'] as const;

export const itemName = (item: ChestItem) =>
  item.kind === 'gear'
    ? GEAR[item.gearId].name
    : item.kind === 'egg'
      ? '펫 알'
      : item.kind === 'food'
        ? '펫 간식'
        : BUNDLE_NAMES[item.rarity];

export function itemDetail(item: Pick<ChestItem, 'gold' | 'dust' | 'shards' | 'cores'> & Partial<ChestItem>): string {
  if (item.kind === 'egg') return '카드를 맞힐수록 금이 가고 깨어나요';
  if (item.kind === 'food') return `간식 +${item.food ?? 0} · 함께하는 펫이 먹고 자라요`;
  if (item.kind === 'gear' && item.gearId !== undefined) {
    const g = GEAR[item.gearId];
    if (item.levelTo === item.levelFrom) return `최대 레벨 · 룬 가루 +${(item.dust ?? 0).toLocaleString()}`;
    return item.levelFrom === 0
      ? `새 장비! ${GEAR_SLOTS[g.slot]} · ${gearEffectText(g, 1)}`
      : `Lv ${item.levelFrom} → ${item.levelTo} · ${gearEffectText(g, item.levelTo ?? 1)}`;
  }
  return [
    item.gold ? `골드 +${item.gold.toLocaleString()}` : '',
    item.dust ? `룬 가루 +${item.dust.toLocaleString()}` : '',
    item.shards ? `기억 조각 +${item.shards}` : '',
    item.cores ? `코어 +${item.cores}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The picture of an item: for a bundle, the resources it holds, biggest first. */
export function ItemArt({ item, size = 48 }: { item: ChestItem; size?: number }) {
  if (item.kind === 'gear') return <GearTile gear={GEAR[item.gearId]} level={item.levelTo} size={Math.round(size * 0.8)} />;
  if (item.kind === 'egg') return <EggArt size={size} />;
  if (item.kind === 'food') return <FoodIcon size={size} />;
  const small = Math.round(size * 0.5);
  return (
    <span className="raid-item-art" style={{ width: size, height: size }}>
      <CoinIcon size={size} />
      <span className="raid-item-art-extra">
        {item.cores > 0 && <CoreIcon size={small} />}
        {item.shards > 0 && <ShardIcon size={small} />}
        {item.dust > 0 && <DustIcon size={small} />}
      </span>
    </span>
  );
}

interface Reveal {
  seq: number;
  type: number;
  items: ChestItem[];
  /** 전투력 before → after, when the find changed it (a piece worn at once, a wear tap). */
  power: { from: number; to: number } | null;
}

/**
 * `#/raid` › 상자: the chests waiting, opened one at a time or all at once. Opening plays a
 * short lid-pop and reveals the item in its rarity colour (static on e-ink / reduced motion).
 */
export function RaidChests({
  state,
  motion,
  sound,
  commit,
}: {
  state: RaidState;
  motion: boolean;
  sound: boolean;
  commit: (next: RaidState) => void;
}) {
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const total = chestsWaitingAll(state);

  const powerMove = (next: RaidState) => {
    const from = combatPower(state);
    const to = combatPower(next);
    return to !== from ? { from, to } : null;
  };
  const show = (next: RaidState, type: number, items: ChestItem[]) => {
    if (items.length === 0) return;
    commit(next);
    setReveal((r) => ({ seq: (r?.seq ?? 0) + 1, type, items, power: powerMove(next) }));
    if (sound) playRaidSound('chest', Math.max(...items.map((i) => i.rarity)));
  };
  const openOne = (type: number) => {
    const r = openChest(state, type, Date.now());
    if (r.item) show(r.state, type, [r.item]);
  };
  const openAll = () => {
    const r = openAllChests(state, Date.now());
    const best = r.items.reduce((a, b) => (b.rarity > a.rarity ? b : a), r.items[0]);
    if (best) show(r.state, best.type, r.items);
  };

  const sorted = reveal ? [...reveal.items].sort((a, b) => b.rarity - a.rarity) : [];
  const top = sorted[0];
  // The find is worth wearing now: offer it right on the card.
  const wearGain =
    top?.kind === 'gear' && state.equipped[GEAR[top.gearId].slot] !== top.gearId && (state.gear[top.gearId] ?? 0) > 0
      ? combatPower(equip(state, top.gearId, 0)) - combatPower(state)
      : 0;
  const sum = sorted.reduce(
    (a, i) => ({ gold: a.gold + i.gold, dust: a.dust + i.dust, shards: a.shards + i.shards, cores: a.cores + i.cores }),
    { gold: 0, dust: 0, shards: 0, cores: 0 }
  );

  return (
    <section className="amgi-card raid-chests">
      <div className="raid-chest-row">
        {CHESTS.map((c) => {
          const n = chestsWaiting(state, c.id);
          return (
            <button
              key={c.id}
              type="button"
              className={`raid-chest-tile ${n > 0 ? 'has-chest' : ''}`}
              disabled={n === 0}
              aria-label={`${c.name} ${n}개${n > 0 ? ', 열기' : ''}`}
              onClick={() => openOne(c.id)}
            >
              <ChestArt type={c.id} size={52} />
              <span className="raid-chest-name">{c.name}</span>
              <span className="raid-chest-count tabular">×{n}</span>
            </button>
          );
        })}
      </div>
      {total > 1 && (
        <button type="button" className="amgi-btn amgi-btn-primary amgi-btn-block raid-chest-all" onClick={openAll}>
          모두 열기 · {total}개
        </button>
      )}

      {top && reveal && (
        <div className="raid-reveal" key={reveal.seq} role="status">
          <div className={`raid-reveal-stage rarity-${top.rarity}`}>
            <ChestArt type={reveal.type} size={88} open className={motion ? 'is-opening' : ''} />
            <div className={`raid-item-card rarity-${top.rarity} ${motion ? 'is-popping' : ''}`}>
              <span className={`raid-rarity-tag rarity-${top.rarity}`}>
                {RARITIES[top.rarity].name}
                {top.pity ? ' · 확정' : ''}
              </span>
              <ItemArt item={top} size={44} />
              <span className="raid-item-name">{itemName(top)}</span>
              <span className="raid-item-detail tabular">{itemDetail(top)}</span>
              {wearGain > 0 && (
                <button type="button" className="amgi-btn amgi-btn-primary amgi-btn-sm raid-item-wear" onClick={() => {
                    const next = equip(state, top.gearId, Date.now());
                    commit(next);
                    setReveal({ ...reveal, power: powerMove(next) });
                  }}>
                  장착 · 전투력 +{wearGain.toLocaleString()}
                </button>
              )}
              {top.kind === 'gear' && state.equipped[GEAR[top.gearId].slot] === top.gearId && (
                <span className="raid-item-worn">착용 중</span>
              )}
            </div>
          </div>
          {reveal.power && (
            <p className="raid-power-change tabular" role="status">
              전투력 {reveal.power.from.toLocaleString()} → {reveal.power.to.toLocaleString()} (
              {reveal.power.to > reveal.power.from ? '+' : ''}
              {(reveal.power.to - reveal.power.from).toLocaleString()})
            </p>
          )}
          {sorted.length > 1 && (
            <>
              <p className="raid-reveal-sum tabular">
                {[
                  `상자 ${sorted.length}개`,
                  itemDetail(sum),
                  sorted.some((i) => i.kind === 'egg') ? `펫 알 ${sorted.filter((i) => i.kind === 'egg').length}` : '',
                  sorted.some((i) => i.kind === 'food') ? `간식 +${sorted.reduce((a, i) => a + i.food, 0)}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <ul className="raid-item-list">
                {sorted.slice(1).map((i) => (
                  <li key={`${i.type}-${i.index}`} className={`raid-item-row rarity-${i.rarity}`}>
                    <ItemArt item={i} size={28} />
                    <span className="raid-item-row-body">
                      <span className="raid-item-row-name">{itemName(i)}</span>
                      <span className="raid-item-detail tabular">{itemDetail(i)}</span>
                    </span>
                    <span className={`raid-rarity-tag rarity-${i.rarity}`}>{RARITIES[i.rarity].name}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <p className="raid-sub tabular">
        은·금 상자 {PITY_EVERY}개마다 영웅 이상 확정 · 앞으로 {chestsToPity(state)}개
      </p>
      {total === 0 && !reveal && (
        <p className="raid-tip">상자는 스테이지 보스, 레이드 첫 처치, 오늘의 누적 보상, 하루 원정 3덱, 5레벨마다 생겨요.</p>
      )}
    </section>
  );
}

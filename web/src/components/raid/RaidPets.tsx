import { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { PET, PETS } from './raidItems';
import {
  activePetOf,
  combatPower,
  eggNeed,
  eggProgress,
  food,
  incubating,
  petLevel,
  petOwned,
  petPassive,
  petStrikeFactor,
  tripBack,
  tripOf,
  tripProgress,
  type RaidState,
} from './raidRules';
import { activatePet, canActivate, canSendTrip, claimTrip, feedPet, sendTrip, type TripLoot } from './raidPet';
import { EggArt, FoodIcon, PetArt } from './raidPetArt';
import { CHESTS } from './raidItems';
import { playRaidSound } from './raidSound';
import { KIND_TEXT, pctText } from './raidText';

/** The last pet stage announced on `#/raid`, per species (stage + 1; 0 = not met). */
export const RAID_PET_SEEN_PREF = 'raid.petSeen';

const petText = (id: number, level: number) => {
  const def = PETS[id];
  const v = petPassive(def, level);
  return def.passive.kind === 'charge' ? `번개 충전 −${v}회` : KIND_TEXT[def.passive.kind](v);
};

const lootText = (l: TripLoot) =>
  [
    `골드 +${l.gold.toLocaleString()}`,
    `룬 가루 +${l.dust}`,
    `간식 +${l.food}`,
    l.chest >= 0 ? `${CHESTS[l.chest].name} +1` : '',
  ]
    .filter(Boolean)
    .join(' · ');

/**
 * `#/raid` › 펫: the egg cracking, the pet at the hero's side (level, evolution, food), and the
 * others, who can be sent exploring. Hatching and evolution are announced here once.
 */
export function RaidPets({
  state,
  sound,
  commit,
}: {
  state: RaidState;
  sound: boolean;
  commit: (next: RaidState) => void;
}) {
  const { prefs, setPref } = useApp();
  const [change, setChange] = useState<{ text: string; seq: number } | null>(null);
  const power = combatPower(state);
  const active = activePetOf(state);
  const owned = PETS.filter((p) => petOwned(state, p.id));

  // New friends and evolutions since this screen last showed them: one moment each.
  const seenRaw = prefs[RAID_PET_SEEN_PREF];
  const seen = Array.isArray(seenRaw) ? (seenRaw as unknown[]).map((x) => (typeof x === 'number' ? x : 0)) : null;
  const now = PETS.map((p) => (petOwned(state, p.id) ? petLevel(state, p.id).stage + 1 : 0));
  const [moments, setMoments] = useState<Array<{ id: number; stage: number; fresh: boolean }>>([]);
  const nowKey = now.join(',');
  useEffect(() => {
    // The first visit after this feature arrived records what exists without a fanfare.
    if (!seen) {
      void setPref(RAID_PET_SEEN_PREF, now);
      return;
    }
    const news = now
      .map((st, id) => ({ id, stage: st - 1, fresh: (seen[id] ?? 0) === 0 }))
      .filter((m) => now[m.id] > (seen[m.id] ?? 0));
    if (news.length === 0) return;
    setMoments(news);
    void setPref(RAID_PET_SEEN_PREF, now);
    if (sound) playRaidSound('levelup');
  }, [nowKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = (next: RaidState, text?: string) => {
    if (next === state) return;
    commit(next);
    const to = combatPower(next);
    const powerText = to !== power ? `전투력 ${power.toLocaleString()} → ${to.toLocaleString()} (${to > power ? '+' : ''}${(to - power).toLocaleString()})` : '';
    setChange((c) => ({ text: [text, powerText].filter(Boolean).join(' · '), seq: (c?.seq ?? 0) + 1 }));
  };

  const claim = (id: number) => {
    const r = claimTrip(state, id);
    if (!r.loot) return;
    act(r.state, `${PETS[id].names[petLevel(state, id).stage]} 귀환 · ${lootText(r.loot)}`);
    if (sound) playRaidSound('reward');
  };

  const lv = active >= 0 ? petLevel(state, active) : null;
  const eggOn = incubating(state);
  const progress = eggProgress(state);
  const need = eggNeed(state.eggsHatched);
  const cracks = Math.min(3, Math.floor((4 * progress) / need));

  return (
    <section className="amgi-card raid-pets">
      {moments.map((m) => (
        <div key={m.id} className="raid-moment is-win" role="status">
          <PetArt species={m.id} stage={m.stage} size={72} />
          <div>
            <p className="raid-moment-title">
              {m.fresh ? `새 친구! ${PETS[m.id].names[m.stage]}` : `진화! ${PETS[m.id].names[m.stage]}`}
            </p>
            <p className="raid-moment-text">
              {m.fresh ? '알에서 태어났어요' : `${PETS[m.id].names[m.stage - 1]}에서 진화했어요`}
            </p>
          </div>
        </div>
      ))}

      {change && (
        <p className="raid-power-change tabular" key={change.seq} role="status">
          {change.text}
        </p>
      )}

      {active >= 0 && lv ? (
        <div className="raid-pet-main">
          <PetArt species={active} stage={lv.stage} size={104} />
          <div className="raid-pet-body">
            <p className="raid-pet-name">
              {PETS[active].names[lv.stage]}
              <span className="raid-skill-lv tabular">Lv {lv.level}</span>
            </p>
            <p className="raid-pet-line">함께하는 중 · {lv.stage < 2 ? `Lv ${PET.stageLevels[lv.stage]}에 진화` : '최종 진화'}</p>
            <div className="amgi-progress amgi-progress-sm raid-pet-xp" role="progressbar" aria-label="펫 다음 레벨까지" aria-valuemin={0} aria-valuemax={lv.need} aria-valuenow={lv.into}>
              <div className="amgi-progress-fill" style={{ width: `${(100 * lv.into) / lv.need}%` }} />
            </div>
            <p className="raid-pet-line tabular">
              {PET.strikeEvery}번째 공격마다 공격력 {pctText(petStrikeFactor(lv.level))} 타격 · {petText(active, lv.level)}
            </p>
          </div>
        </div>
      ) : (
        <p className="raid-tip">{eggOn ? '알이 깨어나면 영웅 곁에서 함께 싸워요.' : '나무 상자에서 알이 나와요. 알은 카드를 맞힐수록 금이 가고 깨어나요.'}</p>
      )}

      {active >= 0 && (
        <div className="raid-pet-food">
          <span className="raid-pet-food-count tabular">
            <FoodIcon size={22} />
            간식 {food(state)}
          </span>
          <button type="button" className="amgi-btn amgi-btn-secondary amgi-btn-sm" disabled={food(state) === 0} onClick={() => act(feedPet(state, active, 1))}>
            간식 주기
          </button>
          {food(state) > 1 && (
            <button type="button" className="amgi-btn amgi-btn-secondary amgi-btn-sm" onClick={() => act(feedPet(state, active, food(state)))}>
              모두 주기
            </button>
          )}
        </div>
      )}

      {eggOn && (
        <div className="raid-egg-row">
          <EggArt cracks={cracks} size={52} className={cracks >= 3 ? 'is-wobbling' : ''} />
          <div className="raid-pet-body">
            <p className="raid-pet-name">알이 깨어나는 중</p>
            <div className="amgi-progress amgi-progress-sm raid-egg-bar" role="progressbar" aria-label="부화까지" aria-valuemin={0} aria-valuemax={need} aria-valuenow={progress}>
              <div className="amgi-progress-fill" style={{ width: `${(100 * Math.min(progress, need)) / need}%` }} />
            </div>
            <p className="raid-pet-line tabular">
              부화까지 공격 {Math.max(0, need - progress)}번{state.eggs - state.eggsHatched > 1 ? ` · 기다리는 알 ${state.eggs - state.eggsHatched - 1}개` : ''}
            </p>
          </div>
        </div>
      )}

      {owned.length > (active >= 0 ? 1 : 0) && <p className="raid-sub">다른 펫은 여행을 보내면 카드를 맞히는 동안 보물을 찾아와요.</p>}
      <div className="raid-pet-grid">
        {PETS.map((p) => {
          if (!petOwned(state, p.id)) {
            return (
              <div key={p.id} className="raid-pet-tile is-unknown">
                <PetArt species={p.id} size={48} silhouette />
                <span className="raid-pet-tile-name">???</span>
              </div>
            );
          }
          const plv = petLevel(state, p.id);
          const trip = tripOf(state, p.id);
          const isActive = active === p.id;
          return (
            <div key={p.id} className={`raid-pet-tile ${isActive ? 'is-active' : ''}`}>
              <PetArt species={p.id} stage={plv.stage} size={48} className={trip && !tripBack(state, trip) ? 'is-away' : ''} />
              <span className="raid-pet-tile-name">{p.names[plv.stage]}</span>
              <span className="raid-pet-tile-lv tabular">Lv {plv.level}</span>
              {isActive ? (
                <span className="raid-badge is-worn">함께</span>
              ) : trip ? (
                tripBack(state, trip) ? (
                  <button type="button" className="amgi-btn amgi-btn-primary amgi-btn-sm" onClick={() => claim(p.id)}>
                    보상 받기
                  </button>
                ) : (
                  <span className="raid-pet-trip tabular" aria-label={`여행 중 ${tripProgress(state, trip)}/${trip.need}`}>
                    여행 중
                    <span className="raid-pet-trip-bar">
                      <span style={{ width: `${(100 * tripProgress(state, trip)) / trip.need}%` }} />
                    </span>
                  </span>
                )
              ) : (
                <span className="raid-pet-actions">
                  <button type="button" className="amgi-btn amgi-btn-secondary amgi-btn-sm" disabled={!canActivate(state, p.id)} onClick={() => act(activatePet(state, p.id, Date.now()))}>
                    함께하기
                  </button>
                  <button type="button" className="amgi-btn amgi-btn-ghost amgi-btn-sm" disabled={!canSendTrip(state, p.id)} onClick={() => act(sendTrip(state, p.id), `${p.names[plv.stage]} 여행 출발`)}>
                    여행 보내기
                  </button>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

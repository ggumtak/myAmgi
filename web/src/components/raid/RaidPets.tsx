import { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { CHESTS, PET, PETS } from './raidItems';
import {
  activePetOf,
  combatPower,
  eggCracks,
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
    `펫 경험치 +${l.xp}`,
    l.chest >= 0 ? `${CHESTS[l.chest].name} +1` : '',
  ]
    .filter(Boolean)
    .join(' · ');

/**
 * `#/raid` › 펫: the pet at the hero's side (level, evolution, food), the egg cracking, and the
 * others in rows, each sent exploring or greeted back. Hatching and evolution are announced
 * here once per device, besides the session-end screen.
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
  const unknown = PETS.filter((p) => !petOwned(state, p.id));

  // New friends and evolutions since this screen last showed them: one moment each. Pets did
  // not exist before this record had the field, so a missing record means nothing was shown.
  const seenRaw = prefs[RAID_PET_SEEN_PREF];
  const seen = Array.isArray(seenRaw) ? (seenRaw as unknown[]).map((x) => (typeof x === 'number' ? x : 0)) : [];
  const now = PETS.map((p) => (petOwned(state, p.id) ? petLevel(state, p.id).stage + 1 : 0));
  const [moments, setMoments] = useState<Array<{ id: number; stage: number; fresh: boolean }>>([]);
  const nowKey = now.join(',');
  useEffect(() => {
    const news = now
      .map((st, id) => ({ id, stage: st - 1, fresh: (seen[id] ?? 0) === 0 }))
      .filter((m) => now[m.id] > (seen[m.id] ?? 0));
    if (news.length === 0) return;
    setMoments((old) => [...old.filter((o) => !news.some((n) => n.id === o.id)), ...news]);
    void setPref(RAID_PET_SEEN_PREF, now);
    if (sound) playRaidSound('hatch');
  }, [nowKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Commits a pet action and says what it did, with 전투력 before → after when it moved. */
  const act = (next: RaidState, text?: string) => {
    if (next === state) return;
    commit(next);
    const to = combatPower(next);
    const powerText =
      to !== power ? `전투력 ${power.toLocaleString()} → ${to.toLocaleString()} (${to > power ? '+' : ''}${(to - power).toLocaleString()})` : '';
    setChange((c) => ({ text: [text, powerText].filter(Boolean).join(' · '), seq: (c?.seq ?? 0) + 1 }));
  };

  const claim = (id: number) => {
    const r = claimTrip(state, id);
    if (!r.loot) return;
    act(r.state, `${PETS[id].names[petLevel(state, id).stage]} 귀환 · ${lootText(r.loot)}`);
    if (sound) playRaidSound('reward');
  };

  const feed = (n: number) => {
    const next = feedPet(state, active, n);
    const from = petLevel(state, active).level;
    const to = petLevel(next, active).level;
    act(next, `간식 ${food(state) - food(next)}개 · ${to > from ? `Lv ${from} → ${to}` : `경험치 +${(food(state) - food(next)) * PET.xpPerFood}`}`);
    if (sound) playRaidSound(to > from ? 'levelup' : 'reward');
  };

  const lv = active >= 0 ? petLevel(state, active) : null;
  const eggOn = incubating(state);
  const progress = eggProgress(state);
  const need = eggNeed(state.eggsHatched);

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
        <p className="raid-tip">
          {eggOn
            ? '알이 깨어나면 영웅 곁에서 함께 싸워요.'
            : '스테이지 보스가 주는 첫 나무 상자에 알이 들어 있어요. 알은 카드를 맞힐수록 금이 가고 깨어나요.'}
        </p>
      )}

      {active >= 0 && (
        <div className="raid-pet-food">
          <span className="raid-pet-food-count tabular">
            <FoodIcon size={22} />
            간식 {food(state)}
          </span>
          <button type="button" className="amgi-btn amgi-btn-secondary amgi-btn-sm" disabled={food(state) === 0} onClick={() => feed(1)}>
            간식 주기
          </button>
          {food(state) > 1 && (
            <button type="button" className="amgi-btn amgi-btn-secondary amgi-btn-sm" onClick={() => feed(food(state))}>
              모두 주기
            </button>
          )}
        </div>
      )}

      {eggOn && (
        <div className="raid-egg-row">
          <EggArt cracks={eggCracks(state)} size={52} className={eggCracks(state) >= 3 ? 'is-wobbling' : ''} />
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

      {owned.length > 0 && (
        <>
          <p className="raid-sub raid-pet-list-title">
            내 펫 {owned.length}/{PETS.length}
            {owned.length > 1 ? ' · 쉬는 펫은 여행을 보내면 카드를 맞히는 동안 보물을 찾아와요' : ''}
          </p>
          <ul className="raid-item-list raid-pet-list">
            {owned.map((p) => {
              const plv = petLevel(state, p.id);
              const trip = tripOf(state, p.id);
              const back = trip ? tripBack(state, trip) : false;
              const isActive = active === p.id;
              return (
                <li key={p.id} className={`raid-pet-row ${isActive ? 'is-active' : ''} ${back ? 'is-back' : ''}`}>
                  <PetArt species={p.id} stage={plv.stage} size={48} className={trip && !back ? 'is-away' : ''} />
                  <span className="raid-item-row-body">
                    <span className="raid-pet-row-name">
                      {p.names[plv.stage]}
                      <span className="raid-skill-lv tabular">Lv {plv.level}</span>
                    </span>
                    {trip && !back ? (
                      <span className="raid-pet-trip tabular">
                        여행 중 · 공격 {trip.need - tripProgress(state, trip)}번 남음
                        <span className="raid-pet-trip-bar" aria-hidden="true">
                          <span style={{ width: `${(100 * tripProgress(state, trip)) / trip.need}%` }} />
                        </span>
                      </span>
                    ) : (
                      <span className="raid-pet-line tabular">{back ? '돌아왔어요! 보물을 가져왔어요' : petText(p.id, plv.level)}</span>
                    )}
                  </span>
                  {isActive ? (
                    <span className="raid-badge is-worn">함께</span>
                  ) : back ? (
                    <button type="button" className="amgi-btn amgi-btn-primary amgi-btn-sm" onClick={() => claim(p.id)}>
                      보상 받기
                    </button>
                  ) : trip ? null : (
                    <span className="raid-pet-actions">
                      <button
                        type="button"
                        className="amgi-btn amgi-btn-secondary amgi-btn-sm"
                        aria-label={`${p.names[plv.stage]} 함께하기`}
                        disabled={!canActivate(state, p.id)}
                        onClick={() => act(activatePet(state, p.id, Date.now()), `${p.names[plv.stage]} · 영웅 곁으로`)}
                      >
                        함께
                      </button>
                      <button
                        type="button"
                        className="amgi-btn amgi-btn-secondary amgi-btn-sm"
                        aria-label={`${p.names[plv.stage]} 여행 보내기`}
                        disabled={!canSendTrip(state, p.id)}
                        onClick={() => act(sendTrip(state, p.id), `${p.names[plv.stage]} 여행 출발`)}
                      >
                        여행
                      </button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      {unknown.length > 0 && (
        <div className="raid-gear-unknown">
          <span className="raid-sub">아직 못 만난 펫</span>
          <span className="raid-gear-unknown-row">
            {unknown.map((p) => (
              <span key={p.id} className="raid-gear-unknown-item raid-pet-unknown" aria-label="아직 못 만난 펫">
                <PetArt species={p.id} size={36} silhouette />
              </span>
            ))}
          </span>
        </div>
      )}
    </section>
  );
}

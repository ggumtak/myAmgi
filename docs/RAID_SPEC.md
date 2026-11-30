# 기억 레이드 (Memory Raid) — design spec v1 (2026-11-30)

Owner's wish: the app should feel like raising a character and raiding monsters that grow with
him, with a weapon he upgrades. This is a layer ON TOP of Anki. It never changes scheduling,
never blocks or delays a review, and never punishes.

## 1. The loop

1. Answering a card makes the hero strike the monster on screen (a slim strip in the reviewer).
2. Monsters die every ~8–12 good answers. Every 5th stage is a boss (~35–45 answers).
3. Kills drop gold; bosses also drop a core. Reviews give hero XP.
4. Between sessions the owner spends gold in the forge to strengthen the weapon; at +10 the
   weapon evolves into its next form with boss cores.
5. A stronger weapon and a higher hero level let him push to higher stages, where monsters are
   tougher and drop more. The stage number, hero level, weapon form and the monster codex are
   the long-term growth he sees.

## 2. Rules (all numbers live in one tunable table, `raidRules.ts`)

### Damage of one answer
`damage = round(attack × ratingFactor × comboFactor × critFactor)`
- `attack = weaponAttack(form, plus) + heroLevel × 2`
- ratingFactor: Again 0 (the monster blocks; combo resets), Hard 0.6, Good 1.0, Easy 1.25.
  Two-button mode: 모름 = Again, 암기 완료 = Good.
- comboFactor: `1 + min(combo, 30) × 0.02` (max ×1.6). Combo = consecutive non-Again answers.
- critFactor: ×2 when the answered card was a mature review (interval ≥ 21 days before the
  answer) and the rating is not Again: "장기기억 일격".
- Anti-farming: an answer given less than 1.2 s after the card appeared gives no damage, no XP
  and no gold, and does not raise the combo (it does not reset it either).
- Again is never a loss: no HP for the hero, nothing taken away.

### Stage and monster
- Stage `s` starts at 1. Monster HP: `hp(s) = round(60 × 1.11^(s-1))`, boss stages
  (`s % 5 == 0`) × 4.
- Killing the monster of the highest stage reached advances the stage by 1. Overkill damage
  carries into the next monster.
- Pacing guard: the forge prices and HP curve are tuned so a monster takes roughly 8–12
  ordinary Good answers when the weapon is kept roughly up to date, and noticeably more when
  it is neglected (that is the reason to forge). Add a unit test that simulates 2,000 Good
  answers with "buy whenever affordable" and asserts the average answers per normal monster
  stays within 6–14 across the run.
- Roster: 10 normal monster species + 5 bosses, cycling by stage with a tier colour/label
  every full cycle (e.g. "슬라임", "슬라임 Ⅱ"). Korean names, playful and short.

### Rewards
- Gold: normal kill `round(12 × 1.08^(s-1))`, boss kill × 6, plus 1 gold per damaging answer.
- Core: 1 per boss kill.
- Hero XP: Hard 6, Good 10, Easy 12, crit +10, kill +15, boss kill +80.
  Level `L` needs `round(80 × L^1.6)` XP to reach `L+1`. Titles every 5 levels (Korean, fun).

### Forge
- Weapon forms (6): 나무 검 → 청동 검 → 강철 검 → 룬 검 → 용의 검 → 별빛 검.
- Each form has plus 0–10. `weaponAttack(form, plus) = base[form] × (1 + 0.12 × plus)`,
  base = [10, 26, 62, 140, 310, 680].
- Upgrade +1: gold cost `round(40 × 1.9^form × 1.22^plus)`. Never fails.
- Evolve at +10: needs cores `[1, 2, 3, 5, 8]` (form 0→1 … 4→5) and gold = 3 × the last
  upgrade cost. Resets plus to 0. After the last form, plus has no cap (cost keeps growing).

## 3. State, sync and honesty

- One record, all fields monotonic counters so two devices can be merged without loss:
  `{ v: 1, xp, goldEarned, goldSpent, coresEarned, coresSpent, weaponForm, weaponPlus,
  stage, stageDamage, kills, bossKills, bestCombo, codex: number[] (species ids seen/killed) }`.
  Derived: gold = earned − spent, level from xp.
  Merge rule: field-wise max, except `(weaponForm, weaponPlus)` and `(stage, stageDamage)`
  which compare as ordered pairs; codex = union.
- Stored in the Anki collection config under key `myamgi.raid` (JSON), so it travels with the
  ordinary AnkiWeb sync on the owner's one account, and mirrored in host prefs (`raid.state`)
  as the local copy. On load and after every sync: merge the two, write back if changed.
  Verify first that `getConfigJson`/`setConfigJson` work through `/_anki/` on the dev host and
  survive a sync between two hosts (tools for that are described in the brief); if col config
  cannot be used, fall back to host prefs only and say so in the report.
- Writes are debounced (at most one col-config write per 20 s while studying, plus one when the
  reviewer is left / the page is hidden) so reviewing never waits on them. A col-config write
  must NOT discard the backend's study queue or undo history; verify that the reviewer's undo
  still works after a raid save, and if it does not, save only when leaving the reviewer.
- Undo of an answer takes its reward back exactly (damage, xp, gold, kill, stage). Redo gives
  it again. Keep a per-session ledger keyed like `SessionProgress` does (undo step ids).

## 4. Screens

### Reviewer strip (the only thing visible while studying)
One 44 px row between the info row and the card: `[monster 36px] name · Lv/stage  [HP bar]  ⚔ weapon icon`.
- On a damaging answer: the monster flinches (120 ms), the HP bar drops with a white "lag"
  segment, and a damage number floats up from the monster (crit: bigger, yellow, "!" ).
- On a kill: the monster pops (scale + fade, 260 ms), a small "+12 G" floats, the next monster
  slides in. No modal, no toast, nothing to tap. A boss kill adds one line in the strip for 2 s:
  "보스 처치! 코어 +1".
- Again: the monster shows a small shield blink; nothing else.
- The strip never changes the card's size mid-card (fixed height) and never steals focus or keys.

### Session end
The existing congrats screen gains a "오늘의 전리품" block: damage dealt, monsters killed,
gold, cores, XP gained with a level bar, best combo, and a button "대장간 가기".
Numbers count up over ~600 ms (not on e-ink).

### Home card
On the deck list, under the daily goal card: one compact card "기억 레이드":
hero level + title, weapon name "+N" with its icon, stage, gold, and a chevron to `#/raid`.
If an upgrade is affordable, a small dot on the forge side.

### `#/raid` screen (own top bar with back)
Three sections on one scrolling page:
1. 영웅: level, XP bar, title, totals (kills, bosses, best combo).
2. 대장간: big weapon art, attack now → attack after, cost, "강화" button (the 3D primary
   button), and at +10 the "진화" button with its core cost. A successful upgrade plays a short
   hammer animation + sound; the attack number ticks up.
3. 도감: grid of monster tiles; unseen ones are silhouettes with "???".

### Settings › 학습 › 기억 레이드
Switches: 기억 레이드 (master, default ON on `pro`, OFF on e-ink/`comet`), 효과음 (default ON),
연출 (animations, default ON). Study menu: "레이드 표시 켜기/끄기" toggles the master switch.

## 5. Look and feel

- Follow `docs/UI_SPEC.md` exactly: flat vivid colours, 2 px outlines, 4 px bottom edge, the
  existing tokens. No new fonts, no images from the network, no emoji as art.
- Monsters, bosses and weapons are small inline SVGs drawn in that style (simple rounded
  shapes, 2 px dark outline, 2–3 flat colours, a face with character). Each species must be
  recognisable as its own creature at 36 px and charming at 120 px. Put them in one module.
- Sound: Web Audio synthesis only (no files): hit (short soft thump + bright blip whose pitch
  rises one scale step per combo up to 12 steps, then stays), crit (two-note sparkle), block
  (low dull thud), kill (quick rising three-note), boss kill (short fanfare), forge (metal
  ting). Master gain low (pleasant at phone volume), created lazily on first user gesture,
  never while the card's own audio is playing over it at more than half its level.
- E-ink theme and `prefers-reduced-motion`: no animation, no floating numbers, no sound by
  default; the strip shows static monster + HP text ("HP 132/400").
- Everything off = the reviewer looks and behaves exactly as before this feature.

## 6. Out of scope for v1
Pets, islands, per-deck eggs, quests, haptics (needs a native build), multiplayer anything.

## 7. Addendum v1.1 (owner, 2026-11-30): one long game, with skills

The owner wants a game he raises for months across every deck (MapleStory-like), with skill
effects. This section extends, and where it conflicts overrides, sections 1–5.

### One character for the whole collection
The hero, weapon, stage, skills and codex belong to the owner, not to a deck. Every review in
any deck feeds the same character. Nothing in the raid is per deck.

### Long growth
- No level cap. The XP curve of §2 stays; titles continue past level 100.
- Job advancement (전직) at levels 10, 30, 60, 100: 견습 검사 → 검사 → 기사 → 마검사 → 기억의 군주.
  Each advancement is announced on the session-end screen and on `#/raid` (never during
  review), changes the hero's art/emblem, and unlocks the skills of that tier.
- Regions: every 20 stages is a region with its own name and strip background tint
  (잊힌 숲 → 메아리 동굴 → 서리 고개 → 불씨 화산 → 별의 회랑, then cycling with Ⅱ, Ⅲ …).
  `#/raid` shows the current region and a simple progress line through it.
- Stage numbers are unbounded; the curves in §2 already scale.

### Skills
All skills trigger on their own from answering cards. There is never a button to press during
review, and no skill changes how a card is answered.
- Skill points: 1 per hero level gained. Spent on `#/raid` in a new "스킬" section (between
  대장간 and 도감). Each skill has levels 1–20 (cost 1 point per level) and a job-tier
  requirement. Points can be reset for gold (cost grows with level) so a choice is never a trap.
- Skill list (numbers in `raidRules.ts`, tune so each is clearly felt but none dominates):
  1. 연속 베기 (견습 검사): every 5th combo answer adds an extra hit of 60% + 8%/level.
     Effect: a double slash arc across the monster.
  2. 급소 간파 (검사): 장기기억 일격 multiplier ×2 → ×(2 + 0.1/level).
     Effect: a bright cross flash and a bigger number.
  3. 황금 손 (검사): gold from kills +4%/level. Effect: coins scatter on a kill.
  4. 집중의 오라 (기사): combo factor cap rises from 30 by 2 combos/level, and at combo ≥ 10 the
     strip shows a soft aura behind the hero's weapon icon.
  5. 끈기 (기사): once every (12 − level/2, min 3) answers, an Again does not reset the combo.
     Effect: a small shield ring on the combo counter.
  6. 번개 강타 (마검사): a charge gauge fills by 1 per damaging answer; at 20 − level/2 (min 10)
     the next non-Again answer releases a strike of 400% + 30%/level. Effect: the signature
     skill: a lightning bolt down the strip, a brief white flash confined to the strip (never
     the card), a thunder sound, a large damage number. The gauge is a thin line under the HP bar.
  7. 기억의 폭풍 (기억의 군주): after a boss dies, the next 10 answers deal +50% + 5%/level.
     Effect: drifting sparks in the strip while active.
- Effects live inside the strip only, last ≤ 500 ms, never cover the card, and are off with the
  연출 switch, on e-ink and under reduced motion (the damage still applies; the number is shown
  as static text on e-ink).
- Undo must take a skill's extra damage, gauge change and "끈기" use back exactly as well.

### State additions (all mergeable as in §3)
`skills: number[]` (level per skill id; merge = element-wise max), `skillResets` (counter),
`charge` and other per-session gauges are session state, not persisted. Skill points available
= levels gained − sum(skill levels); after a reset on one device and spending on another the
merge could exceed the points available: on load, if spent > available, trim from the
highest-id skills down until it fits.

### Screens
- `#/raid` order: 영웅 (with job emblem, region) → 대장간 → 스킬 → 도감.
- Home card: add the job name next to the level; show a dot when skill points are unspent.

## 8. Addendum v1.2 (owner, 2026-11-30): several ways to grow, raid bosses you grow into

Reference feel: Korean "…키우기" idle RPGs centred on raids and skills (Soul Weapon style):
many small growth tracks that all feed one number, and bosses that are out of reach today and
fall next week. Extends §1–7; overrides them where it conflicts.

### 전투력 (combat power)
One headline number shown on the home card, `#/raid` and the session-end screen:
a deterministic function of everything that makes the hero hit harder (attack, crit, combo cap,
skill levels, runes, relics). Every growth action shows "전투력 12,340 → 12,910 (+570)".
It is for display and for the raid boss hints; damage still comes from the real rules.

### More growth tracks (each has its own currency, so there is always something to raise)
1. 강화 (gold) and 진화 (cores): as in §2.
2. 룬 (rune dust, from raid bosses): three runes on the weapon, each level 0–∞, cost in dust
   growing ~×1.18 per level: 힘의 룬 (attack +3%/level), 예리의 룬 (crit multiplier
   +0.05/level), 재물의 룬 (gold +3%/level).
3. 유물 (memory shards, from the daily expedition bonus): permanent relics. A relic is unlocked
   by the first clear of a specific raid boss and then levelled with shards (cost ~×1.25 per
   level). Each has one clear effect (e.g. boss damage +5%/level, XP +3%/level, charge gauge
   −1 answer per 5 levels, combo factor +0.2%/level per combo). At least 6 relics in v1.
4. 스킬 (skill points): as in §7.
`#/raid` gets tabs or anchored sections: 영웅 · 대장간(강화/진화/룬) · 유물 · 스킬 · 레이드 · 도감.
A track with something affordable shows a dot, on its tab and on the home card.

### 원정 보너스: several decks in one day
- A deck counts for today once 10 damaging answers were given in it (top-level deck of the
  card; anti-farm rule of §2 applies). "Today" = Anki's day (use the collection's rollover,
  i.e. the same day number the scheduler uses).
- Rewards on reaching 1 / 2 / 3 / 4 / 5 decks today: memory shards 1 / 2 / 3 / 5 / 8 and gold
  equal to 1 / 2 / 3 / 4 / 6 normal kills of the current stage. Granted automatically, shown as
  one quiet line in the strip for 2 s ("원정 2덱째 · 기억 조각 +2") and listed on the
  session-end screen. The home card shows today's count as small pips (●●○○○).
- State: `expedition: { day, decks: number[], claimed }`; merge: newer `day` wins, same day =
  union of decks and max of claimed; the shards/gold themselves are in the earned counters.

### 레이드 보스: out of reach first, beaten later
Separate from the endless stage ladder.
- A data-driven roster in ONE file (`raidBosses.ts`): `{ id, name, art, hp, answers, region,
  recommendedPower, firstClear: {...}, repeatClear: {...}, relicId? }`. Adding a boss later is
  adding one entry (plus its SVG). Ship 8 bosses in v1 whose HP spans from "beatable in the
  first week" to "months away" (roughly ×3 HP per boss).
- A challenge is armed on `#/raid` › 레이드 ("도전"). The next `answers` damaging answers
  (default 30) in any deck then hit the raid boss instead of the stage monster; the strip shows
  the boss, its HP and "남은 공격 18". Stage progress pauses meanwhile; XP still accrues.
- Win (HP reaches 0 within the answers): first clear gives rune dust, cores, and unlocks its
  relic; repeat clears give a smaller dust reward. Lose: nothing is lost; the best result is
  recorded ("최고 기록 62%") and shown on the boss card with the gap to the recommended power,
  so the owner sees himself closing in. One challenge at a time; it can be abandoned freely;
  an unfinished challenge continues in the next session.
- The win is announced on the session-end screen (and a 2 s line in the strip), never a modal.
- State: `raidBest: number[]` (best damage fraction per boss ×1000, merge = max),
  `raidClears: number[]` (merge = max), `relics: number[]` (level per relic, 0 = locked but
  unlocked flag derives from raidClears; merge = max), `runes: number[]` (max),
  `dustEarned/dustSpent`, `shardsEarned/shardsSpent`, and the armed challenge
  `{ bossId, answersLeft, damage, startedAt }` (merge: the one with the later `startedAt`).
- Tune with a simulation test: a player answering 150 cards/day at 85% Good who spends
  everything sensibly first beats boss 1 within days 2–5, boss 4 within days 20–45, and has
  not beaten boss 8 by day 90. Report the simulated first-clear days.

### Undo
Raid-boss damage, expedition counting and their rewards follow the same exact undo/redo rule.

## 9. Addendum v1.3 (owner, 2026-11-30): beat something new often

The owner's correction to §8: three months without beating a boss is far too slow. The feeling
"I could not beat this, and now I can" must come OFTEN. This overrides the raid boss numbers
and the tuning target of §8.

- Roster: at least 40 raid bosses in v1 (data-driven as before). HP grows about ×1.35–1.5 per
  boss, not ×3. Use ~12 distinct boss designs and reuse them in tiers with a clear visual
  change per tier (colour scheme, crown/horns/aura, name suffix: "…", "분노한 …", "고대의 …",
  "심연의 …") so a reused design still reads as a new, stronger enemy.
- Cadence target (simulation test, 150 cards/day, 85% Good, spending sensibly):
  boss 1 on day 1; a new first clear every 2–4 days on average through the whole roster, and
  never more than 7 days between two first clears; the last boss falls around day 100–140.
  Report the simulated first-clear day of every 5th boss and the longest gap.
- There is always a "next" boss just out of reach: after a first clear, the boss card of the
  next one shows the best result and the power gap, and the home card names it
  ("다음 목표: 고대의 골렘 · 최고 78%").
- Generous rewards, every time:
  - First clear: rune dust, cores, memory shards and gold together worth roughly 2–3 days of
    normal income at that point, plus the relic if the boss has one (a relic at least every
    4th boss; later relic unlocks may add levels/caps to existing relics rather than only new
    ones). The session-end screen shows the haul as its own block.
  - Repeat clear: about 30–40% of the first-clear dust and gold, so farming a beaten boss is a
    real, worthwhile way to grow, not a consolation.
  - A failed attempt still pays a small consolation scaled by the damage fraction
    (e.g. up to 10% of the repeat reward), so trying a too-strong boss never feels wasted.
- Stage bosses (every 5th stage) also get a visible reward bump (the ×6 gold of §2 becomes ×8,
  plus a small amount of rune dust from stage 20 on).
- Keep the long tail without stalling: when the roster is exhausted, the last tier repeats as
  "무한 레이드 N단계" with HP ×1.4 per step and the repeat-clear rewards scaling with it.
- Art stays original inline SVG (no downloaded asset packs: licences vary and the bundle must
  stay small and consistent with UI_SPEC).

## 10. Addendum v1.4 (owner, 2026-11-30): no spoilers, wall bosses, more study = more reward

- No spoilers: nothing in the app (and nothing the developers tell the owner) says how many
  days a boss takes. The simulation of §9 stays as an internal test only.
- Each raid boss card shows two numbers instead: 최소 전투력 and 권장 전투력.
  - 권장: with this power an ordinary run (no thought given to build or timing) wins with high
    probability (≥ 85% in simulation).
  - 최소: the lowest power at which a well-played attempt can still win (≥ 50% in simulation
    with a good build and good timing). Roughly 70–75% of the recommended power.
  - Derive both from the same simulation code that the tests use, so they stay true when the
    numbers are retuned. The card colours the owner's own power against them (below 최소 /
    between / above 권장) without any time estimate.
- Strategy must be real, since skills fire on their own: the owner's choices are
  (a) the build: where skill points, runes and relic shards go (boss-damage vs. crit vs.
  charge-speed builds must give visibly different raid results, with no single best answer),
  (b) timing: arming the challenge when the 번개 강타 gauge is nearly full or 기억의 폭풍 is
  active carries that state into the fight, (c) the deck: crits come from mature cards, so a
  deck full of old cards hits harder. Say these three briefly in a "공략 팁" line on the 레이드
  section (general tips, never numbers of days).
- Wall bosses: every 5th raid boss (5, 10, 15, …) is a marked "관문 보스" with a clearly larger
  jump (about ×2.2–2.6 HP over the previous instead of ×1.35–1.5), its own bigger art frame,
  and a first-clear reward about 3× an ordinary boss of that point plus a guaranteed relic
  unlock or relic cap increase. The ordinary bosses after a wall resume the gentle steps, so a
  wall is the only place the owner is held for a while (target: under 10 days at 150 cards/day
  for a sensible spender; the "never more than 7 days" rule of §9 applies to non-wall bosses).
- More study always pays more: no daily caps on XP, gold, dust or shards from answering;
  every reward source scales with answers given. Add growth tracks that grow from sheer volume
  so there is always something rising:
  - 숙련도 (weapon mastery): total damaging answers ever → mastery levels, each +1% attack,
    unbounded, shown with a bar under the weapon.
  - 도감 보너스: every species' kill count has milestones (10 / 50 / 200 / 1000 kills) that each
    give a small permanent bonus (attack, gold or XP), shown on the codex tile.
  - 일일 누적 보상: today's damaging answers pass thresholds (30 / 60 / 100 / 150 / 200 / 300 /
    every +100 after) that pay rising gold + dust + shards; shown as one thin bar on the home
    card ("오늘 132장 · 다음 보상 150"). It never ends, so the 400th card of a day still pays.
  All three are monotonic counters or derive from them (mastery from `hits`, codex from
  `speciesKills[]` with element-wise max merge, daily from `{ day, hits, claimed }` merged like
  the expedition record).
- 전투력 includes mastery and codex bonuses.

## 11. Addendum v1.5 (owner, 2026-11-30): stats, chests, gear, pets

The owner wants the "full package": combo, crit, boss fights (already in), plus allocatable
stats on level-up, treasure chests (gacha feel, never paid), gear, and pets that hatch, evolve
and go exploring. Build these AFTER §1–10 are solid; anything unfinished stays hidden.

### Stats (level-up choice)
- 3 stat points per hero level, spent on `#/raid` › 영웅: 힘 (attack +1.5%/pt), 민첩 (combo
  factor per combo +0.05%/pt and the anti-farm-safe "빠른 손" bonus: none; speed never pays),
  지능 (XP +1%/pt, skill damage +1%/pt), 행운 (gold +1%/pt, crit multiplier +0.01/pt, chest
  rarity weight +0.5%/pt). Reset for gold like skills. The level-up line on the session-end
  screen says "스탯 포인트 +3 · 스킬 포인트 +1" and links to `#/raid`.
- State: `stats: number[]` (element-wise max; trim rule as for skills).

### Treasure chests
- Earned, never bought: stage boss kill (나무 상자), raid first clear (은 상자; wall boss 금 상자),
  daily cumulative thresholds, expedition 3+ decks, every 5 hero levels.
- Opened on `#/raid` › 상자 (never during review): a short open animation, then the item with
  its rarity colour (일반/고급/희귀/영웅/전설). "모두 열기" for many.
- Contents are deterministic from (chest type, the chest's running index), so two devices that
  both open chest #17 get the same item and the state merges cleanly:
  `chestsEarned[type]`, `chestsOpened[type]` (max).
- A chest gives one of: a gear piece (see below), a pet egg or pet food, gold/dust/shards.
  Pity: a 영웅+ item at least every 20 silver/gold chests.

### Gear
- Slots besides the weapon: 투구, 갑옷, 장갑, 반지, 목걸이. Each gear piece is one of a fixed
  catalogue (id, slot, rarity, art, one main bonus + one sub bonus). At least 30 pieces in v1.
- Owned gear is a set that only grows (`gear: number[]` = level per catalogue id, 0 = not
  owned; merge = max). A duplicate from a chest raises that piece's level (+ bonus) instead of
  being wasted. The best owned piece per slot can be equipped; `equipped: number[]` per slot
  (merge: the one from the record with the later `equippedAt`).
- Set bonus for wearing 2 / 4 pieces of the same family (3–4 families).

### Pets
- An egg hatches after N damaging answers (shown as cracks on the egg on the home card and
  `#/raid` › 펫). Species 8+ in v1, each with 3 evolution stages reached by pet level; pet XP
  comes from answers while it is the active pet and from pet food.
- The active pet sits beside the hero in the strip and adds its own small hit on every 3rd
  damaging answer (visible, with its own tiny effect), plus one passive by species (gold,
  crit, charge speed, XP…). Evolution is a moment on the session-end screen / `#/raid`.
- Exploring: pets that are not active can be sent out on `#/raid` › 펫; an expedition completes
  after a number of the owner's damaging answers (not wall-clock time, so it rewards studying,
  and it is mergeable), then returns with loot (gold, dust, food, sometimes a chest).
  `pets: { level, xp }[]` per species (max merge), `petTrips: {speciesId, startHits, need}[]`
  (merge: union by speciesId, later start wins), claimed-trip counter.
- A pet never dies, never gets sick, never loses anything.

### 전투력 and screens
전투력 includes stats, gear and the active pet. `#/raid` sections become:
영웅(스탯) · 대장간 · 장비 · 펫 · 상자 · 유물 · 스킬 · 레이드 · 도감, as a horizontally
scrollable tab bar with dots where something can be done. The home card stays one compact card.

_Implementation note (2026-11-30, polish round): job advancement is tuned to levels 10 / 50 / 80 / 125 on a straight XP line (level L needs 60 + 20L XP), so 검사, 기사, 마검사 and 기억의 군주 come within the first months; the live numbers are in `web/src/components/raid/raidRules.ts`._

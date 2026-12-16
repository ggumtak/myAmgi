# myAmgi UI specification — "Playful" design system (2026-12-12)

One React app (`web/`) for phone, tablet, Comet e-ink and PC. Read `ARCHITECTURE.md` first.
The information architecture stays Anki's (decks → overview → reviewer, browser, editor, stats, settings).
The look follows the game-style study apps the owner picked as the reference: vivid flat colours, thick 2px outlines,
"3D" buttons and cards with a heavier bottom edge, heavy rounded type, a daily goal, collectible friends and a seven-day history on the home screen.

Three rules decide every screen:

1. **One chunky surface per group, never a box inside a box.** A group of related things is one card
   (2px outline, heavier bottom edge). Inside it, rows are separated by 2px lines, not by more cards.
2. **Big and heavy.** Titles 900, buttons and labels 800, body 600. Nothing a user must read is smaller than 13px.
   Numbers that matter (due counts, goal %) are the largest thing on the screen.
3. **Colour means something.** Green = go / correct / review. Blue = new / selected / info. Red = again / learning / danger.
   Orange = hard / streak. Anything told by colour also has a label or shape (e-ink has no colour).

## 1. Tokens (CSS custom properties on `:root[data-theme=...]`)

| Token | light | dark | eink |
| --- | --- | --- | --- |
| `--bg` (page) | `#FFFFFF` | `#131F24` | `#FFFFFF` |
| `--surface` (cards, sheets) | `#FFFFFF` | `#131F24` | `#FFFFFF` |
| `--surface-2` (inputs, pressed, selected row, tracks) | `#F3F6FA` | `#202F36` | `#FFFFFF` |
| `--line` (all outlines and dividers) | `#E0E7EE` | `#37464F` | `#000000` |
| `--line-strong` (bottom edge of neutral cards/buttons) | `#CED9E5` | `#2B3940` | `#000000` |
| `--text` | `#223247` | `#F1F7FB` | `#000000` |
| `--text-2` | `#55667A` | `#B3C2CA` | `#000000` |
| `--text-3` (placeholders, zero counts, inactive tabs) | `#64758B` | `#8EA3AE` | `#000000` |
| `--green` / `--green-edge` / `--green-soft` / `--green-text` | `#008969` / `#00664F` / `#DDF8EE` / `#007258` | `#55DFA6` / `#2AB789` / `rgba(85,223,166,.16)` / `#68E4B1` | `#000` / `#000` / `#FFF` / `#000` |
| `--blue` / `--blue-edge` / `--blue-soft` / `--blue-text` | `#386FDF` / `#2657B8` / `#E8F1FF` / `#295FC5` | `#49C0F8` / `#3A9BC9` / `rgba(73,192,248,.16)` / `#49C0F8` | same as green row |
| `--red` / `--red-edge` / `--red-soft` / `--red-text` | `#FF4B4B` / `#D33131` / `#FFDFE0` / `#C92A2A` | `#EE5555` / `#C33F3F` / `rgba(238,85,85,.16)` / `#FF7070` | same |
| `--orange` / `--orange-edge` / `--orange-soft` / `--orange-text` | `#FF9600` / `#CD7900` / `#FFF0D5` / `#B25900` | `#FFAB33` / `#D98A1B` / `rgba(255,171,51,.16)` / `#FFAB33` | same |
| `--purple` / `--pink` / `--yellow` (deck tiles, mark star) | `#CE82FF` / `#FF86D0` / `#FFC800` | same | `#000` |
| `--on-color` (text on a filled colour button) | `#FFFFFF` | `#131F24` | `#FFFFFF` |
| `--backdrop` | `rgba(0,0,0,.45)` | `rgba(0,0,0,.6)` | `rgba(0,0,0,.35)` |

Semantic aliases (keep these names; screens use them, never raw hex):
`--primary` = green, `--primary-edge`, `--primary-soft`, `--on-primary`;
`--count-new` = `--blue-text`, `--count-learn` = `--red-text`, `--count-review` = `--green-text`;
`--again` = red, `--hard` = orange, `--good` = green, `--easy` = blue (each with `-edge`, `-soft`, `-text`);
`--danger` = red, `--warn` = orange, `--ok` = green; `--selected` = blue.
Flags (Anki's 7, same order): `#FF4B4B`, `#FF9600`, `#58CC02`, `#1CB0F6`, `#FF86D0`, `#2BD9C5`, `#CE82FF`; in `eink` a flag is its number in a black square.
Heatmap: `--heat-0..4` = `--surface-2`/`#E5E5E5`, `#D7FFB8`, `#A5ED6E`, `#58CC02`, `#46A302` (dark: `#202F36`, `#2F4A1E`, `#4E7A22`, `#79B933`, `#B8F05A`; eink: white → black in 5 greys).

Shape and size:

- `--outline: 2px` everywhere (also `eink`). `--edge: 4px` = the heavier bottom border of chunky cards and buttons (`eink`: 4px too).
- Radius: `--r-sm: 12px`, `--r-md: 16px` (buttons, inputs, list cards), `--r-lg: 20px` (big cards, dialogs), `--r-xl: 24px` (sheets), pill `999px`. `eink`: 6 / 8 / 10 / 12.
- No box-shadows except the floating add button and toasts (`0 4px 0 rgba(0,0,0,.12)` style hard shadow, none in `eink`). No blur, no gradients, no glow.
- Spacing on a 4px grid; screen gutter 16px (phone), 24px (≥840px). Minimum touch target 48px (56px `eink`).
- Motion: press = `transform: translateY(2px)` with the bottom edge shrinking 4px → 2px (60ms); sheets 180ms ease-out; progress bars 300ms. `eink`: none (`* { transition: none; animation: none }`). Respect `prefers-reduced-motion`.

Typography: bundled **Pretendard Variable** (npm `pretendard`, OFL) first, then `"Noto Sans KR", system-ui, sans-serif`.
Scale: 12 (tab labels only) / 13 / 15 (body) / 17 / 20 / 24 / 32 / 44 (hero numbers). Weights: body 600, secondary 600–700, labels and buttons 800, titles and big numbers 900.
Buttons and section labels have `letter-spacing: .01em`; titles `-.02em`. `font-variant-numeric: tabular-nums` on every number. `word-break: keep-all`.

## 2. Primitives (global classes in `styles/main.css`; screens compose these and add layout only)

- **Button** `.amgi-btn` (height 50px, radius 16, weight 800, 15px, `border-bottom: var(--edge) solid <edge>`; `:active` moves down 2px and the edge becomes 2px; `:disabled` = `--surface-2` fill, `--text-3` text, `--line` edge, no press).
  Variants: `.amgi-btn-primary` (green fill, `--on-color` text), `.amgi-btn-blue`, `.amgi-btn-danger` (red fill), `.amgi-btn-secondary` (surface fill, 2px `--line` outline + `--line-strong` edge, `--blue-text` text), `.amgi-btn-ghost` (no outline/edge, `--text-2`), sizes `.amgi-btn-lg` (56px, 17px), `.amgi-btn-sm` (40px, 13px, edge 3px), `.amgi-btn-block` (100% width), `.amgi-btn-icon` (48×48, ghost by default; icon buttons in bars have no outline).
  `eink`: primary/blue/danger = black fill + white text; secondary = white + black outline; ghost = underlined when it is the only affordance.
- **Card** `.amgi-card` (surface, 2px `--line` outline, bottom edge 4px `--line`, radius 20, padding 16). `.amgi-card-flat` (no heavier edge, for nested or dense places). `.amgi-card-pressable` (press animation, used for deck cards). Rows inside a card: `.amgi-row` (min-height 56px, padding 0 16px, 2px `--line` top divider between rows).
- **Section label** `.amgi-section-label` (13px/800, `--text-2`, uppercase not used, margin 20px 4px 8px).
- **Input / select / textarea** `.amgi-input` (48px, `--surface-2` fill, 2px `--line`, radius 16, 15px/600; focus = 2px `--blue` outline colour, no glow). Search field = input with a leading icon.
- **Chip** `.amgi-chip` (32px pill, 2px `--line`, 13px/800, `--text-2`); selected `[aria-pressed=true]` / `.is-active` = `--blue-soft` fill, `--blue` outline, `--blue-text`. Count chips `.amgi-chip-new|learn|review` = soft fill + matching text colour.
- **Segmented control** `.amgi-seg` (2px `--line` outline pill container, items 36px; active item = `--blue-soft` + `--blue-text`, 800).
- **Switch** `.amgi-switch` (52×32, track `--line`; on = `--green`; knob white with 2px outline). `eink`: on = black track + "켬" visible via knob position and a check mark.
- **Progress bar** `.amgi-progress` (height 16px, radius pill, track `--line`/`--surface-2`; fill `--green` with a lighter 4px inner highlight strip at the top (`rgba(255,255,255,.25)`); size `.amgi-progress-sm` 10px without highlight). `eink`: 2px black outline, black fill.
- 홈에서는 가로 진행 막대로 오늘 목표 대비 채점 수를 표시한다.
- **Deck tile** `.amgi-tile` (40px square, radius 12, filled with one of blue/red/green/orange/purple/pink chosen by a stable hash of the root deck name; shows the first grapheme of the deck name, white 900). 56px variant on the overview. `eink`: white with black outline, black letter. This replaces the keyword-guessing emblems.
- **Top bar** `.amgi-topbar` (56px + safe-area top, `--bg`, 2px `--line` bottom border; title 20px/900; back button = ghost icon button).
- **Bottom tab bar** `.amgi-bottomnav` (64px + safe-area bottom, 2px `--line` top border, 4 tabs: 학습 / 찾아보기 / 통계 / 설정; inactive `--text-3`, active = `--blue-text` label and the icon sitting in a 44×36 rounded rect with `--blue-soft` fill and 2px `--blue` outline; labels 12px/800). `eink`: active = black fill rect with white icon.
- **Rail** (≥840px) `.amgi-rail` (88px wide, same four items vertically with the same active style, "추가" as a `.amgi-btn-blue` square 56px at the top).
- 휴대폰에서는 추가 버튼을 하단 탭과 나란히 둔다. 왼손 모드는 가장 왼쪽에 배치한다.
- **Sheet / dialog** (`SheetOrDialog`): phone = bottom sheet, radius 24 top corners, 2px `--line` top outline, grabber 40×5; ≥840px = centred dialog max 480px, radius 20, 2px outline + 4px bottom edge. Title 20px/900. Footer buttons full-width stacked on phone (primary on top), right-aligned row on wide. Destructive actions confirm and name the object.
- **Action menu** rows: 56px, icon 22px in `--text-2`, label 15px/800, optional description 13px/600 `--text-2`; destructive rows `--red-text`.
- **Toast**: bottom-centre above the tab bar, `#3C3C3C` fill (dark: `#F1F7FB` with dark text), white 15px/800, radius 16, leading icon coloured by kind. `eink`: white with black outline.
- **Empty / error / loading states**: centred column, 24px/900 title, 15px/600 `--text-2` body, one primary + one secondary button. Loading = three bouncing dots in `--line` (static "불러오는 중…" text in `eink`). Errors keep "오류 로그 복사".

Breakpoints (one source of truth: CSS custom media in comments + `web/src/ui/breakpoints.ts`): phone `< 840px` (bottom tabs), `≥ 840px` rail, `≥ 1024px` two-pane lists. No other breakpoints.

## 3. App shell

- Bottom tabs are labelled 학습 / 찾아보기 / 통계 / 설정 ("학습" is the deck list).
- 휴대폰 홈 상단에는 앱 이름, 오늘의 친구, 연속 학습, 동기화, 더보기 버튼이 있다. 0일에도 불꽃을 눌러 기록과 알림 설정을 볼 수 있다.
- ≥840px: rail + content (max-width 720px single column, centred); ≥1024px list screens become two panes (list 400–440px + detail).
- The reviewer, editor, note types, deck options and embedded Anki pages hide the tab bar / rail and have their own top bar with a back button.
- Sync button states: idle, syncing (spinning icon; static "동기화 중" chip in `eink`), needs attention (orange dot), error (red `!` badge). The background-sync strip under the top bar is a `--blue-soft` bar with 13px/800 text and a "중단" ghost button.

Routes are unchanged (see `App.tsx`).

## 4. Home / deck list (`#/decks`)

1. **오늘의 목표**에서 예정 카드 전체 또는 고정 장수를 선택한다. 완료 수와 예상 소요 시간을 확인하며, 목표 달성 시 새싹 친구가 별을 들거나 홈에 둔 친구가 인사한다. 전자잉크는 글자와 진행 막대를 쓴다.
2. 최근 7일의 체크 표시와 오늘의 불꽃을 누르면 연속 일수, 일별 채점 수, 최근 1년 최장 기록과 배지를 볼 수 있다. 오늘 첫 채점 전에는 어제까지 이어진 기록을 유지한다.
3. 휴대폰은 학습 시작 버튼에서 대상 덱과 수량을 확인한다. 1024px 이상에서는 왼쪽 목록에서 덱을 고르고 오른쪽 상세 화면에서 시작한다.
4. 덱의 새 카드, 학습 중, 복습 수를 표시한다. 펼치기와 메뉴 버튼을 구분한다. 덱이 여섯 개 이상일 때 검색할 수 있다.
5. 기본 덱이 비어 있는 첫 화면에서 노트를 추가하거나 파일을 가져올 수 있다.

## 5. Deck overview (`#/deck/:id`)

- Header: 56px tile, name (24/900; parent path above for subdecks), ghost icon buttons 덱 설정 (gear) and ⋮ (the same deck menu as long-press on home, plus 설명 편집).
- Description clamped to 2 lines with "더 보기 / 접기"; hidden when empty.
- Three compact stat tiles 새 카드 / 학습 중 / 복습 (28/900 numbers).
- "학습 시작 · N장" (or a `--green-soft` congratulation box).
- One row of three small secondary buttons: 맞춤 학습 · 노트 추가 · 찾아보기 (filtered decks: 다시 만들기 · 조건 수정 · 찾아보기; 비우기 is in ⋮).
- "자세히" disclosure (closed by default): total cards and the maturity bar.

## 6. Reviewer (`#/study/:id`)

Full window, no tab bar.

- **Top bar** (56px): close `✕` (ghost icon button) · session progress bar (`.amgi-progress`, done ÷ (done + remaining), fills the row) · undo · overflow `⋮`.
  Overflow: 노트 편집, 깃발, 표시(mark), 필기장, 오디오 다시 재생, 카드 숨기기, 일시 중지, 잊기, 복습 날짜 지정, 카드 정보, 덱 옵션, 2버튼/4버튼 전환, 키보드 단축키, 노트 삭제.
- **Info row** (28px, under the bar): deck name 13px/800 `--text-3` left (ellipsis); right = remaining counts `15 · 1 · 5` in count colours 13px/900 with the current card's queue underlined (`eink`: prefixed 새/학/복).
- **카드**는 남은 공간을 채운다. 좌우 여백은 12px, 최대 너비는 820px, 모서리 반경은 22px, 아래쪽 테두리는 5px이다. 가운데에 정렬하고 내부는 카드 프레임으로 채운다. 깃발은 위쪽에 6px 색 띠로, 별표는 오른쪽 위에 노란 별로 표시한다. 오디오 버튼은 아래쪽에 둔다.
- **카드 타이머**는 오른쪽 위에서 정수 초를 보여 준다. 3.99999초까지는 3초로 표시하고 4초부터는 주황색 테두리로 강조한다. 전자잉크 테마는 흑백을 반전한다. 정답을 열면 시계 아이콘이 멈춤 아이콘으로 바뀌고 숫자는 채점할 때까지 그대로 유지된다. 4초가 되어도 자동으로 채점하지 않는다.
  Card frame defaults (`card-frame.html`): page background = `--surface`, text = `--text`, content **vertically centred when shorter than the frame** (flex column with `margin: auto` on the content so long cards still scroll from the top), base font 22px scaled by `study.fontScale`, the answer divider `hr#answer` = 2px dashed `--line`. Deck template CSS still wins.
- **Answer bar** (bottom, safe-area aware, 12px side padding, 8px gaps):
  - Before the answer: one `.amgi-btn-primary.amgi-btn-lg.amgi-btn-block` "정답 보기" (58px).
  - After, 4-button mode: four equal buttons 62px, radius 14, filled red / orange / green / blue with their edges, label 15px/900 on top and the next interval 12px/800 under it (`<1분`, `10분`, `3일`), text `--on-color`.
  - After, 2-button mode (preference `study.twoButton`; default on for the Comet/e-ink build, off elsewhere): `모름` (red) and `암기 완료` (green), each 64px, label 17px/900 + interval; order flips with `study.leftHanded`.
  - `eink`: buttons white with black outline + edge and black text; the "good" action (알맞음 / 암기 완료 / 정답 보기) is black-filled.
- 학습이 끝나면 빈 덱, 대기 중, 이 덱 완료, 전체 완료, 맞춤 학습 완료를 구분한다. 실제로 대기 중인 학습 카드가 있는 경우에만 초를 센다. 다른 덱이 남았다면 바로 이어서 풀 수 있다.
- Keyboard, volume keys, remote, tap zones, hanja taps: unchanged behaviour.

- **오늘의 친구**는 홈·복습·완료에서 직접 연다. 하루가 지나도 책과 알이 남는다. 100장마다 한 권을 완성하며 10·25·45·70·100장에 알을 받는다. 이번 권의 다섯 지점, 다음 알까지의 진행 막대와 남은 장수, 황금알까지의 거리를 표시한다. 1/3과 2/3에서 문구와 흔들림이 바뀐다.
- 일반 알은 세 번, 누적 다섯 번째마다 받는 **황금알**은 일곱 번 누른다. 전자잉크와 동작 줄이기에서는 한 번에 열 수 있다. **모두 열기** 결과는 새 친구를 먼저, 그 안에서 높은 등급부터 정렬한다. 등급은 글자와 테두리로 구분한다.
- 복습에는 작은 알 버튼만 둔다. 완료 요약에는 이번 학습으로 번 새김콩을 표시한다. 시트에는 잔액과 현재 친구 기준 20장 수입을, 등장 때는 능력과 획득 전후 20장 수입을 함께 보여준다. 큰 값은 만·억 단위로 줄이고 접근성 이름에 정확한 값을 넣는다.
- **내 도감**은 등급별 2열로 친구 30종을 표시한다. 실루엣에도 이름과 능력을 공개하고 화면에 가까워진 친구의 그림만 불러온다. 특별·전설 확정까지 남은 알과 짝꿍 12쌍의 진행도를 보여준다. 친구를 누르면 기본·왕관·옷 중 하나를 고르고 잠금 해제까지 남은 만남 수를 확인할 수 있다. ‘홈에 두기’로 선택한 모습은 홈과 학습 완료 화면에 나타난다.
- **맞춤 학습**은 덱 메뉴, 상세 화면, 완료 화면이 같은 선택지를 쓴다. 한도를 늘려 추가할 카드가 없다면 ‘일정 그대로 다시 풀기’를 우선 표시한다. 조건에 맞는 카드가 없으면 입력을 유지한다.

## 7. Card browser (`#/browse`)

- Search field (leading icon) with the cards/notes `.amgi-seg` and a "선택" ghost button on one row (wraps to two rows under 400px).
- Filter chips row (horizontal scroll, `.amgi-chip` with chevrons): 덱, 상태, 깃발, 태그, 노트 유형, 오늘 추가.
- Result bar: "62장" 13px/800 `--text-2` left, sort button (ghost, 13px/800) right.
- Rows (flat, 2px dividers, no cards; min 64px, padding 12px 16px): line 1 = question 15px/800 (one line), line 2 = answer 13px/600 `--text-2` (one line); no deck/due column on phones (only a 중지/숨김 chip when relevant; the ≥1024px table keeps deck and due columns). Flag = 4px coloured bar on the left edge; suspended = `--orange-soft` row fill + "중지" chip; marked = yellow star; selected (multi-select) = `--blue-soft` fill with a check box.
- Multi-select action bar: chunky bar above the tab bar with the count and the actions as icon+label buttons (horizontal scroll), destructive last.
- ≥1024px: list left, preview pane right (card frame in a `.amgi-card`, front/back `.amgi-seg`, meta rows under it).

## 8. Note editor, note types, deck options

- Own top bar: back · title · primary action as `.amgi-btn-primary.amgi-btn-sm` ("저장" / "추가"), secondary ("미리보기") as `.amgi-btn-secondary.amgi-btn-sm`.
- Editor: deck and note type pickers as two inputs side by side; formatting toolbar = a horizontally scrolling row of `.amgi-btn-secondary.amgi-btn-sm` icon buttons; each field = `.amgi-card-flat` with a 13px/800 label row (field name left, 고정 / HTML toggles as chips right) and the editable area below (17px/600, min-height 72px; focus = `--blue` outline); warnings as an `--orange-soft` strip with 13px/800 `--orange-text`; tags field last.
- Note type list: one `.amgi-card` with rows (name 15px/800, "노트 55개 · 필드 2개 · 카드 1장" 13px/600 `--text-2`, overflow button). Note type editor keeps its tabs as `.amgi-seg`.
- Deck options: core settings shown (preset, 하루 새 카드, 하루 최대 복습, learning/relearning steps, FSRS + 목표 기억률); everything else in a collapsed "고급 설정". Groups as `.amgi-card` with rows; number steppers = `−` / value / `+` built from `.amgi-btn-secondary.amgi-btn-sm` (40px) around a 64px input; presets as chips.

## 9. Statistics (`#/stats`)

- Deck scope chips (전체 덱 / 덱 선택).
- Default view: "오늘" 2×2 tiles (학습 카드, 정답률, 학습 시간, 7일 내 복습 예정), the year heatmap with 오늘 / 연속 / 최장 chips, and "앞으로 30일 복습 예정".
- "자세한 통계" disclosure (closed by default): maturity, 30-day trend, answer buttons, hourly, retention, link to the official Anki graphs.
- Charts: token colours, rounded bar tops, 2px axis, 12/700 `--text-3` labels; detail text appears when a bar or cell is tapped.

## 10. Settings (`#/settings`)

Android의 학습 설정과 불꽃 기록 창에 학습 알림을 표시한다. 사용자가 켰을 때만 시간과 기기 권한 안내가 나타난다. 지원 여부는 호스트의 `studyReminders`로 판별한다.

Two levels, like system settings. `#/settings` = one `.amgi-card` with 7 rows (동기화 · 학습 · 키보드·리모컨 · 화면 · 백업 · 도구 · 정보): icon tile, title, ONE live status line (e.g. "AnkiWeb 연결됨 · 3분 전", "밝음 · 글자 100%"), chevron; attention states get a red dot and `--red-text`.
Each category is its own page `#/settings/<sync|study|keys|display|backup|tools|about>` with a back button; `#/settings/update` = 정보 with the update sheet open. Rows have a title and at most one short description line.

**키보드·리모컨** (`web/src/keybindings.ts`, pref `study.keyBindings` = `{actionId: token[]}`; tokens like `Space`, `Ctrl+z`, `Shift+w`, `VolumeDown`, `DpadRight`): "볼륨 키로 학습" switch, then groups 채점 / 카드 / 기타 with one row per action (bound keys as removable chips + "+"). "+" opens a capture sheet ("지금 키를 누르세요"; keyboard keys are captured live, remote/volume keys are picked from chips because the Android shell forwards them only inside the reviewer). A key belongs to one action; assigning it elsewhere moves it with a toast. Fixed: Ctrl+1~7 flags, Esc. "기본값으로 되돌리기" with confirm. The reviewer's `?` sheet and the answer-button hints show the current bindings.

## 11. E-ink (`data-theme="eink"`, default on the `comet` flavor)

Pure `#000` on `#FFF`, 2px black outlines, 4px bottom edges kept (they read well on e-ink), no animation, no shadows, no colour-only meaning:
count columns and chips carry their labels (새 / 학습 / 복습), the selected item is black-filled or has a thick left bar, progress fills are black, flags are numbers in black squares, the answer buttons carry their names, and the single most likely action on a screen is black-filled. Touch targets 56px.

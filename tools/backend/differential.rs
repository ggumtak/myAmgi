// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
// Injected into scheduler::queue in disposable trees by differential.sh.
use std::fmt::Write;
use std::io::Write as _;
use anki_proto::scheduler::bury_or_suspend_cards_request::Mode;
use anki_proto::scheduler::card_answer::Rating;
use anki_proto::scheduler::{CardAnswer, GetQueuedCardsRequest, QueuedCards};
use rand::{Rng, SeedableRng, rngs::StdRng};
use crate::prelude::*;
use crate::services::SchedulerService;
use crate::timestamp::NOW;

#[derive(Clone, Copy, Debug)]
enum Step {
    Open, Fetch, Off, Zero, Intraday, Release, Specific, Answer(Rating),
    Bury(usize), Suspend(usize), Restore(usize), Undo, Redo, Raw(u32), Pref(u32),
    Seconds(u64), Tree, Timing, Switch, Reopen, GradeNow, Fsrs,
}
use Step::*;
use Rating::{Again, Easy, Good, Hard};

fn program(seed: u64) -> Vec<Step> {
    let day = Seconds(86400);
    let mut steps = match seed % 20 {
        0 => vec![Open, Bury(0), Fetch, Raw(4), Release, Timing, Off, Timing, Off],
        1 => vec![Off, Bury(0), Fetch, Raw(4), Timing, Open, Timing, Fetch],
        2 => vec![Open, Answer(Easy), Off, Undo, Redo, day, Off],
        3 => vec![Open, Answer(Easy), Off, Undo, day, Timing, Off, Redo],
        4 => vec![Off, Answer(Easy), Raw(4), Timing, Open, Answer(Easy), Fetch],
        5 => vec![Off, Raw(4), Timing, Open, Answer(Easy), Fetch],
        6..=8 => vec![Open, Answer(Again), Seconds(299 + (seed % 20 - 6)), Release, Off, Intraday],
        9 => vec![Off, Answer(Again), Seconds(301), Open, Intraday],
        10 => vec![Open, Answer(Again), Seconds(3600), Off],
        11 => vec![Open, Release, Specific, Open, Release, Undo, Open, Answer(Easy)],
        12 => vec![Open, Answer(Easy), Release, Undo, Redo, day, Off],
        13 => vec![Open, Pref(4), Timing, Fetch, Undo, Timing, Open, Answer(Easy)],
        14 => vec![Open, Raw(4), Fetch, Undo, Fetch, Redo, Fetch, Fetch],
        15 => vec![Open, Pref(4), Bury(0), Tree, Fetch, Undo],
        16 => vec![Open, Zero, Intraday, Suspend(0), Restore(0), Bury(1), Restore(1), Off],
        17 => vec![Open, Answer(Easy), Release, Reopen, Timing, Off, Open],
        18 => vec![Open, Answer(Again), Answer(Hard), Answer(Good), Answer(Again)],
        _ => vec![Off, Switch, Open, Release, Specific, Open, Undo, Fetch, Redo],
    };
    // Repeat the two raw-rollover limit probes with P3's reopen barrier.
    if matches!(seed % 400, 24|25) {
        steps.insert(steps.iter().position(|s| matches!(s, Timing)).unwrap(), Reopen);
    }
    let mut rng = StdRng::seed_from_u64(seed);
    for _ in 0..32 {
        let step = match rng.random_range(0..35) {
            0 | 1 => Fetch,
            2 | 3 => Open,
            4 | 5 => Off,
            6 | 7 => Release,
            8..=14 => Answer([Again, Hard, Good, Easy][rng.random_range(0..4)]),
            15 | 16 => Bury(rng.random_range(0..8)),
            17 | 18 => Undo,
            19 => Redo,
            20 => Raw([4, 23][rng.random_range(0..2)]),
            21 => Pref([4, 23][rng.random_range(0..2)]),
            22 | 23 => Seconds([299, 300, 301, 3600, 21600, 43200, 86400, 172800][rng.random_range(0..8)]),
            24 => Tree,
            25 => Timing,
            26 => Suspend(rng.random_range(0..8)),
            27 => Restore(rng.random_range(0..8)),
            28 => Zero,
            29 => Intraday,
            30 => { steps.extend([Open, Release]); Specific },
            // Several cards at once read the load balancer they have just changed.
            32 | 33 => { steps.extend([Open, Release]); GradeNow },
            34 => { steps.extend([Fsrs, Release]); Specific },
            _ => Switch,
        };
        steps.push(step);
    }
    steps.extend([day, Off, Fetch]);
    steps
}

#[derive(Clone, Copy, Debug)]
struct Case { mix: i32, fsrs: bool, mixed: bool }

struct Run {
    col: Collection,
    child: DeckId,
    cards: Vec<CardId>,
    case: Case,
    serial: u64,
    session: u64,
    effective_mix: i32,
    detached: bool,
    shown: Option<QueuedCards>,
    last_head: Option<i64>,
    _dir: Option<tempfile::TempDir>, // outlives both handles across a real reopen
}

impl Run {
    fn new(case: Case, seed: u64) -> Result<Self> {
        NOW.set((20_000 * 86400 + 43200) * 1000);
        let dir = (seed % 20 == 17 || matches!(seed % 400, 24|25)).then(|| tempfile::tempdir().unwrap());
        let mut col = if let Some(d) = &dir {
            crate::collection::CollectionBuilder::new(d.path().join("study.anki2")).build()?
        } else { Collection::new() };
        let prefix = seed % 20;
        let tight = matches!(prefix, 4|5);
        col.update_default_deck_config(|c| {
            c.new_mix = case.mix;
            c.bury_new = true;
            c.reviews_per_day = if tight { 1 } else { 3 };
            c.new_per_day = 2;
            c.relearn_steps = vec![10.0];
        });
        col.set_learn_ahead_secs(if prefix == 10 { 1200 } else { 300 })?;
        col.set_config_bool(BoolKey::Fsrs, case.fsrs, false)?;
        col.set_config_bool(BoolKey::ApplyAllParentLimits, true, false)?;
        // Shared preset, different per-deck limits. A switch changes one preset.
        let mut child = DeckAdder::new("Default::child").add(&mut col);
        child.normal_mut()?.review_limit = Some(if prefix >= 12 { 2 } else { 5 });
        child.normal_mut()?.new_limit = Some(1);
        col.add_or_update_deck(&mut child)?;
        let child = child.id;
        let mut cards = vec![];
        for deck in [child, DeckId(1)] {
            if deck == DeckId(1) && prefix < 12 { continue; }
            for i in 0..2 {
                let siblings = if i == 0 && (prefix == 2 || prefix >= 12) { 2 } else { 1 };
                let mut added = CardAdder::new().deck(deck).siblings(siblings)
                    .due_dates(["0"]).add(&mut col);
                added.sort_by_key(|c| c.id);
                for (ord, mut c) in added.into_iter().enumerate() {
                    c.template_idx = ord as u16;
                    if c.ctype == crate::card::CardType::Review {
                        c.due = if prefix == 5 { 30 } else { 24 + i + if deck == child { 0 } else { 2 }};
                    }
                    col.storage.update_card(&c)?;
                    cards.push(c.id);
                }
            }
            if prefix >= 12 {
                cards.push(CardAdder::new().deck(deck).add(&mut col)[0].id);
            }
        }
        // An uneven later workload for the load balancer to work with.
        for i in 0..60 {
            let mut c = CardAdder::new().deck(child).due_dates(["0"]).add(&mut col).pop().unwrap();
            c.interval = 30;
            c.due = 60 + i * i % 9;
            col.storage.update_card(&c)?;
        }
        col.server = true;
        col.set_configured_utc_offset(0)?;
        col.set_creation_utc_offset(Some(0))?;
        col.set_creation_stamp(TimestampSecs::now().adding_secs(-30 * 86400))?;
        col.set_v2_rollover(23)?;
        col.discard_undo_and_study_queues();
        assert_eq!(SchedulerService::sched_timing_today(&mut col)?.days_elapsed, 29);
        Ok(Self { col, child, cards, case, serial: 0, session: 0, effective_mix: case.mix,
            detached: false, shown: None, last_head: None, _dir: dir })
    }

    fn queue(&self) -> Option<&super::CardQueues> {
        self.col.state.card_queues.as_ref()
            .or(self.col.state.retired_queue.as_deref()) // v1
    }

    fn set_order(&mut self, mix: i32) -> Result<()> {
        if mix == self.effective_mix { return Ok(()); }
        self.effective_mix = mix;
        if !PATCHED {
            let c = &mut self.col;
            let deck = c.get_current_deck_id();
            let out = c.get_deck_configs_for_update(deck)?;
            let mut config = c.storage.get_deck_config(DeckConfigId(1))?.unwrap();
            config.inner.new_mix = mix;
            // Isolate only this synthetic op: it would otherwise erase Redo,
            // evict real Undo entries and become the next target of Undo.
            let history = std::mem::take(&mut c.state.undo);
            let changes = c.update_deck_configs(crate::deckconfig::UpdateDeckConfigsRequest {
                target_deck_id: deck, configs: vec![config], removed_config_ids: vec![],
                mode: anki_proto::deck_config::UpdateDeckConfigsMode::Normal,
                limits: out.current_deck.unwrap().limits.unwrap(),
                new_cards_ignore_review_limit: out.new_cards_ignore_review_limit,
                apply_all_parent_limits: out.apply_all_parent_limits,
                fsrs: out.fsrs, fsrs_reschedule: false, fsrs_health_check: out.fsrs_health_check,
                card_state_customizer: out.card_state_customizer,
            })?.changes;
            assert!(changes.changes.deck_config && c.can_undo() == Some(&Op::UpdateDeckConfig));
            c.state.undo = history;
        }
        Ok(())
    }

    fn fetch(&mut self, step: Step) -> Result<QueuedCards> {
        SchedulerService::get_queued_cards(&mut self.col, GetQueuedCardsRequest {
            fetch_limit: if matches!(step, Release|Zero) { 0 } else { 10 },
            intraday_learning_only: matches!(step, Intraday),
            myamgi_mode_v1: if matches!(step, Release) { 2 } else { u32::from(self.session != 0) }, // v1
            myamgi_session_v1: self.session, // v1
        })
    }

    fn apply(&mut self, step: Step) -> Result<String> {
        let shown = self.shown.take();
        match step {
            Open | Fetch | Off | Zero | Intraday => {
                if matches!(step, Open) && self.case.mixed {
                    self.serial += 1;
                    self.session = self.serial;
                } else if matches!(step, Off) {
                    self.session = 0;
                }
                self.set_order(if self.session != 0 { 1 } else { self.case.mix }).unwrap();
                self.detached = false;
                let q = self.fetch(step)?;
                self.last_head = q.cards.first().map(|c| c.card.as_ref().unwrap().id);
                let result = format!("{:?}", q);
                self.shown = Some(q);
                return Ok(result);
            }
            Release => {
                if self.session != 0 {
                    assert_eq!(self.fetch(Release)?, QueuedCards::default()); // v1
                    self.session = 0;
                    self.detached = true;
                }
            }
            Answer(_) | Specific => {
                let (id, states, rating) = if let Answer(rating) = step {
                    let Some(item) = shown.and_then(|q| q.cards.into_iter().next()) else {
                        return Ok("empty".into());
                    };
                    (item.card.unwrap().id, item.states.unwrap(), rating)
                } else {
                    let Some(cid) = self.last_head else { return Ok("empty".into()); };
                    let states = SchedulerService::get_scheduling_states(&mut self.col, anki_proto::cards::CardId { cid })?;
                    (cid, states, Easy)
                };
                let changes = SchedulerService::answer_card(&mut self.col, CardAnswer {
                    card_id: id, current_state: states.current,
                    new_state: match rating {
                        Again => states.again, Hard => states.hard,
                        Good => states.good, Easy => states.easy,
                    },
                    rating: rating as i32,
                    answered_at_millis: TimestampMillis::now().0,
                    milliseconds_taken: 700,
                    myamgi_session_v1: self.session, // v1
                })?;
                return Ok(format!("{id} {changes:?}"));
            }
            Bury(n) | Suspend(n) | Restore(n) => {
                let cards = &[self.cards[n % self.cards.len()]];
                if matches!(step, Restore(_)) { self.col.unbury_or_unsuspend_cards(cards)?; }
                else {
                    let mode = if matches!(step, Bury(_)) { Mode::BuryUser } else { Mode::Suspend };
                    return Ok(self.col.bury_or_suspend_cards(cards, mode)?.output.to_string());
                }
            }
            GradeNow => { let cards = self.cards.clone(); self.col.grade_now(&cards, 2)?; }
            Fsrs => { let on = self.col.get_config_bool(BoolKey::Fsrs); self.col.set_config_bool(BoolKey::Fsrs, !on, true)?; }
            Undo => { self.col.undo()?; }
            Redo => { self.col.redo()?; }
            Raw(hour) => { self.col.set_config_json("rollover", &hour, true)?; }
            Pref(hour) => {
                let mut prefs = self.col.get_preferences()?;
                prefs.scheduling.as_mut().unwrap().rollover = hour;
                self.col.set_preferences(prefs)?;
            }
            Seconds(s) => NOW.set(NOW.get() + s * 1000),
            Tree => return Ok(format!("{:?}", self.col.deck_tree(Some(TimestampSecs::now()))?)),
            Timing => return Ok(format!("{:?}", SchedulerService::sched_timing_today(&mut self.col)?)),
            Switch => {
                let id = if self.col.get_current_deck_id() == self.child { DeckId(1) } else { self.child };
                self.col.set_current_deck(id)?;
            }
            Reopen => {
                self.set_order(self.case.mix).unwrap();
                let mut builder = self.col.as_builder();
                std::mem::replace(&mut self.col, Collection::new()).close(None).unwrap();
                self.col = builder.build().unwrap();
                self.session = 0;
                self.serial = 0;
                self.last_head = None;
                self.detached = false;
            }
        }
        Ok("ok".into())
    }

    // Passive observation. Include even the not-yet-due intraday tail, full
    // scheduling choices, card data and complete history, without refreshing.
    fn record(&mut self, seed: u64, step: Step, trace: &mut String) -> Result<()> {
        NOW.set(NOW.get() + 10);
        // A refreshed cutoff can keep the same day number after preference
        // replay. Stock has a single queue, so track its expected ownership
        // separately from its contents and compare to v1's actual location.
        let cached = self.col.state.scheduler_info.map(|i| i.timing.next_day_at);
        let result = self.apply(step).unwrap_or_else(|e| format!("reject:{e:?}"));
        let c = &self.col;
        let day = c.state.scheduler_info.map(|i| i.timing.days_elapsed);
        let refreshed = cached != c.state.scheduler_info.map(|i| i.timing.next_day_at);
        if self.session != 0 && refreshed && !matches!(step, Open|Fetch|Off|Intraday|Zero)
            && self.queue().is_some_and(|q| day.is_some_and(|d| q.current_day != d)) {
            self.detached = true;
        }
        #[allow(unused_variables)]
        let location = if self.queue().is_none() { "none" }
            else if self.detached { "detached" } else { "active" };
        assert!(c.state.card_queues.is_none() || c.state.retired_queue.is_none()); // v1
        let location = if c.state.retired_queue.is_some() { "detached" } // v1
            else if c.state.card_queues.is_some() { "active" } else { "none" }; // v1
        assert_eq!(c.state.today_active, self.session != 0); // v1
        let queue = self.queue().map(|q|(q.current_day, q.build_time, q.current_learning_cutoff, q.learn_ahead_secs,
            q.counts, &q.main, &q.intraday_learning, q.iter().map(|e| e.card_id()).collect::<Vec<_>>()));
        let mix = c.storage.get_deck_config(DeckConfigId(1))?.unwrap().inner.new_mix;
        assert_eq!(mix, if PATCHED { self.case.mix } else { self.effective_mix });
        let mut detail = format!(
            "result={result} q={queue:?} deck={} rollover={:?} last={} day={day:?} undo={:?} redo={:?}",
            c.get_current_deck_id().0, c.get_v2_rollover(), c.get_last_unburied_day(),
            c.state.undo.undo_steps.iter().map(|op| &op.kind).collect::<Vec<_>>(),
            c.state.undo.redo_steps.iter().map(|op| &op.kind).collect::<Vec<_>>());
        let mut counts = vec![];
        for id in [DeckId(1), self.child] {
            let d = c.storage.get_deck(id)?.unwrap();
            let s = d.common;
            counts.push((s.last_day_studied, s.new_studied, s.review_studied, s.learning_studied, s.milliseconds_studied));
        }
        write!(detail, " cards={:?} logs={:?}", c.storage.get_all_cards(),
            c.storage.get_all_revlog_entries_in_card_order()?).unwrap();
        let digest = blake3::hash(detail.as_bytes());
        writeln!(trace, "{seed} {step:?} {location} {counts:?} {digest}{}", if VERBOSE { &detail } else { "" }).unwrap();
        Ok(())
    }

    // P3 refreshes before replaying an expired answer. Stock can otherwise
    // panic after dropping the active undo step. No refresh for config undo.
    fn stale_replay(&mut self, step: Step) -> Result<bool> {
        let op = match step {
            Undo => self.col.can_undo(),
            Redo => self.col.can_redo(),
            _ => return Ok(false),
        };
        if op != Some(&Op::AnswerCard) { return Ok(false); }
        let Some(day) = self.queue().map(|q| q.current_day) else { return Ok(false); };
        let now = TimestampSecs::now();
        let current = match self.col.state.scheduler_info {
            Some(info) if now < info.timing.next_day_at => info.timing.days_elapsed,
            _ => self.col.timing_for_timestamp(now)?.days_elapsed,
        };
        Ok(day != current)
    }
}

fn sequence(seed: u64, case: Case) -> Result<String> {
    let mut run = Run::new(case, seed)?;
    let mut trace = String::new();
    for (index, step) in program(seed).into_iter().enumerate() {
        if (matches!(step, Answer(_)) && run.shown.is_none()) || run.stale_replay(step)? {
            run.record(seed, Fetch, &mut trace)?;
            // A switch discards the old build before stock checks its day.
            // A raw config write can leave even the fresh build stale. Let
            // stock's next fetch retire that history before popping a step.
            if run.stale_replay(step)? {
                run.record(seed, Fetch, &mut trace)?;
                assert!(!run.stale_replay(step)?, "stale replay seed {seed}");
            }
        }
        run.record(seed, step, &mut trace)?;
        if matches!((seed % 400, index), (24, 6)|(25, 5)) {
            for id in [DeckId(1), run.child] {
                let stats = run.col.storage.get_deck(id)?.unwrap().common;
                assert_eq!((stats.last_day_studied, stats.review_studied), (30, 1));
            }
        }
    }
    Ok(trace)
}

#[test]
fn sequences() {
    let first: u64 = std::env::var("FIRST_SEED").unwrap().parse().unwrap();
    let count: u64 = std::env::var("SEEDS").unwrap().parse().unwrap();
    assert!(count > 0);
    let workers = 10.min(count);
    for mix in 0..3 {
        for fsrs in [false, true] {
            for mixed in [true, false] {
                let case = Case { mix, fsrs, mixed };
                let name = format!("mix{mix}-fsrs{}-{}", fsrs as u8, if mixed { "mixed" } else { "off" });
                let path = format!("../../{ENGINE}-{name}.trace");
                let mut output = std::io::BufWriter::new(std::fs::File::create(path).unwrap());
                let handles: Vec<_> = (0..workers).map(|worker| std::thread::spawn(move || {
                    let mut trace = String::new();
                    for seed in (first + worker..first + count).step_by(workers as usize) {
                        trace.push_str(&sequence(seed, case).unwrap_or_else(|e| panic!("{case:?} seed {seed}: {e:?}")));
                    }
                    trace
                })).collect();
                for h in handles { output.write_all(h.join().unwrap().as_bytes()).unwrap(); }
                output.flush().unwrap();
                println!("{ENGINE} {name} {count} seeds");
            }
        }
    }
}

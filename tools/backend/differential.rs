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
    Open, Fetch, Off, Release, Answer(Rating), Bury(usize),
    Undo, Redo, Raw(u32), Pref(u32), Hours(u64), Tree, Timing, Switch,
}
use Step::*;
use Rating::{Again, Easy, Good, Hard};

fn program(seed: u64) -> Vec<Step> {
    let mut steps = vec![Open];
    match seed % 10 {
        0 | 1 => {
            steps.extend([Bury(0), Fetch, Raw(4)]);
            if seed % 10 == 1 { steps.push(Release); }
            steps.extend([Timing, Fetch, Timing, Fetch]);
        }
        2..=4 => {
            if seed % 10 == 4 { steps.extend([Pref(4), Timing, Pref(23), Timing]); }
            steps.extend([Answer(Easy), Release]);
            if seed % 10 == 3 { steps.push(Open); }
            steps.extend([Undo, Redo, Hours(24), Off]);
        }
        5 => steps.extend([Answer(Easy), Off, Undo, Hours(24), Timing, Off, Redo]),
        6 => steps.extend([Pref(4), Timing, Fetch, Undo, Timing, Open, Answer(Easy)]),
        7 => steps.extend([Raw(4), Fetch, Undo, Fetch, Redo, Fetch, Fetch]),
        8 => steps.extend([Pref(4), Bury(0), Tree, Fetch, Undo]),
        _ => steps.extend([Answer(Again), Answer(Hard), Answer(Good), Answer(Again)]),
    }
    let mut rng = StdRng::seed_from_u64(seed);
    for _ in 0..32 {
        steps.push(match rng.random_range(0..24) {
            0 | 1 => Fetch,
            2 | 3 => Open,
            4 => Off,
            5 | 6 => Release,
            7..=11 => Answer([Again, Hard, Good, Easy][rng.random_range(0..4)]),
            12 | 13 => Bury(rng.random_range(0..8)),
            14 | 15 => Undo,
            16 => Redo,
            17 => Raw([4, 23][rng.random_range(0..2)]),
            18 => Pref([4, 23][rng.random_range(0..2)]),
            19 | 20 => Hours([1, 6, 12, 24, 48][rng.random_range(0..5)]),
            21 => Tree,
            22 => Timing,
            _ => Switch,
        });
    }
    steps.extend([Hours(24), Off, Fetch]);
    steps
}

struct Run {
    col: Collection,
    other: DeckId,
    cards: Vec<CardId>,
    on: bool,
    serial: u64,
    session: u64,
    shown: Option<QueuedCards>,
}

impl Run {
    fn new(on: bool) -> Result<Self> {
        NOW.set((20_000 * 86400 + 43200) * 1000);
        let mut col = Collection::new();
        col.update_default_deck_config(|c| { c.new_mix = 1; c.bury_new = true; });
        let other = DeckAdder::new("Other").add(&mut col).id;
        let mut cards = vec![];
        for deck in [DeckId(1), other] {
            for siblings in [2, 1] {
                let mut added = CardAdder::new().deck(deck).siblings(siblings)
                    .due_dates(["0"]).add(&mut col);
                added.sort_by_key(|c| c.id);
                // Cloze generation uses a hash set. Fix template ordinals too,
                // or the default template sort can change which card is graded.
                for (ord, mut c) in added.into_iter().enumerate() {
                    c.template_idx = ord as u16;
                    if c.ctype == crate::card::CardType::Review {
                        c.due = if siblings == 2 { 27 } else { 28 };
                    }
                    col.storage.update_card(&c)?;
                    cards.push(c.id);
                }
            }
            cards.push(CardAdder::new().deck(deck).add(&mut col)[0].id);
        }
        col.server = true;
        col.set_configured_utc_offset(0)?;
        col.set_creation_utc_offset(Some(0))?;
        col.set_creation_stamp(TimestampSecs::now().adding_secs(-30 * 86400))?;
        col.set_v2_rollover(23)?;
        col.discard_undo_and_study_queues();
        assert_eq!(SchedulerService::sched_timing_today(&mut col)?.days_elapsed, 29);
        Ok(Self { col, other, cards, on, serial: 0, session: 0, shown: None })
    }

    fn queue(&self) -> Option<&super::CardQueues> {
        self.col.state.card_queues.as_ref()
            .or(self.col.state.retired_queue.as_deref()) // v1
    }

    fn fetch(&mut self, release: bool) -> Result<QueuedCards> {
        SchedulerService::get_queued_cards(&mut self.col, GetQueuedCardsRequest {
            fetch_limit: if release { 0 } else { 10 },
            intraday_learning_only: false,
            myamgi_mode_v1: if release { 2 } else { u32::from(self.session != 0) }, // v1
            myamgi_session_v1: self.session, // v1
        })
    }

    fn apply(&mut self, step: Step) -> Result<String> {
        let shown = self.shown.take();
        match step {
            Open | Fetch | Off => {
                if matches!(step, Open) && self.on {
                    self.serial += 1;
                    self.session = self.serial;
                } else if matches!(step, Off) {
                    self.session = 0;
                }
                let q = self.fetch(false)?;
                let ids: Vec<_> = q.cards.iter().map(|c| c.card.as_ref().unwrap().id).collect();
                let output = format!("{ids:?}/{},{},{}", q.new_count, q.learning_count, q.review_count);
                self.shown = Some(q);
                return Ok(output);
            }
            Release => {
                if self.session != 0 {
                    assert_eq!(self.fetch(true)?, QueuedCards::default());
                    self.session = 0;
                }
            }
            Answer(rating) => {
                let Some(item) = shown.and_then(|q| q.cards.into_iter().next()) else {
                    return Ok("empty".into());
                };
                let states = item.states.unwrap();
                let id = item.card.unwrap().id;
                let _ = SchedulerService::answer_card(&mut self.col, CardAnswer {
                    card_id: id,
                    current_state: states.current,
                    new_state: match rating {
                        Again => states.again, Hard => states.hard,
                        Good => states.good, Easy => states.easy,
                    },
                    rating: rating as i32,
                    answered_at_millis: TimestampMillis::now().0,
                    milliseconds_taken: 700,
                    myamgi_session_v1: self.session, // v1
                })?;
                return Ok(id.to_string());
            }
            Bury(n) => {
                let out = self.col.bury_or_suspend_cards(&[self.cards[n]], Mode::BuryUser)?;
                return Ok(out.output.to_string());
            }
            Undo => { self.col.undo()?; }
            Redo => { self.col.redo()?; }
            Raw(hour) => { self.col.set_config_json("rollover", &hour, true)?; }
            Pref(hour) => {
                let mut prefs = self.col.get_preferences()?;
                prefs.scheduling.as_mut().unwrap().rollover = hour;
                self.col.set_preferences(prefs)?;
            }
            Hours(h) => NOW.set(NOW.get() + h * 3600000),
            Tree => {
                let tree = self.col.deck_tree(Some(TimestampSecs::now()))?;
                return Ok(format!("{:?}", tree.children.iter()
                    .map(|d| (d.deck_id, d.new_count, d.learn_count, d.review_count)).collect::<Vec<_>>()));
            }
            Timing => return Ok(format!("{:?}", SchedulerService::sched_timing_today(&mut self.col)?)),
            Switch => {
                let id = if self.col.get_current_deck_id() == self.other { DeckId(1) } else { self.other };
                self.col.set_current_deck(id)?;
            }
        }
        Ok("ok".into())
    }

    // Never call get_queued_cards, counts(), or timing_today to observe state.
    fn record(&mut self, step: Step, trace: &mut String) -> Result<()> {
        NOW.set(NOW.get() + 10);
        let result = self.apply(step).unwrap_or_else(|e| format!("reject:{:?}", std::mem::discriminant(&e)));
        let queue = self.queue().map(|q| (
            q.current_day, q.iter().map(|e| e.card_id().0).collect::<Vec<_>>(),
            q.counts.new, q.counts.learning, q.counts.review,
        ));
        let c = &mut self.col;
        write!(trace, "{step:?} {result} q={queue:?} deck={} rollover={:?} last={} undo={:?} redo={:?} logs={}",
            c.get_current_deck_id().0, c.get_v2_rollover(), c.get_last_unburied_day(),
            c.can_undo(), c.can_redo(), c.storage.get_all_revlog_entries(TimestampSecs(0))?.len()).unwrap();
        for id in &self.cards {
            let card = c.storage.get_card(*id)?.unwrap();
            write!(trace, " {}:{:?}/{:?}/{}/{}", id.0, card.queue, card.ctype, card.due, card.reps).unwrap();
        }
        trace.push('\n');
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

fn sequence(seed: u64, on: bool) -> Result<String> {
    let mut run = Run::new(on)?;
    let mut trace = String::new();
    for step in program(seed) {
        if (matches!(step, Answer(_)) && run.shown.is_none()) || run.stale_replay(step)? {
            write!(trace, "{seed} ").unwrap();
            run.record(Fetch, &mut trace)?;
        }
        write!(trace, "{seed} ").unwrap();
        run.record(step, &mut trace)?;
    }
    Ok(trace)
}

#[test]
fn sequences() {
    let first: u64 = std::env::var("FIRST_SEED").unwrap().parse().unwrap();
    let count: u64 = std::env::var("SEEDS").unwrap().parse().unwrap();
    assert!(count > 0);
    let modes = if std::env::var("ENGINE").unwrap() == "stock" {
        &["stock"][..]
    } else { &["on", "off"][..] };
    for &mode in modes {
        let mut output = std::io::BufWriter::new(std::fs::File::create(format!("../../{mode}.trace")).unwrap());
        let workers = 4.min(count);
        let handles: Vec<_> = (0..workers).map(|worker| std::thread::spawn(move || {
            let mut trace = String::new();
            for seed in (first+worker..first+count).step_by(workers as usize) {
                trace.push_str(&sequence(seed, mode == "on").unwrap());
            }
            trace
        })).collect();
        for h in handles { output.write_all(h.join().unwrap().as_bytes()).unwrap(); }
        output.flush().unwrap();
    }
}

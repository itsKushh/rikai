//! Per-session gain envelope for the tournament microphone.
use std::time::{Duration, Instant};

pub(crate) const FADE_IN: Duration = Duration::from_millis(340);
const FADE_OUT: Duration = Duration::from_millis(240);
const GAIN: f32 = 0.06;

pub(crate) trait Volume {
    fn level(&self) -> Option<f32>;
    fn set(&self, level: f32) -> bool;
}

pub(crate) struct Attenuated<V: Volume> {
    volume: V,
    original: f32,
    last: Option<f32>,
    from: f32,
    start: Instant,
    restoring: bool,
}

impl<V: Volume> Attenuated<V> {
    pub(crate) fn new(volume: V, now: Instant) -> Option<Self> {
        let level = volume.level()?;
        if !(level > 0. && level <= 1.) {
            return None;
        }
        Some(Self {
            volume,
            original: level,
            last: Some(level),
            from: level,
            start: now,
            restoring: false,
        })
    }

    pub(crate) fn release(&mut self, now: Instant) {
        self.from = self.last.unwrap_or(self.original);
        self.start = now;
        self.restoring = true;
    }

    fn set_if_unchanged(&mut self, next: f32) {
        let Some(last) = self.last else { return };
        if next == last {
            return;
        }
        let Some(current) = self.volume.level() else {
            return;
        };
        // A mixer adjustment belongs to the user, including during either fade.
        if (current - last).abs() > 0.00001 {
            self.last = None;
        } else if self.volume.set(next) {
            self.last = Some(next);
        }
    }

    /// True while the envelope still needs short timer intervals.
    pub(crate) fn tick(&mut self, now: Instant) -> bool {
        let Some(last) = self.last else { return false };
        let (target, duration) = if self.restoring {
            (self.original, FADE_IN)
        } else {
            (self.original * GAIN, FADE_OUT)
        };
        if last == target {
            return false;
        }
        let elapsed = now.saturating_duration_since(self.start);
        if elapsed >= duration {
            self.set_if_unchanged(target);
            return false;
        }
        let t = elapsed.as_secs_f32() / duration.as_secs_f32();
        let eased = t * t * (3. - 2. * t);
        self.set_if_unchanged(self.from + (target - self.from) * eased);
        true
    }
}

impl<V: Volume> Drop for Attenuated<V> {
    fn drop(&mut self) {
        // Also restore on early return, device removal or a failed final write.
        self.set_if_unchanged(self.original);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::Cell, rc::Rc};

    #[derive(Clone)]
    struct Mixer(Rc<Cell<f32>>);
    impl Volume for Mixer {
        fn level(&self) -> Option<f32> {
            Some(self.0.get())
        }
        fn set(&self, level: f32) -> bool {
            self.0.set(level);
            true
        }
    }

    #[test]
    fn separate_levels_and_late_arrivals_fade_without_jumps() {
        let now = Instant::now();
        let music = Mixer(Rc::new(Cell::new(0.8)));
        let game = Mixer(Rc::new(Cell::new(0.3)));
        let mut a = Attenuated::new(music.clone(), now).unwrap();
        let mut b = Attenuated::new(game.clone(), now + FADE_OUT / 2).unwrap();
        let mut previous = 0.8;
        for i in 1..=12 {
            let time = now + FADE_OUT * i / 12;
            a.tick(time);
            b.tick(time);
            assert!(music.0.get() < previous && previous - music.0.get() < 0.1);
            previous = music.0.get();
        }
        assert_eq!(music.0.get(), 0.8 * GAIN);
        assert!(game.0.get() > 0.3 * GAIN && game.0.get() < 0.3);
        let stop = now + FADE_OUT * 2;
        b.tick(stop);
        assert_eq!(game.0.get(), 0.3 * GAIN);
        for session in [&mut a, &mut b] {
            session.release(stop);
            session.tick(stop + FADE_IN / 2);
        }
        assert!(music.0.get() > previous && music.0.get() < 0.8);
        a.tick(stop + FADE_IN);
        b.tick(stop + FADE_IN);
        assert_eq!((music.0.get(), game.0.get()), (0.8, 0.3));
    }

    #[test]
    fn zero_manual_volume_and_early_close_are_respected() {
        let now = Instant::now();
        let mixer = Mixer(Rc::new(Cell::new(0.)));
        assert!(Attenuated::new(mixer.clone(), now).is_none());
        for delay in [FADE_OUT / 3, FADE_OUT] {
            mixer.0.set(0.6);
            let mut session = Attenuated::new(mixer.clone(), now).unwrap();
            session.tick(now + delay);
            mixer.0.set(0.42);
            session.tick(now + FADE_OUT);
            session.release(now + FADE_OUT);
            session.tick(now + FADE_OUT + FADE_IN);
            drop(session);
            assert_eq!(mixer.0.get(), 0.42);
        }
        let mut interrupted = Attenuated::new(mixer.clone(), now).unwrap();
        interrupted.tick(now + FADE_OUT / 2);
        let current = mixer.0.get();
        interrupted.release(now + FADE_OUT / 2);
        interrupted.tick(now + FADE_OUT / 2);
        assert_eq!(current, mixer.0.get());
        drop(interrupted);
        assert_eq!(mixer.0.get(), 0.42);
    }
}

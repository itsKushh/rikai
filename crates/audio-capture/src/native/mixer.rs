use super::Apartment;
use crate::ducking::{Attenuated, FADE_IN, Volume};
use anyhow::Result;
use std::{
    collections::HashMap,
    sync::mpsc::{Receiver, RecvTimeoutError, TryRecvError},
    time::{Duration, Instant},
};
use wasapi::{Device, DeviceEnumerator, Direction};
use windows::{
    Win32::{
        Media::Audio::{
            AudioSessionStateActive, AudioSessionStateExpired, IAudioSessionControl2,
            IAudioSessionEnumerator, IAudioSessionManager2, ISimpleAudioVolume,
        },
        System::Com::{CLSCTX_ALL, CoTaskMemFree},
    },
    core::Interface,
};

const FRAME: Duration = Duration::from_millis(12);
const DISCOVERY: Duration = Duration::from_millis(350);

impl Volume for ISimpleAudioVolume {
    fn level(&self) -> Option<f32> {
        unsafe { self.GetMasterVolume().ok() }
    }

    fn set(&self, level: f32) -> bool {
        unsafe { self.SetMasterVolume(level, std::ptr::null()).is_ok() }
    }
}

struct Playback {
    control: IAudioSessionControl2,
    fade: Attenuated<ISimpleAudioVolume>,
}

fn sessions_on(device: &Device) -> Result<IAudioSessionEnumerator> {
    // All interfaces stay on the same COM apartment as the render endpoint.
    let manager: IAudioSessionManager2 =
        unsafe { device.as_immdevice().Activate(CLSCTX_ALL, None)? };
    Ok(unsafe { manager.GetSessionEnumerator()? })
}

fn instance_id(control: &IAudioSessionControl2) -> Result<String> {
    let id = unsafe { control.GetSessionInstanceIdentifier()? };
    let key = unsafe { id.to_string() };
    unsafe { CoTaskMemFree(Some(id.0.cast())) };
    Ok(key?)
}

fn discover(device: &Device, owner: u32, active: &mut HashMap<String, Playback>) -> Result<()> {
    let sessions = sessions_on(device)?;
    for index in 0..unsafe { sessions.GetCount()? } {
        let Ok(control) = (unsafe { sessions.GetSession(index) })
            .and_then(|session| session.cast::<IAudioSessionControl2>())
        else {
            continue;
        };
        let Ok(pid) = (unsafe { control.GetProcessId() }) else {
            continue;
        };
        if pid == 0
            || pid == owner
            || pid == std::process::id()
            || unsafe { control.GetState() }.ok() != Some(AudioSessionStateActive)
        {
            continue;
        }
        let Ok(key) = instance_id(&control) else {
            continue;
        };
        if active.contains_key(&key) {
            continue;
        }
        let Ok(volume) = control.cast::<ISimpleAudioVolume>() else {
            continue;
        };
        if !matches!(unsafe { volume.GetMute() }, Ok(muted) if !muted.as_bool()) {
            continue;
        }
        if let Some(fade) = Attenuated::new(volume, Instant::now()) {
            active.insert(key, Playback { control, fade });
        }
    }
    Ok(())
}

/// The desktop owns the writing end of the pipe. Closing it releases the mix
/// even if the desktop has already exited and cannot run a cleanup handler.
pub fn attenuate_playback(owner: u32, closed: Receiver<()>) -> Result<()> {
    let _apartment = Apartment::enter()?;
    let devices = DeviceEnumerator::new()?;
    let mut active: HashMap<String, Playback> = HashMap::new();
    let mut scan = Instant::now();
    while matches!(closed.try_recv(), Err(TryRecvError::Empty)) {
        if Instant::now() >= scan {
            active.retain(|_, session| {
                unsafe { session.control.GetState() }.ok() != Some(AudioSessionStateExpired)
            });
            if let Ok(outputs) = devices.get_device_collection(Direction::Render) {
                for device in (&outputs).into_iter().flatten() {
                    // One disappearing endpoint must not interrupt the others.
                    let _ = discover(&device, owner, &mut active);
                }
            }
            scan = Instant::now() + DISCOVERY;
        }
        let now = Instant::now();
        let mut animating = false;
        for session in active.values_mut() {
            animating |= session.fade.tick(now);
        }
        let interval = if animating {
            FRAME
        } else {
            scan.saturating_duration_since(now)
        };
        if !matches!(
            closed.recv_timeout(interval),
            Err(RecvTimeoutError::Timeout)
        ) {
            break;
        }
    }

    let start = Instant::now();
    for session in active.values_mut() {
        session.fade.release(start);
    }
    loop {
        let now = Instant::now();
        let mut animating = false;
        for session in active.values_mut() {
            animating |= session.fade.tick(now);
        }
        if !animating || now.duration_since(start) >= FADE_IN {
            break;
        }
        std::thread::sleep(FRAME);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use wasapi::StreamMode;
    use windows::core::GUID;

    #[test]
    fn isolated_render_session_accepts_and_restores_volume() -> Result<()> {
        let _apartment = Apartment::enter()?;
        let devices = DeviceEnumerator::new()?;
        let Ok(device) = devices.get_default_device(Direction::Render) else {
            // Hosted Windows runners do not always have a playback endpoint.
            eprintln!("No Windows render endpoint for the isolated session test.");
            return Ok(());
        };
        let mut client = device.get_iaudioclient()?;
        let mode = StreamMode::PollingShared {
            autoconvert: false,
            buffer_duration_hns: 0,
        };
        let format = client.get_mixformat()?;
        client.initialize_client(&format, Direction::Render, mode, Some(GUID::new()?))?;
        let session_id = client
            .get_audiosessioncontrol()?
            .get_session_instance_identifier()?;
        let sessions = sessions_on(&device)?;
        for index in 0..unsafe { sessions.GetCount()? } {
            let session: IAudioSessionControl2 = unsafe { sessions.GetSession(index)? }.cast()?;
            if unsafe { session.GetProcessId()? } != std::process::id() {
                continue;
            }
            if instance_id(&session)? != session_id {
                continue;
            }
            let volume: ISimpleAudioVolume = session.cast()?;
            let start = Instant::now();
            let original = volume.level().unwrap();
            let mut session = Attenuated::new(volume.clone(), start).unwrap();
            session.tick(start + Duration::from_secs(1));
            assert!(volume.level().unwrap() < original * 0.1);
            drop(session);
            assert!((volume.level().unwrap() - original).abs() < 0.00001);
            return Ok(());
        }
        anyhow::bail!("The test audio session was not found")
    }
}

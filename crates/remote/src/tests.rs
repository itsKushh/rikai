use super::{host::*, protocol::*, transport::*};
use anyhow::Result;
use serde_json::json;
use std::{
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
fn test_service() -> (tempfile::TempDir, Service) {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::generate().unwrap();
    let fingerprint = hash(&vault.cert);
    let state = Arc::new(Mutex::new(State {
        vault,
        path: dir.path().join("fixture"),
        status: Status {
            running: true,
            ..Default::default()
        },
        settings: Settings::default(),
        epoch: 0,
        blocked: vec![],
        socket: None,
    }));
    let service = Service {
        state,
        addr: "192.168.1.1".parse().unwrap(),
        fingerprint,
        thread: None,
    };
    service.renew();
    (dir, service)
}
fn hello(secret: String) -> Hello {
    Hello {
        secret,
        name: "Test".into(),
        version: 1,
        codec: "jpeg".into(),
        platform: "Android".into(),
    }
}
fn pair(s: &Service) -> thread::JoinHandle<Result<(Device, Option<String>, u64)>> {
    let code = s.status().invite.unwrap().code;
    let state = s.state.clone();
    thread::spawn(move || authenticate(&state, hello(code)))
}
fn pending(s: &Service) -> String {
    for _ in 0..200 {
        if let Some(r) = s.status().pending {
            return r.id;
        }
        thread::sleep(Duration::from_millis(5))
    }
    panic!("no prompt")
}
#[test]
fn invitation_expiry_denial_and_one_use() {
    let (_dir, s) = test_service();
    let old = s.status().invite.unwrap();
    assert!(old.qr().unwrap().starts_with(b"\x89PNG"));
    s.state
        .lock()
        .unwrap()
        .status
        .invite
        .as_mut()
        .unwrap()
        .expires = Instant::now();
    assert!(authenticate(&s.state, hello(old.code)).is_err());
    s.renew();
    let code = s.status().invite.unwrap().code;
    let w = pair(&s);
    let id = pending(&s);
    assert!(s.status().active.is_none());
    s.decide(&id, None);
    assert!(w.join().unwrap().is_err());
    assert!(authenticate(&s.state, hello(code)).is_err());
    assert!(s.status().devices.is_empty());
}
#[test]
fn approval_exclusive_reconnect_revoke() {
    let (_dir, s) = test_service();
    let w = pair(&s);
    let id = pending(&s);
    assert!(authenticate(&s.state, hello(random())).is_err());
    let allowed = Rights {
        media: false,
        keyboard: false,
        ..Default::default()
    };
    s.decide(&id, Some(allowed));
    let (d, t, epoch) = w.join().unwrap().unwrap();
    assert_eq!(d.rights, allowed);
    let token = t.unwrap();
    assert!(authenticate(&s.state, hello(token.clone())).is_err());
    s.state.lock().unwrap().disconnect();
    s.update(
        &d.id,
        Some("Téléphone"),
        Some(Rights {
            keyboard: false,
            ..Default::default()
        }),
    )
    .unwrap();
    let (again, token2, next) = authenticate(&s.state, hello(token.clone())).unwrap();
    assert!(next > epoch && token2.is_none() && !again.rights.keyboard && again.id == d.id);
    s.interrupt();
    assert!(authenticate(&s.state, hello(token.clone())).is_err());
    s.update(&d.id, None, None).unwrap();
    s.state.lock().unwrap().blocked.clear();
    assert!(authenticate(&s.state, hello(token)).is_err());
}
#[test]
fn stale_prompt_and_stop() {
    let (_dir, s) = test_service();
    let worker = pair(&s);
    let id = pending(&s);
    s.renew();
    s.decide(&id, Some(Rights::default()));
    assert!(worker.join().unwrap().is_err());
    let worker = pair(&s);
    pending(&s);
    s.state.lock().unwrap().stop();
    assert!(worker.join().unwrap().is_err());
}
#[test]
fn limits_and_compatibility() {
    let mut lines = Lines::default();
    let mut src = &b"one\ntwo\n"[..];
    assert_eq!(lines.read(&mut src).unwrap().unwrap(), b"one\n");
    assert_eq!(lines.read(&mut src).unwrap().unwrap(), b"two\n");
    assert!(lines.read(&mut src).is_err());
    let large = vec![42u8; MAX_LINE + 1];
    let mut bytes = &large[..];
    assert!(lines.read(&mut bytes).unwrap().is_none());
    assert!(lines.read(&mut bytes).unwrap().is_none());
    assert!(lines.read(&mut bytes).is_err());
    let mut bad = hello(random());
    bad.version = 2;
    assert!(bad.validate().is_err());
    bad.version = 1;
    bad.codec = "other".into();
    assert!(bad.validate().is_err());
    for raw in [
        r#"{"op":"move","dx":45000,"dy":0}"#,
        r#"{"op":"text","text":"a","other":1}"#,
        r#"{"op":"exec"}"#,
    ] {
        assert!(serde_json::from_str::<Command>(raw).is_err())
    }
}
#[derive(Default, Clone)]
struct Recorder(Arc<Mutex<Vec<(Switch, bool)>>>);
impl Input for Recorder {
    fn switch(&mut self, k: Switch, d: bool) -> Result<()> {
        self.0.lock().unwrap().push((k, d));
        Ok(())
    }
    fn motion(&mut self, _: i32, _: i32, _: bool) -> Result<()> {
        panic!()
    }
    fn volume(&mut self, _: u8) -> Result<()> {
        panic!()
    }
    fn wheel(&mut self, _: i16, _: i16) -> Result<()> {
        panic!()
    }
    fn text(&mut self, _: &str) -> Result<()> {
        panic!()
    }
}
#[test]
fn permissions_replay_release_on_failure() {
    let events = Recorder::default();
    let mut c = Controller::new(events.clone(), "a".into());
    let r = Rights::default();
    let denied = Rights {
        view: false,
        keyboard: false,
        mouse: false,
        media: false,
    };
    let packet = |seq, command| Packet {
        seq,
        sid: "a".into(),
        command,
    };
    for command in [
        Command::Media { key: 179 },
        Command::Key {
            key: 17,
            down: true,
        },
        Command::Button {
            button: 1,
            down: true,
        },
        Command::Text {
            text: "test".into(),
        },
        Command::Volume { level: 43 },
        Command::Move { dx: 1, dy: 2 },
    ] {
        assert!(c.accept(packet(c.seq + 1, command), denied, &[]).is_err())
    }
    assert!(events.0.lock().unwrap().is_empty());
    for command in [
        Command::Key {
            key: 17,
            down: true,
        },
        Command::Key {
            key: 67,
            down: true,
        },
        Command::Button {
            button: 0,
            down: true,
        },
    ] {
        c.accept(packet(c.seq + 1, command), r, &[]).unwrap();
    }
    assert!(
        c.accept(packet(c.seq, Command::Release {}), r, &[])
            .is_err()
    );
    drop(c);
    let log = events.0.lock().unwrap();
    assert_eq!(log.len(), 6);
    for (k, _) in &log[..3] {
        assert!(log[3..].contains(&(*k, false)))
    }
}
#[test]
fn physical_coordinates_independent_of_dpi() {
    for dpi in [96, 120, 144, 192] {
        for (width, height) in [
            (1920, 1080),
            (2560, 1440),
            (3840, 2160),
            (5120, 1440),
            (1080, 1920),
        ] {
            let m = Monitor {
                id: String::new(),
                name: String::new(),
                x: -1920,
                y: -250,
                width,
                height,
                dpi,
                hz: 60,
                rotation: 90,
                primary: false,
            };
            for (u, v) in [(0., 0.), (1., 0.), (0., 1.), (1., 1.), (0.5, 0.5)] {
                let (x, y) = m.point(u, v).unwrap();
                assert_eq!(
                    x,
                    -1920 + (width as f64 * u) as i32 - if u == 1. { 1 } else { 0 }
                );
                assert_eq!(
                    y,
                    -250 + (height as f64 * v) as i32 - if v == 1. { 1 } else { 0 }
                );
            }
            assert!(
                m.point(-0.1, 0.).is_err()
                    && m.point(1., 1.01).is_err()
                    && m.point(f64::NAN, 0.).is_err()
            );
        }
    }
}
#[test]
fn real_tls_handshake_heartbeat_and_eof() {
    exercise_link(Duration::ZERO);
}

#[test]
#[ignore = "extended loopback session with a slow receiver"]
fn sustained_remote_session() {
    exercise_link(Duration::from_secs(195));
}

fn exercise_link(duration: Duration) {
    let (_dir, s) = test_service();
    {
        let mut state = s.state.lock().unwrap();
        state.status.monitors = vec![display("large")];
        state.status.allowed = vec!["large".into()];
    }
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let state = s.state.clone();
    let mut roots = rustls::RootCertStore::empty();
    roots
        .add(state.lock().unwrap().vault.cert.clone().into())
        .unwrap();
    let config = tls(&state.lock().unwrap().vault).unwrap();
    let server = thread::spawn(move || {
        let (sock, _) = listener.accept().unwrap();
        socket2::SockRef::from(&sock)
            .set_send_buffer_size(65536)
            .unwrap();
        run(sock, config, &state)
    });
    let cfg = rustls::ClientConfig::builder()
        .with_root_certificates(roots)
        .with_no_client_auth();
    let client =
        rustls::ClientConnection::new(Arc::new(cfg), "rikai.local".try_into().unwrap()).unwrap();
    let sock = TcpStream::connect(addr).unwrap();
    sock.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
    let mut client = BufReader::new(rustls::StreamOwned::new(client, sock));
    let code = s.status().invite.unwrap().code;
    writeln!(
        client.get_mut(),
        "{}",
        json!({"version":1,"secret":code,"codec":"jpeg","platform":"iOS","name":"iPhone"})
    )
    .unwrap();
    s.decide(&pending(&s), Some(Rights::default()));
    let mut line = String::new();
    client.read_line(&mut line).unwrap();
    let welcome: serde_json::Value = serde_json::from_str(&line).unwrap();
    assert_eq!(welcome["event"], "connected");
    assert_eq!(welcome["token"].as_str().unwrap().len(), 64);
    writeln!(
        client.get_mut(),
        "{}",
        json!({"sid":welcome["sid"],"seq":1,"command":{"op":"ping"}})
    )
    .unwrap();
    line.clear();
    client.read_line(&mut line).unwrap();
    assert!(line.contains("pong"));
    let start = Instant::now();
    let mut seq = 1;
    let mut frames = 0;
    loop {
        for command in [
            json!({"op":"watch","ids":["large"],"width":1920}),
            json!({"op":"ping"}),
        ] {
            seq += 1;
            writeln!(
                client.get_mut(),
                "{}",
                json!({"sid":welcome["sid"],"seq":seq,"command":command})
            )
            .unwrap();
        }
        // A phone can stop reading briefly while the PC is sending a large frame.
        thread::sleep(Duration::from_millis(2600));
        let mut frame = false;
        let mut pong = false;
        while !frame || !pong {
            line.clear();
            client.read_line(&mut line).unwrap();
            let event: serde_json::Value = serde_json::from_str(&line).unwrap();
            match event["event"].as_str().unwrap() {
                "frame" => {
                    assert_eq!(event["data"].as_str().unwrap().len(), 3_600_000);
                    frames += 1;
                    frame = true;
                }
                "pong" => pong = true,
                "ping" => {
                    seq += 1;
                    writeln!(client.get_mut(), "{}", json!({"sid":welcome["sid"],"seq":seq,"command":{"op":"pong","nonce":event["nonce"]}})).unwrap();
                }
                _ => panic!("unexpected event"),
            }
        }
        if start.elapsed() >= duration {
            break;
        }
    }
    eprintln!(
        "{frames} complete frames over {:?} in one session",
        start.elapsed()
    );
    drop(client);
    assert!(server.join().unwrap().is_err());
}

fn display(id: &str) -> Monitor {
    Monitor {
        id: id.to_owned(),
        name: id.to_owned(),
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        dpi: 96,
        hz: 60,
        rotation: 0,
        primary: true,
    }
}

#[test]
fn rejects_stale_sessions_hidden_displays_and_overlong_text() {
    let mut controller = Controller::new(Recorder::default(), "current".into());
    let restricted = Rights {
        view: false,
        ..Default::default()
    };
    for (sid, rights, command) in [
        ("old", Rights::default(), Command::Release {}),
        (
            "current",
            restricted,
            Command::Point {
                id: "shown".into(),
                u: 0.,
                v: 0.,
            },
        ),
        (
            "current",
            Rights::default(),
            Command::Point {
                id: "hidden".into(),
                u: 0.,
                v: 0.,
            },
        ),
        (
            "current",
            Rights::default(),
            Command::Text {
                text: "x".repeat(2049),
            },
        ),
        (
            "current",
            Rights::default(),
            Command::Key {
                key: 179,
                down: true,
            },
        ),
    ] {
        let packet = Packet {
            sid: sid.into(),
            seq: controller.seq + 1,
            command,
        };
        assert!(
            controller
                .accept(packet, rights, &[display("shown")])
                .is_err()
        )
    }
}

#[test]
fn stream_is_demand_driven_and_waits_for_decoder() {
    let mut video = crate::video::Video::new();
    let settings = Settings::default();
    assert!(video.poll(settings).is_none());
    video.watch(vec![display("a"), display("b")], 360);
    let next = |video: &mut crate::video::Video| {
        for _ in 0..200 {
            if let Some((id, result)) = video.poll(settings) {
                assert!(result.is_ok());
                return id;
            }
            thread::sleep(Duration::from_millis(2))
        }
        panic!("capture deadline")
    };
    assert_eq!(next(&mut video), "a");
    thread::sleep(Duration::from_millis(60));
    assert!(video.poll(settings).is_none());
    video.ready();
    assert_eq!(next(&mut video), "b");
    video.watch(vec![], 320);
    assert!(video.poll(settings).is_none());
}

#[test]
fn approval_timeout_and_permanent_revocation_close_the_socket() {
    let (_dir, s) = test_service();
    let attempt = pair(&s);
    let id = pending(&s);
    s.state
        .lock()
        .unwrap()
        .status
        .pending
        .as_mut()
        .unwrap()
        .expires = Instant::now();
    s.decide(&id, Some(Rights::default()));
    assert!(attempt.join().unwrap().is_err());
    s.renew();
    let attempt = pair(&s);
    s.decide(&pending(&s), Some(Rights::default()));
    let (d, t, _) = attempt.join().unwrap().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
    client
        .set_read_timeout(Some(Duration::from_secs(1)))
        .unwrap();
    s.state.lock().unwrap().socket = Some(listener.accept().unwrap().0);
    s.update(&d.id, None, None).unwrap();
    let mut buf = [0; 1];
    match std::io::Read::read(&mut client, &mut buf) {
        Ok(n) => assert_eq!(n, 0),
        Err(e) => assert!(matches!(
            e.kind(),
            std::io::ErrorKind::ConnectionReset | std::io::ErrorKind::ConnectionAborted
        )),
    }
    assert!(s.status().active.is_none() && s.status().devices.is_empty());
    assert!(authenticate(&s.state, hello(t.unwrap())).is_err());
}

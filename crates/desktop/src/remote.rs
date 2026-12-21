use super::*;
use rikai_remote::{Rights, Service, Settings, Status};
use std::net::Ipv4Addr;

#[derive(Default)]
pub(in crate::ui) struct Panel {
    pub(in crate::ui) service: Option<Service>,
    pub(in crate::ui) status: Status,
    pub(in crate::ui) networks: Vec<Ipv4Addr>,
    selected: Option<Ipv4Addr>,
    grant: Rights,
    qr: Option<Arc<Image>>,
    previews: HashMap<String, Arc<Image>>,
}
impl Desk {
    pub(in crate::ui) fn remote_settings(&self) -> Settings {
        let n = |key: &str, default| self.settings[key].as_u64().unwrap_or(default);
        Settings {
            profile: n("remote_profile", 0) as _,
            fps: n("remote_fps", 24) as _,
            width: n("remote_width", 1280) as _,
            mbps: n("remote_mbps", 10) as _,
            hotkey: n("remote_hotkey", 122) as _,
        }
    }
    pub(in crate::ui) fn tick_remote(&mut self, cx: &mut Context<Self>) {
        let Some(service) = &self.remote.service else {
            return;
        };
        let next = service.status();
        let old = &self.remote.status;
        if old.pending.as_ref().map(|r| &r.id) != next.pending.as_ref().map(|r| &r.id) {
            self.remote.grant = Rights::default();
        }
        let changed = old.active != next.active
            || old.running != next.running
            || old.pending.is_some() != next.pending.is_some();
        if old.invite.as_ref().map(|i| &i.code) != next.invite.as_ref().map(|i| &i.code) {
            self.remote.qr = next
                .invite
                .as_ref()
                .and_then(|i| i.qr().ok())
                .map(|bytes| Arc::new(Image::from_bytes(ImageFormat::Png, bytes)));
        }
        self.remote
            .previews
            .retain(|id, _| self.page == Page::Remote && next.previews.contains_key(id));
        if self.page == Page::Remote {
            for (id, frame) in &next.previews {
                if !self.remote.previews.contains_key(id)
                    || !old.previews.get(id).is_some_and(|p| Arc::ptr_eq(p, frame))
                {
                    self.remote.previews.insert(
                        id.clone(),
                        Arc::new(Image::from_bytes(ImageFormat::Jpeg, frame.as_ref().clone())),
                    );
                }
            }
        }
        if !next.running {
            self.remote.service = None;
            self.message = next.error.unwrap_or("Service arrêté").into();
        }
        self.remote.status = next;
        if changed || self.page == Page::Remote {
            cx.notify()
        }
    }

    pub(super) fn remote_page(&self, cx: &Context<Self>) -> Div {
        let p = *cx.global::<Palette>();
        let panel = |title| p.panel().p_3().gap_3().flex_shrink_0().child(label(title));
        let state = &self.remote.status;
        let settings = self.remote_settings();
        let running = self.remote.service.is_some();
        let active = state.active.is_some();
        let computer = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Windows".into());
        let status = if active {
            "Session active"
        } else if running {
            "En attente du téléphone"
        } else {
            "Service arrêté"
        };
        let mut connect = panel("Connexion").child(
            row()
                .child(raw_label(computer))
                .child(
                    div()
                        .text_color(rgb(if active { p.level } else { p.muted }))
                        .child(tr(status)),
                )
                .when_some(state.latency, |d, ms| d.child(format!("{ms} ms")))
                .child(action(
                    if running { "Désactiver" } else { "Activer" },
                    !running,
                    cx,
                    |s, cx| {
                        if s.remote.service.is_some() {
                            s.remote.service = None;
                            s.remote.status = Status::default();
                            s.remote.qr = None;
                            s.remote.previews.clear();
                        } else {
                            s.remote.networks = rikai_remote::addresses();
                            let ip = s
                                .remote
                                .selected
                                .filter(|a| s.remote.networks.contains(a))
                                .or_else(|| s.remote.networks.first().copied())
                                .context("Réseau local indisponible")?;
                            let displays: Option<Vec<String>> =
                                serde_json::from_value(s.settings["remote_displays"].clone())
                                    .unwrap_or_default();
                            let service = Service::start(
                                &s.root,
                                ip,
                                s.remote_settings(),
                                displays.as_deref(),
                            )?;
                            s.remote.service = Some(service);
                            s.tick_remote(cx);
                        }
                        Ok(())
                    },
                )),
        );
        if !running {
            let mut controls = row().child(label("Arrêt d’urgence"));
            for key in 119..=122 {
                controls = controls.child(button(
                    format!("Ctrl + Alt + F{}", key - 111),
                    if key == settings.hotkey {
                        Button::Selected
                    } else {
                        Button::Secondary
                    },
                    None,
                    false,
                    cx,
                    move |s, _| {
                        s.settings["remote_hotkey"] = json!(key);
                        s.save_settings()
                    },
                ))
            }
            connect = connect.child(controls);
            if self.remote.networks.len() > 1 {
                let mut addresses = row().child(label("Réseau local"));
                for &addr in &self.remote.networks {
                    addresses = addresses.child(button(
                        addr.to_string(),
                        if Some(addr)
                            == self
                                .remote
                                .selected
                                .or(self.remote.networks.first().copied())
                        {
                            Button::Selected
                        } else {
                            Button::Secondary
                        },
                        None,
                        false,
                        cx,
                        move |s, _| {
                            s.remote.selected = Some(addr);
                            Ok(())
                        },
                    ))
                }
                connect = connect.child(addresses)
            }
        }
        if let Some(service) = &self.remote.service {
            connect = connect.child(
                row()
                    .child(service.addr.to_string())
                    .child(label("Arrêt d’urgence"))
                    .child(format!(
                        "Ctrl + Alt + F{}",
                        settings.hotkey.saturating_sub(111)
                    )),
            );
            if let Some(e) = state.error {
                connect = connect.child(workspace::notice(e, p))
            }
            if let Some(req) = &state.pending {
                let id = req.id.clone();
                let refuse = id.clone();
                let grant = self.remote.grant;
                let summary = rights_labels(grant)
                    .into_iter()
                    .filter(|(_, on)| *on)
                    .map(|(name, _)| tr(name))
                    .collect::<Vec<_>>()
                    .join(" · ");
                let prompt = format!("{} ({}) — {}", req.name, req.platform, summary);
                let choices = permission_row(grant, None, false, cx);
                let request = row()
                    .child(raw_label(format!("{} · {}", req.name, req.platform)))
                    .child(action("Refuser", false, cx, move |s, _| {
                        if let Some(h) = &s.remote.service {
                            h.decide(&refuse, None)
                        }
                        Ok(())
                    }))
                    .child(action("Associer", true, cx, move |s, _| {
                        let id = id.clone();
                        s.ask(
                            "Autoriser cet appareil ?",
                            prompt.clone(),
                            "Autoriser",
                            move |s| {
                                if let Some(h) = &s.remote.service {
                                    h.decide(&id, Some(grant))
                                }
                                Ok(())
                            },
                        )
                    }));
                connect = connect.child(choices).child(request);
            } else if !active {
                if let Some(invite) = &state.invite {
                    connect = connect.child(
                        row()
                            .when_some(self.remote.qr.clone(), |d, q| {
                                d.child(img(q).size(px(208.)))
                            })
                            .child(
                                col()
                                    .child(label("Ajouter un ordinateur"))
                                    .child(tr("Scannez ce code avec Rikai sur votre téléphone."))
                                    .child(label("Connexion manuelle"))
                                    .child(format!(
                                        "{} · {}",
                                        &service.fingerprint[..24],
                                        invite.code
                                    ))
                                    .child(format!(
                                        "{} s",
                                        invite
                                            .expires
                                            .saturating_duration_since(Instant::now())
                                            .as_secs()
                                    )),
                            ),
                    );
                }
                connect =
                    connect.child(row().child(action("Nouvel appairage", false, cx, |s, _| {
                        if let Some(h) = &s.remote.service {
                            h.renew()
                        }
                        Ok(())
                    })));
            }
        }
        let mut body = col().child(connect);
        if running {
            let mut devices = panel("Appareils");
            if state.devices.is_empty() {
                devices = devices.child(tr("Aucun appareil associé"))
            }
            if !active && !state.devices.is_empty() {
                devices =
                    devices.child(input(cx, &self.remote_name, "remote-rename", "Nouveau nom"))
            }
            for (i, device) in state.devices.iter().enumerate() {
                let id = device.id.clone();
                let revoke = id.clone();
                let rights = device.rights;
                let connected = state.active.as_ref() == Some(&id);
                let minutes = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_secs()
                    .saturating_sub(device.last)
                    / 60;
                let mut line = row()
                    .child(raw_label(device.name.clone()))
                    .child(device.platform.clone())
                    .child(if connected {
                        tr("Session active").to_owned()
                    } else {
                        format!("{} · {minutes} min", tr("Dernière connexion"))
                    });
                if !active {
                    if self
                        .remote
                        .service
                        .as_ref()
                        .is_some_and(|h| h.is_blocked(&id))
                    {
                        let unblock = id.clone();
                        line = line.child(
                            action("Autoriser", true, cx, move |s, _| {
                                if let Some(h) = &s.remote.service {
                                    h.unblock(&unblock)
                                }
                                Ok(())
                            })
                            .id(("unblock", i)),
                        );
                    }
                    line = line.child(
                        action("Renommer", false, cx, move |s, cx| {
                            if let Some(h) = &s.remote.service {
                                h.update(&id, Some(s.remote_name.read(cx).as_str()), Some(rights))?
                            }
                            Ok(())
                        })
                        .id(("remote-name", i)),
                    );
                }
                line = line.child(
                    action("Révoquer", false, cx, move |s, _| {
                        let id = revoke.clone();
                        s.ask(
                            "Révoquer cet appareil ?",
                            "Un nouvel appairage sera nécessaire.",
                            "Révoquer",
                            move |s| {
                                if let Some(h) = &s.remote.service {
                                    h.update(&id, None, None)?
                                }
                                Ok(())
                            },
                        )
                    })
                    .id(("remote-revoke", i)),
                );
                let permissions = permission_row(rights, Some((i, device.id.clone())), active, cx);
                devices = devices.child(line).child(permissions);
            }
            let mut screens = panel("Écrans");
            if active {
                screens = screens.child(tr(
                    "Interrompez la session avant de modifier les autorisations.",
                ))
            }
            for (i, m) in state.monitors.iter().enumerate() {
                let id = m.id.clone();
                let on = state.allowed.contains(&id);
                screens = screens.child(
                    row()
                        .when_some(self.remote.previews.get(&id).cloned(), |d, image| {
                            d.child(
                                img(image)
                                    .w(px(100.))
                                    .h(px(64.))
                                    .object_fit(ObjectFit::Contain),
                            )
                        })
                        .child(
                            checkbox(m.name.clone(), on, active, p)
                                .id(("remote-screen", i))
                                .on_click(cx.listener(move |s, _, _, cx| {
                                    if !active && let Some(h) = &s.remote.service {
                                        h.allow(&id, !on);
                                        s.settings["remote_displays"] = json!(h.status().allowed);
                                        if let Err(e) = s.save_settings() {
                                            s.message = e.to_string()
                                        }
                                    }
                                    cx.notify()
                                })),
                        )
                        .child(format!(
                            "{} × {} · {} Hz · {}° · {} %",
                            m.width,
                            m.height,
                            m.hz,
                            m.rotation,
                            m.dpi * 100 / 96
                        ))
                        .when(m.primary, |d| d.child(tr("Principal"))),
                );
            }
            body = body.child(devices).child(screens)
        }
        let mut profiles = row();
        for (i, title) in [
            "Automatique",
            "Économie",
            "Équilibré",
            "Haute qualité",
            "Fluidité",
            "Personnalisé",
        ]
        .into_iter()
        .enumerate()
        {
            profiles = profiles.child(button(
                title,
                if settings.profile == i {
                    Button::Selected
                } else {
                    Button::Secondary
                },
                None,
                false,
                cx,
                move |s, _| {
                    s.settings["remote_profile"] = json!(i);
                    s.save_settings()
                },
            ))
        }
        let mut perf = panel("Performances").child(profiles).child(
            div()
                .text_color(rgb(p.muted))
                .child(tr("Encodage logiciel JPEG")),
        );
        if settings.profile == 5 {
            for b in [
                budgets::Budget::RemoteWidth,
                budgets::Budget::RemoteFps,
                budgets::Budget::RemoteRate,
            ] {
                perf = perf.child(self.budget(b, cx))
            }
        }
        body.child(perf)
    }
}

fn rights_labels(r: Rights) -> [(&'static str, bool); 4] {
    [
        ("Écrans", r.view),
        ("Souris", r.mouse),
        ("Clavier", r.keyboard),
        ("Multimédia", r.media),
    ]
}

fn permission_row(
    rights: Rights,
    device: Option<(usize, String)>,
    active: bool,
    cx: &Context<Desk>,
) -> Div {
    let p = *cx.global::<Palette>();
    let mut permissions = row();
    let index = device.as_ref().map_or(0, |(i, _)| i + 1);
    for (j, (title, on)) in rights_labels(rights).into_iter().enumerate() {
        let target = device.clone();
        permissions = permissions.child(
            checkbox(tr(title).into(), on, active, p)
                .id(("remote-right", 4 * index + j))
                .on_click(cx.listener(move |s, _, _, cx| {
                    if active {
                        return;
                    }
                    let mut r = rights;
                    match j {
                        0 => r.view = !on,
                        1 => r.mouse = !on,
                        2 => r.keyboard = !on,
                        _ => r.media = !on,
                    }
                    if let Some((_, id)) = &target {
                        if let Some(h) = &s.remote.service {
                            if let Err(e) = h.update(id, None, Some(r)) {
                                s.message = e.to_string()
                            }
                            s.remote.status.devices = h.status().devices;
                        }
                    } else {
                        s.remote.grant = r
                    }
                    cx.notify()
                })),
        );
    }
    permissions
}

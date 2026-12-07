use super::*;
use tournament::Node;

impl Desk {
    pub(super) fn send_form_action(
        &self,
        op: &str,
        key: &str,
        value: &str,
        cx: &App,
    ) -> Result<()> {
        let fields = self
            .tournament
            .fields
            .iter()
            .map(|(k, f)| (k.clone(), json!(f.read(cx).as_str())))
            .collect();
        self.tournament
            .surface
            .as_ref()
            .context("Éditeur indisponible")?
            .form_action(
                self.tournament.form.id,
                op,
                key,
                value,
                Value::Object(fields),
            )
    }

    fn form_node(&self, node: &Node, cx: &Context<Self>) -> AnyElement {
        let p = *cx.global::<Palette>();
        match node {
            Node::Text { label, muted } => div()
                .text_color(rgb(if *muted { p.muted } else { p.text }))
                .child(label.clone())
                .into_any_element(),
            Node::Field {
                key,
                label,
                value,
                disabled,
            } => {
                let body = col().gap(px(4.)).child(raw_label(label.clone()));
                if *disabled {
                    body.child(div().text_color(rgb(p.muted)).child(value.clone()))
                } else if let Some(f) = self.tournament.fields.get(key) {
                    body.child(input(cx, f, SharedString::from(key.clone()), ""))
                } else {
                    body
                }
            }
            .into_any_element(),
            Node::Toggle {
                key,
                label,
                checked,
                disabled,
            } => {
                let k = key.clone();
                checkbox(label.clone(), *checked, *disabled, p)
                    .when(!*disabled, |b| {
                        b.on_click(cx.listener(move |s, _, _, cx| {
                            let _ = s.send_form_action("toggle", &k, "", cx);
                        }))
                    })
                    .into_any_element()
            }
            Node::Action {
                key,
                label,
                selected,
            } => {
                let k = key.clone();
                let icon = match key.as_str() {
                    "tn:calprev" => Some(include_str!("../../../assets/nucleo/chevron-left.svg")),
                    "tn:calnext" => Some(include_str!("../../../assets/nucleo/chevron-right.svg")),
                    _ => None,
                };
                button(
                    label.clone(),
                    if *selected {
                        Button::Selected
                    } else {
                        Button::Quiet
                    },
                    icon,
                    icon.is_some(),
                    cx,
                    move |s, cx| s.send_form_action("action", &k, "", cx),
                )
                .id(SharedString::from(key.clone()))
                .px(px(3.))
                .when(icon.is_none(), |button| button.w_full())
                .into_any_element()
            }
            Node::Choice {
                key,
                label,
                value,
                items,
                disabled,
            } => {
                let k = key.clone();
                let open = self.tournament.choice.as_ref() == Some(key);
                let current = items
                    .iter()
                    .find(|i| &i.v == value)
                    .map(|i| i.label.clone())
                    .unwrap_or_default();
                let mut body = col().gap(px(4.)).child(raw_label(label.clone()));
                if *disabled {
                    return body.child(current).into_any_element();
                }
                body = body.child(
                    action(current, false, cx, move |s, _| {
                        s.tournament.choice = if open { None } else { Some(k.clone()) };
                        Ok(())
                    })
                    .id(SharedString::from(key.clone()))
                    .w_full()
                    .justify_between()
                    .aria_expanded(open)
                    .child(glyph(CHEVRON, 14., p.muted)),
                );
                if open {
                    let options = col().gap(px(2.)).children(items.iter().map(|i| {
                        let (k, v) = (key.clone(), i.v.clone());
                        button(
                            i.label.clone(),
                            if &i.v == value {
                                Button::Selected
                            } else {
                                Button::Quiet
                            },
                            None,
                            false,
                            cx,
                            move |s, cx| {
                                s.tournament.choice = None;
                                s.send_form_action("choice", &k, &v, cx)
                            },
                        )
                        .justify_start()
                    }));
                    body = body
                        .child(ScrollArea::new("tournament-field-options", options).limited(155.));
                }
                body.into_any_element()
            }
            Node::Group { columns, children } => {
                let mut body = col().gap(px(5.));
                for group in children.chunks((*columns).clamp(1, 7)) {
                    let mut line = div().flex().gap(px(4.));
                    for n in group {
                        line = line.child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .when(*columns == 7, |cell| cell.text_center())
                                .child(self.form_node(n, cx)),
                        );
                    }
                    for _ in group.len()..(*columns).min(7) {
                        line = line.child(div().flex_1());
                    }
                    body = body.child(line);
                }
                body.into_any_element()
            }
        }
    }

    pub(super) fn tournament_form(&self, cx: &Context<Self>) -> Stateful<Div> {
        let p = *cx.global::<Palette>();
        let form = &self.tournament.form;
        let body = col()
            .gap_3()
            .children(form.nodes.iter().map(|n| self.form_node(n, cx)))
            .when(!form.error.is_empty(), |d| {
                d.child(raw_label(form.error.clone()))
            });
        let mut footer = row().justify_end();
        if form.remove {
            footer = footer
                .child(button(
                    "Supprimer",
                    Button::Quiet,
                    Some(include_str!("../../../assets/nucleo/trash.svg")),
                    true,
                    cx,
                    |s, cx| s.send_form_action("action", "tn:remove", "", cx),
                ))
                .child(div().flex_1());
        }
        footer = footer.child(action(
            if form.submit.is_empty() {
                "Fermer"
            } else {
                "Annuler"
            },
            false,
            cx,
            |s, _| {
                s.close_tournament_overlay();
                Ok(())
            },
        ));
        if !form.submit.is_empty() {
            footer = footer.child(action(form.submit.clone(), true, cx, |s, cx| {
                s.send_form_action("submit", "", "", cx)
            }));
        }
        p.panel()
            .id("tournament-form")
            .p_4()
            .gap_3()
            .w(px(440.))
            .max_w(relative(0.92))
            .max_h(relative(0.90))
            .child(
                row()
                    .justify_between()
                    .child(raw_label(form.title.clone()))
                    .child(button(
                        "Fermer",
                        Button::Quiet,
                        Some(CLOSE),
                        true,
                        cx,
                        |s, _| {
                            s.close_tournament_overlay();
                            Ok(())
                        },
                    )),
            )
            .child(ScrollArea::new("tournament-form-body", body).limited(365.))
            .child(footer)
    }
}

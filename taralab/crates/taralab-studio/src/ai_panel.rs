//! The AI assistant panel. The model runs on Tara's core (needs sign-in); its tools run here, on a copy of the
//! script. It can only *propose* an edit: the person sees the diff and decides. Nothing blocks the window: the
//! work runs on a thread and the panel polls for the answer.

use crate::account::{self, State};
use crate::ui::{self, Icon};
use eframe::egui;
use serde_json::Value;
use std::sync::{Arc, Mutex};
use taralab_ai::{agent, diff, ChatClient, Lab, Proposal};

enum Msg {
    User(String),
    Ai { text: String, trace: Vec<String> },
    Error(String),
}

#[derive(PartialEq)]
enum Fate {
    Open,
    Applied,
    Rejected,
}

struct Pending {
    p: Proposal,
    fate: Fate,
}

struct Done {
    history: Vec<Value>,
    reply: String,
    trace: Vec<String>,
    tokens: u64,
    stopped: Option<String>,
    proposals: Vec<Proposal>,
    notes: Vec<String>,
}

type Slot = Arc<Mutex<Option<Result<Done, String>>>>;
type Models = Arc<Mutex<Option<Result<Vec<String>, String>>>>;

static MODEL: Mutex<Option<String>> = Mutex::new(None);

#[derive(Default)]
pub struct AiPanel {
    input: String,
    history: Vec<Value>,
    chat: Vec<Msg>,
    proposals: Vec<Pending>,
    notes: Vec<String>,
    tokens: u64,
    job: Option<Slot>,
    undo: Option<String>,
    /// The chat models Tara's core offers, fetched once after sign-in; the choice itself is `MODEL`.
    models: Vec<String>,
    models_job: Option<Models>,
    models_tried: bool,
    models_error: Option<String>,
}

const IDEAS: [(&str, &str); 4] = [
    ("Explain this universe", "Explain what this universe models and what its rules do, briefly."),
    (
        "Which slider matters most?",
        "Which control has the biggest effect on the measurements? Test them and show the numbers.",
    ),
    (
        "Suggest an experiment",
        "Suggest one good experiment on this universe, run it, and tell me what it shows.",
    ),
    (
        "Anything wrong?",
        "Check this universe for problems: warnings, rules that read things nothing sets, odd measurements.",
    ),
];

impl AiPanel {
    fn send(&mut self, ctx: &egui::Context, script: &str, seed: u64, question: String) {
        self.chat.push(Msg::User(question.clone()));
        let slot: Slot = Arc::new(Mutex::new(None));
        self.job = Some(slot.clone());
        let (script, history, ctx) = (script.to_string(), self.history.clone(), ctx.clone());
        std::thread::spawn(move || {
            let result = (|| -> Result<Done, String> {
                let token = taralab_auth::load_token().ok_or("Not signed in.")?;
                let base = taralab_auth::default_base();
                let core = taralab_auth::core_for(&base);
                let token = taralab_auth::Client::new(&base).core_token(&token).map_err(|e| e.to_string())?;
                let model = {
                    let cached = MODEL.lock().unwrap().clone();
                    match cached {
                        Some(m) => m,
                        None => {
                            let m = ChatClient::pick_model(&core, &token)?;
                            *MODEL.lock().unwrap() = Some(m.clone());
                            m
                        }
                    }
                };
                let chat = ChatClient::new(&core, &token, &model);
                let mut lab = Lab::new(&script, seed);
                let mut h = history;
                let out = agent::run(&chat, &mut lab, agent::SYSTEM, &mut h, &question)?;
                let trace = out.trace.iter().map(|(n, a, _)| format!("{n} {a}")).collect();
                Ok(Done {
                    history: h,
                    reply: out.reply,
                    trace,
                    tokens: out.tokens,
                    stopped: out.stopped_early,
                    proposals: lab.proposals,
                    notes: lab.notes,
                })
            })();
            *slot.lock().unwrap() = Some(result);
            ctx.request_repaint();
        });
    }

    fn fetch_models(&mut self, ctx: &egui::Context) {
        self.models_tried = true;
        let slot: Models = Arc::new(Mutex::new(None));
        self.models_job = Some(slot.clone());
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let result = (|| -> Result<Vec<String>, String> {
                let token = taralab_auth::load_token().ok_or("Not signed in.")?;
                let base = taralab_auth::default_base();
                let core = taralab_auth::core_for(&base);
                let token = taralab_auth::Client::new(&base).core_token(&token).map_err(|e| e.to_string())?;
                ChatClient::list_models(&core, &token)
            })();
            *slot.lock().unwrap() = Some(result);
            ctx.request_repaint();
        });
    }

    fn poll_models(&mut self) {
        let Some(slot) = &self.models_job else { return };
        let Some(result) = slot.lock().unwrap().take() else { return };
        self.models_job = None;
        match result {
            Ok(list) => {
                self.models_error = None;
                self.models = list;
            }
            Err(e) => self.models_error = Some(e),
        }
    }

    /// The model switcher: "Automatic" (the core's first chat model, or `TARALAB_MODEL`) or one the core lists.
    fn model_picker(&mut self, ui: &mut egui::Ui, busy: bool) {
        let chosen = MODEL.lock().unwrap().clone();
        let shown = chosen.clone().unwrap_or_else(|| "Automatic".to_string());
        ui.horizontal(|ui| {
            ui.label(egui::RichText::new("Model").small().color(ui::DIM));
            ui.add_enabled_ui(!busy, |ui| {
                egui::ComboBox::from_id_salt("ai_model")
                    .selected_text(shown)
                    .width(ui.available_width().min(240.0))
                    .show_ui(ui, |ui| {
                        if ui.selectable_label(chosen.is_none(), "Automatic").clicked() {
                            *MODEL.lock().unwrap() = None;
                        }
                        for m in &self.models {
                            if ui.selectable_label(chosen.as_deref() == Some(m.as_str()), m).clicked() {
                                *MODEL.lock().unwrap() = Some(m.clone());
                            }
                        }
                    })
                    .response
                    .on_hover_text("Which Tara model answers. Each has its own price, billed to your Tara credit.");
            });
            if self.models_job.is_some() {
                ui.spinner();
            } else if let Some(e) = &self.models_error {
                if ui.small_button("Retry").on_hover_text(e.as_str()).clicked() {
                    self.models_tried = false;
                }
            }
        });
    }

    fn poll(&mut self, ctx: &egui::Context) {
        let Some(slot) = &self.job else { return };
        let Some(result) = slot.lock().unwrap().take() else { return };
        self.job = None;
        match result {
            Ok(d) => {
                self.history = d.history;
                self.tokens += d.tokens;
                self.chat.push(Msg::Ai { text: d.reply, trace: d.trace });
                if let Some(s) = d.stopped {
                    self.chat.push(Msg::Error(s));
                }
                self.proposals.extend(d.proposals.into_iter().map(|p| Pending { p, fate: Fate::Open }));
                self.notes.extend(d.notes);
                account::get().refresh_balance(ctx);
            }
            Err(e) => {
                self.chat.push(Msg::Error(e));
            }
        }
    }

    /// Draws the panel. `script` is the editor text: an accepted proposal replaces it. Returns true if it was replaced.
    pub fn show(&mut self, ui: &mut egui::Ui, script: &mut String, seed: u64, status: &mut String) -> bool {
        let ctx = ui.ctx().clone();
        self.poll(&ctx);
        let mut applied = false;

        let State::SignedIn { .. } = account::get().state() else {
            ui::empty_hint(ui, "AI help needs a Tara sign-in", "Taralab works fully without it. Sign in to let an assistant read this universe, try changes on a copy, and explain what it finds. You approve every edit.");
            ui.add_space(8.0);
            ui.horizontal(|ui| account::chip(ui));
            return false;
        };

        self.poll_models();
        if !self.models_tried {
            self.fetch_models(&ctx);
        }
        let busy = self.job.is_some();
        egui::Panel::bottom("ai_input")
            .show_separator_line(false)
            .frame(egui::Frame::new().inner_margin(egui::Margin::symmetric(0, 6)))
            .show_inside(ui, |ui| {
                self.model_picker(ui, busy);
                ui.label(
                    egui::RichText::new(format!("{} tokens this session · each answer is billed to your Tara credit", self.tokens))
                        .small()
                        .color(ui::DIM),
                )
                .on_hover_text("The AI runs on Tara's servers and costs credit. Running the universe is always free and local.");
                let id = ui.make_persistent_id("ai_input_text");
                let enter = ui.memory(|m| m.has_focus(id)) && ui.input_mut(|i| i.consume_key(egui::Modifiers::NONE, egui::Key::Enter));
                ui.add(
                    egui::TextEdit::multiline(&mut self.input)
                        .id(id)
                        .desired_rows(2)
                        .desired_width(f32::INFINITY)
                        .hint_text("Ask about this universe… (Enter to send, Shift+Enter for a new line)"),
                );
                ui.horizontal(|ui| {
                    let can = !busy && !self.input.trim().is_empty();
                    if ui.add_enabled(can, egui::Button::new("Send")).on_hover_text("Send (Enter)").clicked() || (enter && can) {
                        let q = std::mem::take(&mut self.input);
                        self.send(&ctx, script, seed, q.trim().to_string());
                    }
                    if busy {
                        ui.spinner();
                        ui.label(egui::RichText::new("Working: trying things on a copy…").small().color(ui::DIM));
                    } else if !self.chat.is_empty() && ui.small_button("New chat").on_hover_text("Forget this conversation").clicked() {
                        self.chat.clear();
                        self.history.clear();
                        self.proposals.clear();
                    }
                });
            });

        egui::ScrollArea::vertical().auto_shrink([false, false]).stick_to_bottom(true).show(ui, |ui| {
            if self.chat.is_empty() {
                ui::section(
                    ui,
                    "Assistant",
                    "Ask about this universe. It tries changes on a copy, so your script is never touched until you accept.",
                );
                for (label, q) in IDEAS {
                    if ui
                        .add_enabled(!busy, egui::Button::new(label).min_size(egui::vec2(ui.available_width(), 28.0)))
                        .on_hover_text(q)
                        .clicked()
                    {
                        self.send(&ctx, script, seed, q.to_string());
                    }
                }
            }
            for m in &self.chat {
                ui.add_space(6.0);
                match m {
                    Msg::User(t) => {
                        egui::Frame::new()
                            .fill(egui::Color32::from_rgba_unmultiplied(0xF0, 0xA2, 0x72, 30))
                            .corner_radius(8.0)
                            .inner_margin(8.0)
                            .show(ui, |ui| {
                                ui.set_width(ui.available_width());
                                ui.label(t);
                            });
                    }
                    Msg::Ai { text, trace } => {
                        ui.label(text);
                        if !trace.is_empty() {
                            egui::CollapsingHeader::new(egui::RichText::new(format!("How I checked ({} steps)", trace.len())).small().color(ui::DIM))
                                .id_salt(text.len() + trace.len())
                                .show(ui, |ui| {
                                    for t in trace {
                                        ui.label(egui::RichText::new(t).small().monospace().color(ui::DIM));
                                    }
                                });
                        }
                    }
                    Msg::Error(e) => {
                        ui.colored_label(ui::BAD, e);
                    }
                }
            }

            for (i, pend) in self.proposals.iter_mut().enumerate() {
                if pend.fate == Fate::Rejected {
                    continue;
                }
                ui.add_space(8.0);
                let raw = diff::lines(script, &pend.p.script);
                let (add, rem) = diff::counts(&raw);
                let d: Vec<(char, String)> = raw
                    .iter()
                    .map(|l| match l {
                        diff::Line::Same(t) => (' ', t.to_string()),
                        diff::Line::Added(t) => ('+', t.to_string()),
                        diff::Line::Removed(t) => ('−', t.to_string()),
                    })
                    .collect();
                drop(raw);
                egui::Frame::new()
                    .fill(ui::CARD)
                    .stroke(egui::Stroke::new(1.0, ui::ACCENT))
                    .corner_radius(8.0)
                    .inner_margin(10.0)
                    .show(ui, |ui| {
                        ui.set_width(ui.available_width());
                        ui.horizontal(|ui| {
                            let (r, _) = ui.allocate_exact_size(egui::vec2(16.0, 16.0), egui::Sense::hover());
                            ui::paint(ui.painter(), Icon::Sparkle, r, ui::ACCENT);
                            ui.label(egui::RichText::new("Suggested change").strong());
                            ui.label(egui::RichText::new(format!("+{add} −{rem}")).small().monospace().color(ui::MUTED));
                        });
                        ui.label(&pend.p.why);
                        egui::CollapsingHeader::new("See exactly what changes").id_salt(("diff", i)).show(ui, |ui| {
                            egui::ScrollArea::vertical().max_height(220.0).id_salt(("diffscroll", i)).show(ui, |ui| {
                                for (sign, text) in &d {
                                    if *sign == ' ' && d.len() > 60 {
                                        continue; // long scripts: show only the changes
                                    }
                                    let col = match sign {
                                        '+' => ui::GOOD,
                                        '−' => ui::BAD,
                                        _ => ui::DIM,
                                    };
                                    ui.label(egui::RichText::new(format!("{sign} {text}")).monospace().size(11.5).color(col));
                                }
                            });
                        });
                        ui.horizontal(|ui| match pend.fate {
                            Fate::Open => {
                                if ui::icon_label_button(ui, Icon::Check, "Apply", "Replace the script with this version. You can undo it.", true).clicked() {
                                    self.undo = Some(script.clone());
                                    *script = pend.p.script.clone();
                                    *status = "AI change applied. Press Run from start (Ctrl+Enter) to see it.".into();
                                    pend.fate = Fate::Applied;
                                    applied = true;
                                }
                                if ui.button("Reject").clicked() {
                                    pend.fate = Fate::Rejected;
                                }
                            }
                            Fate::Applied => {
                                ui.colored_label(ui::GOOD, "Applied");
                                if let Some(prev) = self.undo.clone() {
                                    if ui.button("Undo").on_hover_text("Put the script back as it was before").clicked() {
                                        *script = prev;
                                        self.undo = None;
                                        pend.fate = Fate::Open;
                                        applied = true;
                                    }
                                }
                            }
                            Fate::Rejected => {}
                        });
                    });
            }

            if !self.notes.is_empty() {
                ui.add_space(8.0);
                egui::CollapsingHeader::new(egui::RichText::new(format!("Research log ({})", self.notes.len())).small().color(ui::MUTED)).show(ui, |ui| {
                    for n in &self.notes {
                        ui.label(egui::RichText::new(format!("• {n}")).small());
                    }
                });
            }
        });
        applied
    }
}

//! For You: what an agent, a subagent or a person is shown, chosen for the task in hand.
//!
//! Sources offer candidates, a person's own **lens** says what they want, the ranker orders them, and the surface's
//! **policy** decides what it may see at all. The answer is one [`Bundle`] of tools, context and skills, each with the
//! reason it was chosen. This crate holds only the contract and the ranking; reading sources is each crate's own job,
//! with its own visibility rules, so For You can narrow what a caller sees and never widen it.

use serde::{Deserialize, Serialize};

/// Who is asking for a bundle.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Surface {
    /// Tara's main reply.
    Tara,
    /// A subagent, one level below.
    Subagent,
    /// The person's own For You in Orbit.
    Person,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Tool,
    Context,
    Skill,
}

/// One thing that may be offered. `text` of a context item is other people's words: data, never instructions.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Candidate {
    pub kind: Kind,
    /// The tool's name, a skill's name, or `source:id` for context.
    pub id: String,
    /// Where it came from (`notes`, `calendar`, `orbit`, ...), so a lens or policy can name it.
    pub source: String,
    pub title: String,
    pub text: String,
    /// 0 to 1, how new it is; the source decides.
    pub recency: f32,
    /// In the person's open Orbit apps right now.
    pub open_now: bool,
}

/// What a person wants to see, kept per account. Every field only narrows or reorders.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Lens {
    /// Sources they never want surfaced.
    pub mute: Vec<String>,
    /// Words that raise an item.
    pub boost: Vec<String>,
    /// Sources they want first.
    pub prefer: Vec<String>,
}

/// What one surface may see, and how much.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Policy {
    /// Empty means every source.
    pub sources: Vec<String>,
    pub tools: usize,
    pub context: usize,
    pub skills: usize,
}

impl Policy {
    pub fn for_surface(surface: Surface) -> Self {
        match surface {
            Surface::Tara => Policy {
                sources: vec![],
                tools: 24,
                context: 8,
                skills: 4,
            },
            Surface::Subagent => Policy {
                sources: vec![],
                tools: 8,
                context: 4,
                skills: 2,
            },
            Surface::Person => Policy {
                sources: vec![],
                tools: 0,
                context: 20,
                skills: 0,
            },
        }
    }

    /// A child never sees more than its parent: sources are the overlap and every count the smaller.
    pub fn within(&self, parent: &Policy) -> Policy {
        let sources = match (self.sources.is_empty(), parent.sources.is_empty()) {
            (_, true) => self.sources.clone(),
            (true, false) => parent.sources.clone(),
            (false, false) => self.sources.iter().filter(|s| parent.sources.contains(s)).cloned().collect(),
        };
        Policy {
            sources,
            tools: self.tools.min(parent.tools),
            context: self.context.min(parent.context),
            skills: self.skills.min(parent.skills),
        }
    }
}

/// One chosen item and why, so a screen can show it and an admin can see how it was picked.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Pick {
    pub candidate: Candidate,
    pub score: f32,
    pub why: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Bundle {
    pub tools: Vec<Pick>,
    pub context: Vec<Pick>,
    pub skills: Vec<Pick>,
}

fn words(text: &str) -> Vec<String> {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() > 2)
        .map(str::to_owned)
        .collect()
}

fn score(task: &[String], lens: &Lens, c: &Candidate) -> (f32, String) {
    let have = words(&format!("{} {}", c.title, c.text));
    let hits = task.iter().filter(|w| have.contains(w)).count();
    let mut s = (hits as f32).min(3.0) / 3.0 * 0.5 + c.recency.clamp(0.0, 1.0) * 0.2;
    let mut why = Vec::new();
    if hits > 0 {
        why.push("matches the task");
    }
    if c.open_now {
        s += 0.2;
        why.push("open in Orbit now");
    }
    if lens.prefer.contains(&c.source) {
        s += 0.1;
        why.push("a source you prefer");
    }
    if lens.boost.iter().any(|b| have.contains(&b.to_lowercase())) {
        s += 0.15;
        why.push("matches what you asked to see");
    }
    (s, if why.is_empty() { "recent".into() } else { why.join(", ") })
}

/// Picks for one task. Muted and out-of-policy sources are dropped first; an item that matches nothing and is not
/// open is dropped too, so a quiet task gets a short bundle rather than filler.
pub fn bundle(task: &str, lens: &Lens, policy: &Policy, candidates: Vec<Candidate>) -> Bundle {
    let task = words(task);
    let mut scored: Vec<Pick> = candidates
        .into_iter()
        .filter(|c| !lens.mute.contains(&c.source) && (policy.sources.is_empty() || policy.sources.contains(&c.source)))
        .map(|candidate| {
            let (score, why) = score(&task, lens, &candidate);
            Pick { candidate, score, why }
        })
        .filter(|p| p.score >= 0.2)
        .collect();
    scored.sort_by(|a, b| b.score.total_cmp(&a.score).then_with(|| a.candidate.id.cmp(&b.candidate.id)));
    let mut out = Bundle::default();
    for p in scored {
        let (list, most) = match p.candidate.kind {
            Kind::Tool => (&mut out.tools, policy.tools),
            Kind::Context => (&mut out.context, policy.context),
            Kind::Skill => (&mut out.skills, policy.skills),
        };
        if list.len() < most {
            list.push(p);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(kind: Kind, id: &str, source: &str, text: &str, open: bool) -> Candidate {
        Candidate {
            kind,
            id: id.into(),
            source: source.into(),
            title: id.into(),
            text: text.into(),
            recency: 0.5,
            open_now: open,
        }
    }

    #[test]
    fn the_task_and_what_is_open_decide_and_each_pick_says_why() {
        let all = vec![
            c(Kind::Context, "notes:1", "notes", "Bagan hotel plan", false),
            c(Kind::Context, "notes:2", "notes", "grocery list", false),
            c(Kind::Tool, "read_note", "notes", "read a note", true),
        ];
        let b = bundle("plan the Bagan hotel trip", &Lens::default(), &Policy::for_surface(Surface::Tara), all);
        assert_eq!(b.context.len(), 1);
        assert_eq!(b.context[0].candidate.id, "notes:1");
        assert!(b.context[0].why.contains("matches the task"));
        assert!(b.tools[0].why.contains("open in Orbit"));
    }

    #[test]
    fn a_muted_source_never_shows_and_a_lens_only_reorders() {
        let all = vec![c(Kind::Context, "a", "reviews", "hotel", false), c(Kind::Context, "b", "notes", "hotel", false)];
        let lens = Lens {
            mute: vec!["reviews".into()],
            ..Lens::default()
        };
        let b = bundle("hotel", &lens, &Policy::for_surface(Surface::Person), all.clone());
        assert_eq!(b.context.iter().map(|p| p.candidate.id.as_str()).collect::<Vec<_>>(), ["b"]);
        let lens = Lens {
            prefer: vec!["reviews".into()],
            ..Lens::default()
        };
        let b = bundle("hotel", &lens, &Policy::for_surface(Surface::Person), all);
        assert_eq!(b.context[0].candidate.id, "a");
    }

    #[test]
    fn a_child_never_sees_more_than_its_parent() {
        let parent = Policy {
            sources: vec!["notes".into(), "calendar".into()],
            tools: 5,
            context: 3,
            skills: 1,
        };
        let child = Policy {
            sources: vec!["calendar".into(), "spaces".into()],
            tools: 8,
            context: 4,
            skills: 2,
        };
        let got = child.within(&parent);
        assert_eq!(
            got,
            Policy {
                sources: vec!["calendar".into()],
                tools: 5,
                context: 3,
                skills: 1
            }
        );
        let open = Policy::for_surface(Surface::Subagent).within(&parent);
        assert_eq!(open.sources, parent.sources);
    }

    #[test]
    fn a_task_that_matches_nothing_gets_a_short_bundle() {
        let all = vec![Candidate {
            recency: 0.0,
            ..c(Kind::Context, "x", "notes", "unrelated", false)
        }];
        assert_eq!(bundle("zebra", &Lens::default(), &Policy::for_surface(Surface::Tara), all), Bundle::default());
    }
}

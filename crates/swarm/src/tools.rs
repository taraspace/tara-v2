//! Swarm's actions: what Tara does as tools, programs do at `/v1/apps/inswarmgen/<action>`, and agents see on MCP.
//!
//! The app keeps its own data. Read tools need nothing from the person; the profile and audience tools need the
//! person's Tara account linked to their Swarm profile (Profile → Connect Tara in the app).
use serde_json::{Value, json};

pub struct Spec {
    pub name: &'static str,
    /// Its name in the app's actions: `tara inswarmgen <action>`.
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    pub ask_first: bool,
}

fn spec(name: &'static str, action: &'static str, description: &'static str, properties: Value, required: &[&str], ask_first: bool) -> Spec {
    Spec {
        name,
        action,
        description,
        input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
        ask_first,
    }
}

impl crate::Swarm {
    pub fn specs(&self) -> Vec<Spec> {
        vec![
            spec(
                "swarm_feed",
                "feed",
                "Browse Swarm, a live feed of small interactive interfaces (artifacts) people made. Returns public artifacts (and the person's own) with title, caption, tags, kind, author and link. Pass a tag to narrow it.",
                json!({
                    "limit": {"type": "integer", "minimum": 1, "maximum": 50},
                    "offset": {"type": "integer", "minimum": 0},
                    "tag": {"type": "string", "maxLength": 40}
                }),
                &[],
                false,
            ),
            spec(
                "swarm_search",
                "search",
                "Search Swarm for artifacts and their creators by words in a title, caption, tag, handle or name.",
                json!({
                    "query": {"type": "string", "minLength": 1, "maxLength": 120},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 30}
                }),
                &["query"],
                false,
            ),
            spec(
                "swarm_artifact",
                "artifact",
                "Read one artifact from Swarm by its address (slug), with caption, tags, author and counts. The screen opens it in Swarm.",
                json!({"slug": {"type": "string", "maxLength": 80}}),
                &["slug"],
                false,
            ),
            spec(
                "swarm_my_profile",
                "profile",
                "Read the person's Swarm profile and persona (bio, vibe, tone, interests, preferred artifact kinds) and whether their Tara account is connected to Swarm. If not connected, tell them to open Swarm, go to Profile and press Connect Tara.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "swarm_my_items",
                "mine",
                "List the person's own Swarm artifacts and who can see each one: public (anyone), followers (people who follow them) or private (only them). Use the slug with swarm_set_audience.",
                json!({"limit": {"type": "integer", "minimum": 1, "maximum": 100}}),
                &[],
                false,
            ),
            spec(
                "swarm_update_persona",
                "update_persona",
                "Change the person's Swarm persona: bio, vibe, tone, interests and preferred artifact kinds. Only the fields given change. Use this when they ask Tara to change how their Swarm profile looks or what it orbits around.",
                json!({
                    "bio": {"type": "string", "maxLength": 280},
                    "vibe": {"type": "string", "maxLength": 40},
                    "tone": {"type": "string", "maxLength": 40},
                    "interests": {"type": "array", "items": {"type": "string", "maxLength": 40}, "maxItems": 20},
                    "artifact_kinds": {"type": "array", "items": {"type": "string", "enum": ["orbit", "liquid", "signal", "pulse", "type"]}, "maxItems": 5}
                }),
                &[],
                false,
            ),
            spec(
                "swarm_set_audience",
                "set_audience",
                "Choose who can see one of the person's Swarm artifacts: public (anyone), followers (people who follow them) or private (only them). When the person says \"I want people who follow me to see this\", set audience to followers. Use swarm_my_items to find the artifact's slug. The screen opens it in Swarm.",
                json!({
                    "slug": {"type": "string", "maxLength": 80},
                    "audience": {"type": "string", "enum": ["public", "followers", "private"]}
                }),
                &["slug", "audience"],
                true,
            ),
            spec(
                "swarm_link",
                "link",
                "Make a short-lived code that connects the person's Tara account to their Swarm profile. The Swarm app asks for it when the person presses Connect Tara there; a program calling this directly does not need it.",
                json!({}),
                &[],
                false,
            ),
        ]
    }
}

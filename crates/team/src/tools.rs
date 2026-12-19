//! The TaraTeam app's actions: what Tara does as tools and programs do at `/v1/apps/team`. Screens use the same
//! ones. Looking needs no yes; making, changing, removing or running an agent spends the member's credit later or
//! now, so it does.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Result, bad};
use uuid::Uuid;

use crate::{AgentChange, MAX_BRIEF, MAX_NAME, NewAgent, Team, Trigger};

pub struct Spec {
    /// The tool's name in a chat.
    pub name: &'static str,
    /// Its name in the app's actions: `tara team <action>`.
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    /// The person says yes first.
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

/// The trigger as tools write it: flat, so a model fills it easily.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TriggerInput {
    trigger: String,
    cron: Option<String>,
    zone: Option<String>,
    every_seconds: Option<i64>,
    at: Option<String>,
    topic: Option<String>,
}

impl TriggerInput {
    fn into_trigger(self) -> Result<Trigger> {
        let need = |value: Option<String>, what: &str| value.ok_or_else(|| bad(&format!("A {} trigger needs {what}", self.trigger)));
        Ok(match self.trigger.as_str() {
            "cron" => Trigger::Cron {
                cron: need(self.cron.clone(), "cron")?,
                zone: self.zone.clone().unwrap_or_else(|| "UTC".into()),
            },
            "every" => Trigger::Every {
                seconds: self.every_seconds.ok_or_else(|| bad("An every trigger needs everySeconds"))?,
            },
            "once" => Trigger::Once {
                at: need(self.at.clone(), "at")?,
            },
            "event" => Trigger::Event {
                topic: need(self.topic.clone(), "topic")?,
            },
            _ => return Err(bad("trigger is cron, every, once or event")),
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Create {
    name: String,
    brief: String,
    model: String,
    #[serde(default = "on")]
    enabled: bool,
    trigger: String,
    cron: Option<String>,
    zone: Option<String>,
    every_seconds: Option<i64>,
    at: Option<String>,
    topic: Option<String>,
}

fn on() -> bool {
    true
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Change {
    agent_id: Uuid,
    name: Option<String>,
    brief: Option<String>,
    model: Option<String>,
    enabled: Option<bool>,
    trigger: Option<String>,
    cron: Option<String>,
    zone: Option<String>,
    every_seconds: Option<i64>,
    at: Option<String>,
    topic: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct One {
    agent_id: Uuid,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Runs {
    agent_id: Uuid,
    #[serde(default = "twenty")]
    limit: i64,
}

fn twenty() -> i64 {
    20
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Bad arguments: {error}")))
}

impl Team {
    pub fn specs(&self) -> Vec<Spec> {
        let id = json!({"type": "string", "format": "uuid"});
        let trigger = json!({"type": "string", "enum": ["cron", "every", "once", "event"],
            "description": "cron: on a schedule (cron, zone). every: every everySeconds. once: at a moment (at). event: when topic happens."});
        let mut fields = json!({
            "name": {"type": "string", "maxLength": MAX_NAME},
            "brief": {"type": "string", "maxLength": MAX_BRIEF, "description": "What the agent does on each run, in the member's words."},
            "model": {"type": "string", "maxLength": 100, "description": "The model the agent's runs use, as in /v1/models."},
            "enabled": {"type": "boolean"},
            "trigger": trigger,
            "cron": {"type": "string", "maxLength": 100, "description": "Five fields, such as \"0 8 * * 1-5\", or @hourly, @daily, @weekly. At most every 15 minutes."},
            "zone": {"type": "string", "maxLength": 64, "description": "IANA time zone for cron, such as Asia/Bangkok. Default UTC."},
            "everySeconds": {"type": "integer", "minimum": 900, "maximum": 2_592_000},
            "at": {"type": "string", "maxLength": 64, "description": "ISO 8601 with an offset, within 366 days."},
            "topic": {"type": "string", "maxLength": 64, "description": "Such as spaces.upload."}
        });
        let create = fields.clone();
        fields["agentId"] = id.clone();
        vec![
            spec(
                "team_list_agents",
                "list",
                "The person's TaraTeam agents: proactive agents that run on a schedule or on events, each in its own chat.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "team_create_agent",
                "create",
                "Make a TaraTeam agent that runs by itself on the person's credit: a brief, a model and a trigger.",
                create,
                &["name", "brief", "model", "trigger"],
                true,
            ),
            spec(
                "team_update_agent",
                "update",
                "Change a TaraTeam agent, or turn it on or off. A trigger given replaces the old one whole.",
                fields,
                &["agentId"],
                true,
            ),
            spec(
                "team_remove_agent",
                "remove",
                "Remove a TaraTeam agent. Its chat and past runs stay.",
                json!({"agentId": id}),
                &["agentId"],
                true,
            ),
            spec(
                "team_run_agent",
                "run",
                "Run a TaraTeam agent now, on the person's credit.",
                json!({"agentId": id}),
                &["agentId"],
                true,
            ),
            spec(
                "team_list_runs",
                "runs",
                "An agent's runs, newest first, with why any was skipped or failed. A run's id is its turn in the agent's chat.",
                json!({"agentId": id, "limit": {"type": "integer", "minimum": 1, "maximum": 100}}),
                &["agentId"],
                false,
            ),
        ]
    }

    /// Runs one of `specs`. `once` names the request, so making or running again with it does nothing twice.
    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value> {
        Ok(match name {
            "team_list_agents" => json!({"agents": self.list(account).await?}),
            "team_create_agent" => {
                let input: Create = parse(arguments)?;
                let trigger = TriggerInput {
                    trigger: input.trigger,
                    cron: input.cron,
                    zone: input.zone,
                    every_seconds: input.every_seconds,
                    at: input.at,
                    topic: input.topic,
                }
                .into_trigger()?;
                let agent = NewAgent {
                    name: input.name,
                    brief: input.brief,
                    model: input.model,
                    trigger,
                    enabled: input.enabled,
                };
                self.create(account, &agent, once).await?
            }
            "team_update_agent" => {
                let input: Change = parse(arguments)?;
                let trigger = match input.trigger {
                    Some(kind) => Some(
                        TriggerInput {
                            trigger: kind,
                            cron: input.cron,
                            zone: input.zone,
                            every_seconds: input.every_seconds,
                            at: input.at,
                            topic: input.topic,
                        }
                        .into_trigger()?,
                    ),
                    None if input.cron.is_some() || input.zone.is_some() || input.every_seconds.is_some() || input.at.is_some() || input.topic.is_some() => {
                        return Err(bad("Give trigger with its fields to change when the agent runs"));
                    }
                    None => None,
                };
                let change = AgentChange {
                    name: input.name,
                    brief: input.brief,
                    model: input.model,
                    trigger,
                    enabled: input.enabled,
                };
                self.change(account, input.agent_id, &change).await?
            }
            "team_remove_agent" => {
                let input: One = parse(arguments)?;
                self.remove(account, input.agent_id).await?;
                json!({"agentId": input.agent_id, "removed": true})
            }
            "team_run_agent" => {
                let input: One = parse(arguments)?;
                self.run_now(account, input.agent_id, once).await?
            }
            "team_list_runs" => {
                let input: Runs = parse(arguments)?;
                self.runs(account, input.agent_id, input.limit).await?
            }
            _ => return Err(bad("No such action")),
        })
    }
}

//! The Fellows app's actions: what Tara does as tools and programs do at `/v1/apps/fellows`.
//! Making one spends the person's credit on every run, so it asks first; the rest only look or stop.
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Changes, Fellows, MAX_BRIEF, MAX_ICON, MAX_NAME, MAX_PER_DAY, MAX_TASKS, New, NewTask, SessionMode, schedule::Schedule};

pub struct Spec {
    pub name: &'static str,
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

const SCHEDULE: &str = "How often. {rule: {kind: 'every', seconds} | {kind: 'cron', pattern: '5 fields, or 6 with seconds first'} | {kind: 'at', at: ISO time}, \
tz: IANA zone such as Asia/Bangkok, window?: {days: [1..7, Monday is 1], from: 'HH:MM', to: 'HH:MM'}, starts?, ends?, maxRuns?, catchUp?: 'skip' | 'one'}. \
At most one run every 10 seconds. Runs are model calls on the person's credit.";

fn task_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brief": {"type": "string", "maxLength": MAX_BRIEF, "description": "What to do each run, written as instructions."},
            "schedule": {"type": "object", "description": SCHEDULE},
            "sessionMode": {
                "type": "string",
                "enum": ["fresh", "continuous"],
                "description": "Choose based on the task the person described. 'fresh' (default) gives every run a new session, keeping context small and showing only the last few results for continuity; best for research, news, monitoring and heavy tasks. 'continuous' keeps one task session for all runs; best for short recurring tasks that need ongoing state or exact history."
            },
            "mayAct": {
                "type": "boolean",
                "description": "True when the task itself is to do things that normally need the person's yes (send, post, change, delete, buy, start a server): nobody is there to ask during a run, so without it those are not done. Their yes to this task covers them. Leave it out for tasks that only look, think or write notes. Not used in a team."
            }
        },
        "required": ["brief", "schedule"],
        "additionalProperties": false
    })
}

impl Fellows {
    pub fn specs(&self) -> Vec<Spec> {
        let id = json!({"type": "string", "format": "uuid"});
        vec![
            spec(
                "create_fellow",
                "create",
                "Make a fellow: an agent with its own chat that does the tasks it is given, each on its own schedule, on the person's credit, with no one to ask questions. Each run is paid for. Tasks can be given now or added later.",
                json!({
                    "name": {"type": "string", "maxLength": MAX_NAME},
                    "brief": {"type": "string", "maxLength": MAX_BRIEF, "description": "Who the fellow is and how it works, for every task."},
                    "icon": {"type": "string", "maxLength": MAX_ICON, "description": "Short icon key such as sparkles, bot, search, pen, chart, calendar, mail or code."},
                    "tasks": {"type": "array", "maxItems": MAX_TASKS, "items": task_schema()},
                    "maxPerDay": {"type": "integer", "minimum": 1, "maximum": MAX_PER_DAY, "description": "Runs a day across all its tasks."}
                }),
                &["name", "brief"],
                true,
            ),
            spec(
                "update_fellow",
                "update",
                "Change a fellow's name, brief, or daily run cap. Omitted values stay as they are.",
                json!({
                    "fellowId": id,
                    "name": {"type": "string", "maxLength": MAX_NAME},
                    "brief": {"type": "string", "maxLength": MAX_BRIEF, "description": "Who the fellow is and how it works, for every task."},
                    "icon": {"type": "string", "maxLength": MAX_ICON, "description": "Short icon key such as sparkles, bot, search, pen, chart, calendar, mail or code."},
                    "maxPerDay": {"type": "integer", "minimum": 1, "maximum": MAX_PER_DAY, "description": "Runs a day across all its tasks."}
                }),
                &["fellowId"],
                false,
            ),
            spec(
                "delete_fellow",
                "delete",
                "Retire a fellow from the person's active list: its tasks stop and its channel is archived. Its record, tasks and Brain history are kept; nothing is erased.",
                json!({"fellowId": id}),
                &["fellowId"],
                true,
            ),
            spec(
                "add_fellow_task",
                "add_task",
                "Give a fellow another task with its own schedule and session mode. Choose sessionMode from the task: fresh for research/heavy work, continuous for short tasks that need history. Each run is paid for on the person's credit.",
                json!({"fellowId": id, "task": task_schema()}),
                &["fellowId", "task"],
                true,
            ),
            spec(
                "stop_fellow_task",
                "stop_task",
                "Stop one task of a fellow for good; the fellow and its other tasks go on.",
                json!({"taskId": id}),
                &["taskId"],
                false,
            ),
            spec(
                "list_fellows",
                "list",
                "The person's fellows, with their schedules, next run and whether each is paused and why.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "pause_fellow",
                "pause",
                "Stop a fellow's runs until it is resumed.",
                json!({"fellowId": id}),
                &["fellowId"],
                false,
            ),
            spec(
                "resume_fellow",
                "resume",
                "Start a paused fellow again, from now.",
                json!({"fellowId": id}),
                &["fellowId"],
                false,
            ),
            spec(
                "mark_fellow_seen",
                "mark_seen",
                "Note that the person has seen a fellow's new updates, so their buddy stops bringing them. Only when they say so.",
                json!({
                    "fellowId": id,
                    "only": {"type": "string", "enum": ["updates", "trouble"], "description": "Its results, or its failed runs. Leave out for both."},
                    "upTo": {"type": "string", "format": "date-time", "description": "Only what came up to then. Leave out for now."}
                }),
                &["fellowId"],
                false,
            ),
        ]
    }

    pub async fn run(&self, account: Uuid, name: &str, arguments: Value) -> Result<Value> {
        Ok(match name {
            "create_fellow" => {
                let input: Create = parse(arguments)?;
                json!(self.create(account, input.new_fellow(), Utc::now()).await?)
            }
            "update_fellow" => {
                let input: Update = parse(arguments)?;
                json!(self.update(account, input.fellow_id, input.changes()).await?)
            }
            "delete_fellow" => {
                let input: Pick = parse(arguments)?;
                self.delete(account, input.fellow_id).await?;
                json!({"deleted": input.fellow_id})
            }
            "add_fellow_task" => {
                let input: Add = parse(arguments)?;
                json!(self.add_task(account, input.fellow_id, input.task.new_task(), Utc::now()).await?)
            }
            "stop_fellow_task" => json!(self.stop_task(account, parse::<StopTask>(arguments)?.task_id).await?),
            "list_fellows" => {
                parse::<Empty>(arguments)?;
                json!({"fellows": self.list(account).await?})
            }
            "pause_fellow" => json!(self.pause(account, parse::<Pick>(arguments)?.fellow_id).await?),
            "resume_fellow" => json!(self.resume(account, parse::<Pick>(arguments)?.fellow_id, Utc::now()).await?),
            "mark_fellow_seen" => {
                let input: Seen = parse(arguments)?;
                self.seen(account, input.fellow_id, input.only.as_deref(), input.up_to).await?;
                json!({"seen": input.fellow_id})
            }
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }
}

pub(crate) fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Create {
    name: String,
    brief: String,
    icon: Option<String>,
    #[serde(default)]
    tasks: Vec<TaskInput>,
    /// Older callers may still name a model. It is taken and not used: every fellow runs on the current one.
    #[serde(default, rename = "model")]
    _model: serde::de::IgnoredAny,
    max_per_day: Option<i32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Update {
    pub fellow_id: Uuid,
    name: Option<String>,
    brief: Option<String>,
    icon: Option<String>,
    max_per_day: Option<i32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Pick {
    pub fellow_id: Uuid,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Seen {
    fellow_id: Uuid,
    only: Option<String>,
    up_to: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct TaskInput {
    brief: String,
    pub schedule: Schedule,
    #[serde(default)]
    session_mode: SessionMode,
    #[serde(default)]
    may_act: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Add {
    pub fellow_id: Uuid,
    pub task: TaskInput,
}

impl Create {
    pub fn new_fellow(&self) -> New<'_> {
        New {
            name: &self.name,
            brief: &self.brief,
            icon: self.icon.as_deref(),
            tasks: self.tasks.iter().map(TaskInput::new_task).collect(),
            max_per_day: self.max_per_day,
        }
    }
}

impl Update {
    pub fn changes(&self) -> Changes<'_> {
        Changes {
            name: self.name.as_deref(),
            brief: self.brief.as_deref(),
            icon: self.icon.as_deref(),
            max_per_day: self.max_per_day,
        }
    }
}

impl TaskInput {
    pub fn new_task(&self) -> NewTask<'_> {
        NewTask {
            brief: &self.brief,
            schedule: self.schedule.clone(),
            session_mode: self.session_mode,
            may_act: self.may_act,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct StopTask {
    pub task_id: Uuid,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_model_named_by_an_older_caller_is_taken_and_not_needed() {
        for input in [
            json!({"name": "Ploy", "brief": "Calm"}),
            json!({"name": "Ploy", "brief": "Calm", "model": "kimi-k3"}),
        ] {
            assert!(serde_json::from_value::<Create>(input).is_ok());
        }
    }

    #[test]
    fn task_input_accepts_the_documented_camel_case_session_mode() {
        let input: TaskInput = serde_json::from_value(json!({
            "brief": "Check the news",
            "schedule": {"rule": {"kind": "every", "seconds": 300}},
            "sessionMode": "continuous"
        }))
        .unwrap();
        assert_eq!(input.session_mode, SessionMode::Continuous);
        let input: TaskInput = serde_json::from_value(json!({
            "brief": "Check the news",
            "schedule": {"rule": {"kind": "every", "seconds": 300}}
        }))
        .unwrap();
        assert_eq!(input.session_mode, SessionMode::Fresh);
    }
}

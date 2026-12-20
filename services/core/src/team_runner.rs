//! How TaraTeam's scheduler makes a run: a turn in the agent's own chat, made by `tara_chat` exactly as if the
//! member had sent the brief, on their credit. Kept here so `tara-team` does not depend on the chat crate.
use sqlx::PgPool;
use tara_team::{Pending, Runner, Start, TurnState};
use uuid::Uuid;

pub struct ChatRunner {
    db: PgPool,
}

impl ChatRunner {
    pub fn new(db: PgPool) -> Self {
        Self { db }
    }
}

impl Runner for ChatRunner {
    fn start<'a>(&'a self, run: &'a Start) -> Pending<'a, ()> {
        Box::pin(tara_chat::start_turn(
            &self.db,
            run.account,
            run.chat,
            run.turn,
            &run.model,
            &run.text,
            run.max_steps,
        ))
    }

    fn state(&self, account: Uuid, turn: Uuid) -> Pending<'_, TurnState> {
        Box::pin(async move {
            let (status, error) = tara_chat::turn_status(&self.db, account, turn).await?;
            Ok(match status.as_str() {
                "queued" | "running" | "waiting" => TurnState::Active,
                "done" => TurnState::Done,
                "stopped" => TurnState::Failed("Stopped".into()),
                _ => TurnState::Failed(error.unwrap_or_else(|| "The reply failed".into())),
            })
        })
    }
}

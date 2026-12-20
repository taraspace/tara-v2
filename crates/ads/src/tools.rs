//! Tara Ads as app actions and chat tools. Payment details are never here: a creator's profile is saved only by
//! the signed-in screen (`PUT /v1/ads/profile`), so no tool, key or model ever takes or returns them.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Result, bad};
use uuid::Uuid;

use crate::{Ads, Campaign};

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

impl Ads {
    pub fn specs(&self) -> Vec<Spec> {
        let id = json!({"type": "string", "format": "uuid"});
        vec![
            spec(
                "ads_campaigns",
                "campaigns",
                "The person's own ad campaigns with spend, impressions, clicks, actions and what is left of each budget.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "ads_campaign",
                "campaign",
                "One of the person's ad campaigns.",
                json!({"campaignId": id}),
                &["campaignId"],
                false,
            ),
            spec(
                "ads_create_campaign",
                "create_campaign",
                "Run an ad on Tara Ads. The budget is taken from the person's ADDED credit now (free credit cannot be used) and what is not spent is given back when the campaign ends. Pick how it is paid: cpc (per click; bid 10 to 5,000 units), cpm (per 1,000 views; bid 1,000 to 100,000 units) or cpa (per action the person reports after a click, with ads_report_action; bid 100 to 100,000 units). Units: 1,000 = $1. Asks first, naming the budget. Ads are labelled Ad and the link must be https on a public site.",
                json!({
                    "name": {"type": "string", "description": "A private name, up to 100 characters."},
                    "title": {"type": "string", "description": "Headline, up to 60 characters."},
                    "body": {"type": "string", "description": "Text, up to 200 characters."},
                    "url": {"type": "string", "description": "Where a click goes: https, a public website."},
                    "model": {"type": "string", "enum": ["cpc", "cpm", "cpa"]},
                    "bid": {"type": "integer", "description": "Units per click, per 1,000 views or per action."},
                    "budget": {"type": "integer", "description": "Units to spend at most, 5,000 to 1,000,000."}
                }),
                &["name", "title", "body", "url", "model", "bid", "budget"],
                true,
            ),
            spec(
                "ads_pause",
                "pause",
                "Pause a running campaign (nothing is shown or charged until it is resumed).",
                json!({"campaignId": id}),
                &["campaignId"],
                false,
            ),
            spec(
                "ads_resume",
                "resume",
                "Resume a paused campaign.",
                json!({"campaignId": id}),
                &["campaignId"],
                false,
            ),
            spec(
                "ads_end",
                "end",
                "End a campaign for good and give back the budget not spent, as added credit. Asks first.",
                json!({"campaignId": id}),
                &["campaignId"],
                true,
            ),
            spec(
                "ads_report_action",
                "report_action",
                "For a cpa campaign: say that a clicked ad led to an action (a sign-up, a sale). Needs the click's id (the impression id the business was given); it counts once and charges the campaign's bid. Asks first because it spends.",
                json!({"clickId": id}),
                &["clickId"],
                true,
            ),
            spec(
                "ads_creator",
                "creator",
                "The person's creator earnings from ads shown on their placement: earned, available, held, paid, whether their payment profile is approved, and their payouts. Never shows payment details.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "ads_request_payout",
                "request_payout",
                "Ask staff to pay out earnings (10,000 to 500,000 units). Needs an approved payment profile, which the person adds in the Tara Ads screen. Staff pay it off-site. Asks first, naming the amount.",
                json!({"amount": {"type": "integer", "description": "Units to pay out."}}),
                &["amount"],
                true,
            ),
        ]
    }

    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value> {
        Ok(match name {
            "ads_campaigns" => self.campaigns(account).await?,
            "ads_campaign" => self.campaign(account, parse::<Id>(arguments)?.campaign_id).await?,
            "ads_create_campaign" => {
                let i: Create = parse(arguments)?;
                self.create_campaign(
                    account,
                    Campaign {
                        name: &i.name,
                        title: &i.title,
                        body: &i.body,
                        url: &i.url,
                        model: &i.model,
                        bid: i.bid,
                        budget: i.budget,
                    },
                    once,
                )
                .await?
            }
            "ads_pause" => self.set_paused(account, parse::<Id>(arguments)?.campaign_id, true).await?,
            "ads_resume" => self.set_paused(account, parse::<Id>(arguments)?.campaign_id, false).await?,
            "ads_end" => self.end_campaign(account, parse::<Id>(arguments)?.campaign_id).await?,
            "ads_report_action" => self.report_action(account, parse::<Click>(arguments)?.click_id).await?,
            "ads_creator" => self.creator(account).await?,
            "ads_request_payout" => self.request_payout(account, parse::<Payout>(arguments)?.amount, once).await?,
            other => return Err(bad(&format!("Tara Ads has no action {other}"))),
        })
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Id {
    campaign_id: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Click {
    click_id: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Payout {
    amount: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Create {
    name: String,
    title: String,
    body: String,
    url: String,
    model: String,
    bid: i64,
    budget: i64,
}

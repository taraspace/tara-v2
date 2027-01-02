//! The Distributor app's actions, at `/v1/apps/distributor`. Members apply and redeem vouchers; distributors buy
//! stock and pass it on. Everything that moves stock or shares details with staff needs the person's yes.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, parse};
use uuid::Uuid;

use crate::Distributors;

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

impl Distributors {
    pub fn specs(&self) -> Vec<Spec> {
        let units = |what: &str| json!({"type": "integer", "minimum": 1, "description": format!("{what}, in units: 1000 = $1.")});
        let id = json!({"type": "string", "format": "uuid"});
        let note = json!({"type": "string", "maxLength": 100});
        vec![
            spec(
                "distributor_status",
                "status",
                "Whether the person is a distributor (discount, stock, purchases waiting) or has applied to be one.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "apply_distributor",
                "apply",
                "Apply to resell Tara credit. Tara's team reads it and decides; the contact is shared with them.",
                json!({
                    "name": {"type": "string", "maxLength": 100, "description": "Your or your business's name."},
                    "contact": {"type": "string", "maxLength": 200, "description": "Phone, Telegram or another way to reach you."},
                    "business": {"type": "string", "maxLength": 1000, "description": "Who you sell to and how."},
                    "volume": {"type": "string", "maxLength": 200, "description": "How much you expect to sell a month."},
                }),
                &["name", "contact", "business"],
                true,
            ),
            spec(
                "withdraw_distributor_application",
                "withdraw",
                "Take back an application still waiting.",
                json!({}),
                &[],
                true,
            ),
            spec(
                "quote_stock",
                "quote",
                "What a distributor pays for an amount of stock at their discount.",
                json!({"amount": units("Stock")}),
                &["amount"],
                false,
            ),
            spec(
                "buy_stock",
                "buy",
                "Ask for stock after paying off-site. Name how and the payment's reference; Tara's team adds the stock once they see it.",
                json!({
                    "amount": units("Stock, $1 to $100,000"),
                    "method": {"type": "string", "maxLength": 50, "description": "How it was paid, such as a bank or wallet name."},
                    "reference": {"type": "string", "maxLength": 200, "description": "The payment's transaction or reference number."},
                }),
                &["amount", "method", "reference"],
                true,
            ),
            spec(
                "cancel_stock_purchase",
                "cancel_purchase",
                "Cancel a stock purchase still waiting.",
                json!({"purchaseId": id}),
                &["purchaseId"],
                true,
            ),
            spec(
                "send_credit",
                "send",
                "Give stock to a member as credit, by their profile handle. They need a listed profile.",
                json!({"handle": {"type": "string", "maxLength": 31}, "amount": units("Credit"), "note": note}),
                &["handle", "amount"],
                true,
            ),
            spec(
                "make_voucher",
                "make_voucher",
                "Put stock in a one-time voucher code any member can redeem. The code is shown once.",
                json!({"amount": units("Credit"), "note": note}),
                &["amount"],
                true,
            ),
            spec(
                "cancel_voucher",
                "cancel_voucher",
                "Cancel an unused voucher; its amount goes back to stock.",
                json!({"voucherId": id}),
                &["voucherId"],
                true,
            ),
            spec(
                "use_stock",
                "use_stock",
                "Move stock to the distributor's own balance, to spend themselves.",
                json!({"amount": units("Stock")}),
                &["amount"],
                true,
            ),
            spec(
                "distributor_history",
                "history",
                "A distributor's purchases, vouchers, sends and customers.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "redeem_voucher",
                "redeem",
                "Add a voucher's credit to the person's balance. Anyone signed in can redeem one.",
                json!({"code": {"type": "string", "maxLength": 40}}),
                &["code"],
                false,
            ),
        ]
    }

    /// Runs one of `specs`. `once` names the request, so trying again moves nothing twice.
    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value> {
        match name {
            "distributor_status" => self.status(account).await,
            "apply_distributor" => {
                let input: Apply = parse(arguments)?;
                self.apply(account, &input.name, &input.contact, &input.business, &input.volume).await
            }
            "withdraw_distributor_application" => self.withdraw(account).await,
            "quote_stock" => {
                let input: Amount = parse(arguments)?;
                self.quote(account, input.amount).await
            }
            "buy_stock" => {
                let input: Buy = parse(arguments)?;
                self.buy(account, input.amount, &input.method, &input.reference, once).await
            }
            "cancel_stock_purchase" => {
                let input: Purchase = parse(arguments)?;
                self.cancel_purchase(account, input.purchase_id).await
            }
            "send_credit" => {
                let input: Send = parse(arguments)?;
                self.send(account, &input.handle, input.amount, &input.note, once).await
            }
            "make_voucher" => {
                let input: Voucher = parse(arguments)?;
                self.make_voucher(account, input.amount, &input.note, once).await
            }
            "cancel_voucher" => {
                let input: VoucherId = parse(arguments)?;
                self.cancel_voucher(account, input.voucher_id).await
            }
            "use_stock" => {
                let input: Amount = parse(arguments)?;
                self.use_stock(account, input.amount, once).await
            }
            "distributor_history" => self.history(account).await,
            "redeem_voucher" => {
                let input: Redeem = parse(arguments)?;
                self.redeem(account, &input.code).await
            }
            _ => Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Apply {
    name: String,
    contact: String,
    business: String,
    #[serde(default)]
    volume: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Amount {
    amount: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Buy {
    amount: i64,
    method: String,
    reference: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Purchase {
    purchase_id: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Send {
    handle: String,
    amount: i64,
    #[serde(default)]
    note: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Voucher {
    amount: i64,
    #[serde(default)]
    note: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct VoucherId {
    voucher_id: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Redeem {
    code: String,
}

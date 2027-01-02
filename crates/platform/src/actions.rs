//! The features as Orbit apps: each action is one of akmrouter's own handlers, called with the caller's headers so
//! its sign-in and rules hold as they did. Not yet offered to Tara in chat.
use serde_json::{Value, json};
use tara_db::parse;

use crate::*;

pub struct Spec {
    /// The name the core runs it by.
    pub name: &'static str,
    /// Its name in the app's actions.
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
        input_schema: json!({"type": "object", "properties": properties, "required": required}),
        ask_first,
    }
}

fn s() -> Value {
    json!({"type": "string"})
}
fn id() -> Value {
    json!({"type": "string", "description": "Its id"})
}
fn text() -> Value {
    json!({"type": "string", "description": "The text"})
}

pub const APPS: [&str; 7] = ["support", "announcements", "storage", "databases", "runners", "email", "recs"];

impl Platform {
    pub fn specs(&self, app: &str) -> Vec<Spec> {
        match app {
            "support" => vec![
                spec(
                    "support_list",
                    "list",
                    "Your tickets, newest first. Staff can pass scope all to see everyone's.",
                    json!({"scope": {"type": "string", "enum": ["mine", "all"]}}),
                    &[],
                    false,
                ),
                spec(
                    "support_create",
                    "create",
                    "Open a ticket with a first message.",
                    json!({"subject": s(), "body": text()}),
                    &["subject", "body"],
                    true,
                ),
                spec("support_show", "show", "One ticket and its messages.", json!({"id": id()}), &["id"], false),
                spec(
                    "support_reply",
                    "reply",
                    "Write in a ticket. A staff reply marks it answered.",
                    json!({"id": id(), "body": text()}),
                    &["id", "body"],
                    true,
                ),
                spec(
                    "support_status",
                    "set-status",
                    "Close or reopen a ticket.",
                    json!({"id": id(), "status": {"type": "string", "enum": ["open", "closed"]}}),
                    &["id", "status"],
                    true,
                ),
            ],
            "announcements" => vec![
                spec("announcements_list", "list", "What Tara has announced, newest first.", json!({}), &[], false),
                spec(
                    "announcements_create",
                    "create",
                    "Staff: post an announcement.",
                    json!({"kind": {"type": "string", "enum": ["news", "release", "maintenance"]}, "title": s(), "body": text(), "expires_in_days": {"type": "integer"}}),
                    &["title", "body"],
                    true,
                ),
                spec(
                    "announcements_remove",
                    "remove",
                    "Staff: take an announcement down.",
                    json!({"id": id()}),
                    &["id"],
                    true,
                ),
            ],
            "storage" => vec![
                spec("storage_info", "info", "Plans, prices and the S3 endpoint.", json!({}), &[], false),
                spec("storage_list", "list", "Your buckets.", json!({}), &[], false),
                spec(
                    "storage_create",
                    "create",
                    "Buy a private bucket for 30 days, paid from added credit. Shows its secret key once.",
                    json!({"name": s(), "plan": {"type": "string", "enum": ["small", "medium", "large"]}}),
                    &["name", "plan"],
                    true,
                ),
                spec("storage_get", "get", "One bucket.", json!({"id": id()}), &["id"], false),
                spec(
                    "storage_key",
                    "new-key",
                    "Replace the bucket's access key. Shows the new secret once.",
                    json!({"id": id()}),
                    &["id"],
                    true,
                ),
                spec("storage_renew", "renew", "Pay the next 30 days now.", json!({"id": id()}), &["id"], true),
                spec(
                    "storage_auto_renew",
                    "auto-renew",
                    "Turn auto-renew on or off.",
                    json!({"id": id(), "enabled": {"type": "boolean"}}),
                    &["id", "enabled"],
                    true,
                ),
                spec(
                    "storage_remove",
                    "delete",
                    "Delete a bucket and everything in it. Nothing is refunded.",
                    json!({"id": id()}),
                    &["id"],
                    true,
                ),
            ],
            "databases" => vec![
                spec("databases_info", "info", "Sizes and prices.", json!({}), &[], false),
                spec("databases_list", "list", "Your databases.", json!({}), &[], false),
                spec(
                    "databases_create",
                    "create",
                    "Make a Postgres database (Neon), billed for the hours it runs. Shows its connection string once.",
                    json!({"name": s(), "size": s()}),
                    &[],
                    true,
                ),
                spec("databases_get", "get", "One database.", json!({"id": id()}), &["id"], false),
                spec(
                    "databases_reset",
                    "reset-password",
                    "Make a new password. Shows the new connection string once.",
                    json!({"id": id()}),
                    &["id"],
                    true,
                ),
                spec(
                    "databases_remove",
                    "delete",
                    "Delete a database and its data.",
                    json!({"id": id()}),
                    &["id"],
                    true,
                ),
            ],
            "runners" => vec![
                spec(
                    "runners_info",
                    "info",
                    "Machine sizes, prices and whether runners are on.",
                    json!({}),
                    &[],
                    false,
                ),
                spec("runners_install_url", "install-url", "Where to install the GitHub App.", json!({}), &[], false),
                spec(
                    "runners_installations",
                    "installations",
                    "GitHub accounts linked to you.",
                    json!({}),
                    &[],
                    false,
                ),
                spec(
                    "runners_link",
                    "link",
                    "Link a GitHub App installation (from the install redirect).",
                    json!({"installation_id": {"type": "integer"}, "code": s(), "state": s()}),
                    &["installation_id", "code", "state"],
                    true,
                ),
                spec(
                    "runners_unlink",
                    "unlink",
                    "Unlink a GitHub installation.",
                    json!({"id": {"type": "integer"}}),
                    &["id"],
                    true,
                ),
                spec("runners_jobs", "jobs", "Your recent CI jobs and what they cost.", json!({}), &[], false),
                spec(
                    "runners_toggle",
                    "toggle",
                    "Staff: turn runners on or off for everyone.",
                    json!({"enabled": {"type": "boolean"}}),
                    &["enabled"],
                    true,
                ),
            ],
            "email" => vec![
                spec("email_info", "info", "Prices, limits and whether email is on.", json!({}), &[], false),
                spec("email_domains", "domains", "Your sending domains.", json!({}), &[], false),
                spec(
                    "email_domain_add",
                    "add-domain",
                    "Add a domain to send from. Answers with the DNS records to add.",
                    json!({"name": s()}),
                    &["name"],
                    true,
                ),
                spec(
                    "email_domain_get",
                    "domain",
                    "One domain and its DNS records.",
                    json!({"id": id()}),
                    &["id"],
                    false,
                ),
                spec(
                    "email_domain_verify",
                    "verify-domain",
                    "Check the domain's DNS records now.",
                    json!({"id": id()}),
                    &["id"],
                    false,
                ),
                spec(
                    "email_domain_remove",
                    "remove-domain",
                    "Stop sending from a domain.",
                    json!({"id": id()}),
                    &["id"],
                    true,
                ),
                spec(
                    "email_send",
                    "send",
                    "Send an email from a verified domain. Costs credit.",
                    json!({"from": s(), "to": {"type": "array", "items": s()}, "subject": s(), "text": text(), "html": {"type": "string", "description": "HTML body"}}),
                    &["from", "to", "subject"],
                    true,
                ),
                spec("email_list", "sent", "Emails you sent and what happened to them.", json!({}), &[], false),
                spec("email_get", "email", "One sent email.", json!({"id": id()}), &["id"], false),
                spec("email_inbound", "inbox", "Mail received at your domains.", json!({}), &[], false),
                spec("email_webhook", "webhook", "Where delivery events are posted.", json!({}), &[], false),
                spec(
                    "email_webhook_set",
                    "set-webhook",
                    "Set or clear the webhook address.",
                    json!({"url": s()}),
                    &[],
                    true,
                ),
                spec(
                    "email_webhook_rotate",
                    "rotate-webhook-secret",
                    "Make a new webhook signing secret.",
                    json!({}),
                    &[],
                    true,
                ),
                spec("email_webhook_test", "test-webhook", "Post a test event to the webhook.", json!({}), &[], false),
                spec(
                    "email_unsuppress",
                    "unsuppress",
                    "Send to an address again after it bounced or complained.",
                    json!({"email": s()}),
                    &["email"],
                    true,
                ),
                spec(
                    "email_toggle",
                    "toggle",
                    "Staff: turn email on or off for everyone.",
                    json!({"enabled": {"type": "boolean"}}),
                    &["enabled"],
                    true,
                ),
                spec(
                    "email_admin_domains",
                    "all-domains",
                    "Staff: every domain and its state.",
                    json!({}),
                    &[],
                    false,
                ),
                spec(
                    "email_unsuspend",
                    "unsuspend",
                    "Staff: let a suspended domain send again.",
                    json!({"id": id()}),
                    &["id"],
                    true,
                ),
            ],
            "recs" => vec![
                spec(
                    "recs_info",
                    "info",
                    "Prices, your item count and whether recommendations are on.",
                    json!({}),
                    &[],
                    false,
                ),
                spec("recs_items", "items", "Your items.", json!({"limit": {"type": "integer"}}), &[], false),
                spec(
                    "recs_add",
                    "add-items",
                    "Add or replace items (id and text each). Costs credit.",
                    json!({"items": {"type": "array", "items": {"type": "object", "properties": {"id": s(), "text": s(), "metadata": {"type": "object"}}, "required": ["id", "text"]}}}),
                    &["items"],
                    true,
                ),
                spec("recs_delete_item", "delete-item", "Remove one item.", json!({"id": id()}), &["id"], true),
                spec(
                    "recs_events",
                    "add-events",
                    "Record what end users did (view, click, like, purchase).",
                    json!({"events": {"type": "array", "items": {"type": "object", "properties": {"user": s(), "item": s(), "type": {"type": "string", "enum": ["view", "click", "like", "purchase"]}}, "required": ["user", "item", "type"]}}}),
                    &["events"],
                    false,
                ),
                spec(
                    "recs_similar",
                    "similar",
                    "Items like this one.",
                    json!({"item_id": s(), "limit": {"type": "integer"}, "filter": {"type": "object"}}),
                    &["item_id"],
                    false,
                ),
                spec(
                    "recs_search",
                    "search",
                    "Items that match a text query.",
                    json!({"query": s(), "limit": {"type": "integer"}, "filter": {"type": "object"}}),
                    &["query"],
                    false,
                ),
                spec(
                    "recs_for_user",
                    "for-user",
                    "What to show one end user next.",
                    json!({"user": s(), "limit": {"type": "integer"}, "exclude_seen": {"type": "boolean"}, "filter": {"type": "object"}}),
                    &["user"],
                    false,
                ),
                spec(
                    "recs_delete_user",
                    "delete-user",
                    "Forget one end user's events.",
                    json!({"user": s()}),
                    &["user"],
                    true,
                ),
                spec("recs_delete_all", "delete-all", "Remove every item and event.", json!({}), &[], true),
                spec(
                    "recs_toggle",
                    "toggle",
                    "Staff: turn recommendations on or off for everyone.",
                    json!({"enabled": {"type": "boolean"}}),
                    &["enabled"],
                    true,
                ),
            ],
            _ => vec![],
        }
    }

    /// Runs one action as the caller whose headers these are.
    pub async fn run(&self, headers: &HeaderMap, tool: &str, mut args: Value, once: &str) -> Result<Value> {
        let a = || State(self.app.clone());
        let h = || headers.clone();
        let sid = |args: &Value| args["id"].as_str().unwrap_or_default().to_owned();
        let uid = |args: &Value| uuid::Uuid::parse_str(args["id"].as_str().unwrap_or_default()).map_err(|_| bad("id must be a uuid"));
        let Json(value) = match tool {
            "support_list" => support::list(a(), h(), Query(parse(args)?)).await?,
            "support_create" => support::create(a(), h(), Json(parse(args)?)).await?,
            "support_show" => support::show(a(), h(), Path(uid(&args)?)).await?,
            "support_reply" => support::reply(a(), h(), Path(uid(&args)?), Json(parse(without_id(args))?)).await?,
            "support_status" => support::set_status(a(), h(), Path(uid(&args)?), Json(parse(without_id(args))?)).await?,

            "announcements_list" => announcements::list(a(), h()).await?,
            "announcements_create" => announcements::create(a(), h(), Json(parse(args)?)).await?,
            "announcements_remove" => announcements::remove(a(), h(), Path(uid(&args)?)).await?,

            "storage_info" => buckets::info(a(), h()).await?,
            "storage_list" => buckets::dash_list(a(), h()).await?,
            "storage_create" => {
                args["idempotency_key"] = json!(hash(once));
                buckets::dash_create(a(), h(), Json(parse(args)?)).await?
            }
            "storage_get" => buckets::dash_get(a(), h(), Path(sid(&args))).await?,
            "storage_key" => buckets::dash_key(a(), h(), Path(sid(&args))).await?,
            "storage_renew" => buckets::dash_renew(a(), h(), Path(sid(&args))).await?,
            "storage_auto_renew" => buckets::dash_auto_renew(a(), h(), Path(sid(&args)), Json(parse(without_id(args))?)).await?,
            "storage_remove" => buckets::dash_remove(a(), h(), Path(sid(&args))).await?,

            "databases_info" => databases::info(a(), h()).await?,
            "databases_list" => databases::dash_list(a(), h()).await?,
            "databases_create" => databases::dash_create(a(), h(), Json(parse(args)?)).await?,
            "databases_get" => databases::dash_get(a(), h(), Path(sid(&args))).await?,
            "databases_reset" => databases::dash_reset(a(), h(), Path(sid(&args))).await?,
            "databases_remove" => databases::dash_remove(a(), h(), Path(sid(&args))).await?,

            "runners_info" => runners::info(a(), h()).await?,
            "runners_install_url" => runners::install_url(a(), h()).await?,
            "runners_installations" => runners::installations(a(), h()).await?,
            "runners_link" => runners::link(a(), h(), Json(parse(args)?)).await?,
            "runners_unlink" => runners::unlink(a(), h(), Path(args["id"].as_i64().ok_or_else(|| bad("id must be a number"))?)).await?,
            "runners_jobs" => runners::jobs(a(), h()).await?,
            "runners_toggle" => runners::toggle(a(), h(), Json(parse(args)?)).await?,

            "email_info" => emails::info(a(), h()).await?,
            "email_domains" => emails::domains_list::<false>(a(), h()).await?,
            "email_domain_add" => emails::domains_create::<false>(a(), h(), Json(parse(args)?)).await?,
            "email_domain_get" => emails::domains_get::<false>(a(), h(), Path(sid(&args))).await?,
            "email_domain_verify" => emails::domains_verify::<false>(a(), h(), Path(sid(&args))).await?,
            "email_domain_remove" => emails::domains_delete::<false>(a(), h(), Path(sid(&args))).await?,
            "email_send" => emails::emails_send::<false>(a(), h(), Json(parse(args)?)).await?,
            "email_list" => emails::emails_list::<false>(a(), h()).await?,
            "email_get" => emails::emails_get::<false>(a(), h(), Path(sid(&args))).await?,
            "email_inbound" => emails::inbound_list::<false>(a(), h()).await?,
            "email_webhook" => emails::webhook_get(a(), h()).await?,
            "email_webhook_set" => emails::webhook_set(a(), h(), Json(parse(args)?)).await?,
            "email_webhook_rotate" => emails::webhook_rotate(a(), h()).await?,
            "email_webhook_test" => emails::webhook_test(a(), h()).await?,
            "email_unsuppress" => emails::suppression_remove(a(), h(), Json(parse(args)?)).await?,
            "email_toggle" => emails::toggle(a(), h(), Json(parse(args)?)).await?,
            "email_admin_domains" => emails::admin_domains(a(), h()).await?,
            "email_unsuspend" => emails::unsuspend(a(), h(), Path(sid(&args))).await?,

            "recs_info" => recs::info(a(), h()).await?,
            "recs_items" => recs::items_list::<false>(a(), h(), Query(parse(args)?)).await?,
            "recs_add" => recs::items_add::<false>(a(), h(), Json(parse(args)?)).await?,
            "recs_delete_item" => recs::item_delete::<false>(a(), h(), Path(sid(&args))).await?,
            "recs_events" => recs::events_add::<false>(a(), h(), Json(parse(args)?)).await?,
            "recs_similar" => recs::similar::<false>(a(), h(), Json(parse(args)?)).await?,
            "recs_search" => recs::search::<false>(a(), h(), Json(parse(args)?)).await?,
            "recs_for_user" => recs::for_user::<false>(a(), h(), Json(parse(args)?)).await?,
            "recs_delete_user" => recs::user_delete::<false>(a(), h(), Path(args["user"].as_str().unwrap_or_default().to_owned())).await?,
            "recs_delete_all" => recs::delete_all::<false>(a(), h()).await?,
            "recs_toggle" => recs::toggle(a(), h(), Json(parse(args)?)).await?,
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        };
        Ok(value)
    }
}

fn without_id(mut args: Value) -> Value {
    if let Some(object) = args.as_object_mut() {
        object.remove("id");
    }
    args
}

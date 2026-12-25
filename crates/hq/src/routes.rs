//! The HQ routes. Each is listed in `ROUTES` with its permission; the router is built from that list.
use axum::{
    Json, Router,
    extract::{Extension, Path, Query, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{MethodRouter, get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, bad};
use uuid::Uuid;

use crate::{
    Hq,
    access::{self, Permission, Staff},
    audit::{self, Origin},
    staff,
};

mod accounts;
mod ads;
mod announcements;
mod cloud;
mod distributors;
mod gather;
mod models;
mod moderation;
mod polar;
mod promotions;
mod traffic;
mod usage;

#[derive(Clone, Copy)]
pub struct Access {
    pub method: &'static str,
    pub path: &'static str,
    pub permission: Permission,
}

const fn see(path: &'static str, permission: Permission) -> Access {
    Access {
        method: "GET",
        path,
        permission,
    }
}

/// Every change also needs a recent passkey check.
const fn change(path: &'static str, permission: Permission) -> Access {
    Access {
        method: "POST",
        path,
        permission,
    }
}

pub const ROUTES: &[Access] = &[
    see("/hq/me", Permission::SignedIn),
    see("/hq/overview", Permission::SignedIn),
    see("/hq/accounts", Permission::SeeAccounts),
    see("/hq/accounts/{id}", Permission::SeeAccounts),
    change("/hq/accounts/{id}/credit", Permission::AddCredit),
    change("/hq/accounts/{id}/active", Permission::DisableAccounts),
    see("/hq/traffic", Permission::SeeTraffic),
    // Its credit part needs the money log too, and names need accounts; see `usage`.
    see("/hq/usage", Permission::SeeTraffic),
    see("/hq/models", Permission::SeeTraffic),
    // Names who changed a price, so it needs the money log.
    see("/hq/models/history", Permission::SeeMoneyLog),
    see("/hq/gather", Permission::SeeTraffic),
    see("/hq/cloud", Permission::SeeTraffic),
    // Proposes meetings to members now.
    change("/hq/gather/round", Permission::Owner),
    // What people are routed to and charged is the owners' to change.
    change("/hq/models/route", Permission::Owner),
    change("/hq/models/price", Permission::Owner),
    // Which rows are shown depends on the permission held; see `audit_log`.
    see("/hq/audit", Permission::SignedIn),
    see("/hq/announcements", Permission::Announce),
    change("/hq/announcements", Permission::Announce),
    change("/hq/announcements/{id}/end", Permission::Announce),
    see("/hq/moderation", Permission::Moderate),
    change("/hq/moderation/{kind}/{id}/{action}", Permission::Moderate),
    // Who is named needs accounts too; see `distributors`.
    see("/hq/ads", Permission::Ads),
    change("/hq/ads/profiles/{id}", Permission::Ads),
    change("/hq/ads/payouts/{id}", Permission::Ads),
    see("/hq/distributors", Permission::Distributors),
    change("/hq/distributors/applications/{id}", Permission::Distributors),
    change("/hq/distributors/purchases/{id}", Permission::Distributors),
    change("/hq/distributors/{id}", Permission::Distributors),
    see("/hq/promotions", Permission::Promotions),
    // Making credit for every member, so owners only; raising a budget is checked for an owner too.
    change("/hq/promotions", Permission::Owner),
    change("/hq/promotions/{id}", Permission::Promotions),
    // Polar purchases: orders and granted credit, for staff who may read the money log.
    see("/hq/polar", Permission::SeeMoneyLog),
    see("/hq/staff", Permission::ManageStaff),
    change("/hq/staff", Permission::ManageStaff),
    change("/hq/staff/remove", Permission::ManageStaff),
    see("/hq/roles", Permission::ManageStaff),
    change("/hq/roles", Permission::Owner),
];

fn handler(access: &Access) -> MethodRouter<Hq> {
    match (access.method, access.path) {
        ("GET", "/hq/me") => get(me),
        ("GET", "/hq/overview") => get(traffic::overview),
        ("GET", "/hq/accounts") => get(accounts::list),
        ("GET", "/hq/accounts/{id}") => get(accounts::one),
        ("POST", "/hq/accounts/{id}/credit") => post(accounts::add_credit),
        ("POST", "/hq/accounts/{id}/active") => post(accounts::set_active),
        ("GET", "/hq/traffic") => get(traffic::traffic),
        ("GET", "/hq/usage") => get(usage::usage),
        ("GET", "/hq/models") => get(models::list),
        ("GET", "/hq/models/history") => get(models::history),
        ("GET", "/hq/gather") => get(gather::view),
        ("GET", "/hq/cloud") => get(cloud::view),
        ("POST", "/hq/gather/round") => post(gather::run_round),
        ("POST", "/hq/models/route") => post(models::set_route),
        ("POST", "/hq/models/price") => post(models::set_price),
        ("GET", "/hq/audit") => get(audit_log),
        ("GET", "/hq/announcements") => get(announcements::list),
        ("POST", "/hq/announcements") => post(announcements::post),
        ("POST", "/hq/announcements/{id}/end") => post(announcements::end),
        ("GET", "/hq/moderation") => get(moderation::list),
        ("POST", "/hq/moderation/{kind}/{id}/{action}") => post(moderation::act),
        ("GET", "/hq/ads") => get(ads::list),
        ("POST", "/hq/ads/profiles/{id}") => post(ads::profile),
        ("POST", "/hq/ads/payouts/{id}") => post(ads::payout),
        ("GET", "/hq/distributors") => get(distributors::list),
        ("POST", "/hq/distributors/applications/{id}") => post(distributors::application),
        ("POST", "/hq/distributors/purchases/{id}") => post(distributors::purchase),
        ("POST", "/hq/distributors/{id}") => post(distributors::set),
        ("GET", "/hq/promotions") => get(promotions::list),
        ("POST", "/hq/promotions") => post(promotions::create),
        ("POST", "/hq/promotions/{id}") => post(promotions::change),
        ("GET", "/hq/polar") => get(polar::view),
        ("GET", "/hq/staff") => get(staff_list),
        ("POST", "/hq/staff") => post(staff_save),
        ("POST", "/hq/staff/remove") => post(staff_remove),
        ("GET", "/hq/roles") => get(role_list),
        ("POST", "/hq/roles") => post(role_save),
        // A listed route without a handler is a bug, and every test builds the router.
        _ => unreachable!("no handler for {} {}", access.method, access.path),
    }
}

pub fn router(hq: Hq) -> Router {
    let mut router = Router::new().route("/health", get(|| async { Json(json!({ "ok": true })) }));
    for access in ROUTES {
        let guarded = handler(access).route_layer(middleware::from_fn_with_state((hq.clone(), *access), guard));
        router = router.route(access.path, guarded.with_state(hq.clone()));
    }
    router.layer(middleware::map_response(|mut response: Response| async {
        let headers = response.headers_mut();
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
        response
    }))
}

fn text(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .filter(|value| !value.is_empty() && value.len() <= 128)
        .map(str::to_string)
}

fn refused() -> Response {
    Error(StatusCode::FORBIDDEN, "You are not allowed to do this".into()).into_response()
}

/// Signed in to HQ, allowed to do this, and for a change: from HQ's own page, with a recent passkey check.
async fn guard(State((hq, access)): State<(Hq, Access)>, mut request: Request, next: Next) -> Response {
    let staff = match access::staff(&hq.db, request.headers()).await {
        Ok(staff) => staff,
        Err(error) => return error.into_response(),
    };
    let allowed = match access.permission {
        Permission::Owner => staff.owner,
        permission => staff.allows(permission),
    };
    if !allowed {
        tracing::warn!(path = access.path, "HQ request refused");
        return refused();
    }
    if request.method() != Method::GET && request.method() != Method::HEAD {
        // The browser sends the cookie on its own, so a change must come from HQ's own pages.
        if request.headers().get(header::ORIGIN).and_then(|value| value.to_str().ok()) != Some(hq.origin.as_str()) {
            return refused();
        }
        if !staff.fresh {
            let body = json!({ "error": { "message": "Confirm with your passkey to continue", "type": "confirm_passkey", "code": 403 } });
            return (StatusCode::FORBIDDEN, Json(body)).into_response();
        }
    }
    let origin = Origin {
        request_id: text(request.headers(), "x-request-id"),
        address: hq.address_header.as_deref().and_then(|name| text(request.headers(), name)),
    };
    request.extensions_mut().insert(staff);
    request.extensions_mut().insert(origin);
    next.run(request).await
}

/// A written reason, kept in the audit log.
fn reason(input: &str) -> Result<&str> {
    let reason = input.trim();
    if !(5..=500).contains(&reason.chars().count()) {
        return Err(bad("Write a reason of 5 to 500 characters"));
    }
    Ok(reason)
}

async fn me(Extension(staff): Extension<Staff>) -> Json<Value> {
    let permissions: Vec<&str> = Permission::GRANTABLE.iter().filter(|p| staff.allows(**p)).map(|p| p.key()).collect();
    Json(json!({
        "id": staff.user_id, "email": staff.email, "owner": staff.owner, "title": staff.title(),
        "permissions": permissions, "fresh": staff.fresh,
    }))
}

#[derive(Deserialize)]
struct Page {
    before: Option<i64>,
}

async fn audit_log(State(hq): State<Hq>, Extension(staff): Extension<Staff>, Query(page): Query<Page>) -> Result<Json<Value>> {
    let category = if staff.allows(Permission::SeeAuditLog) {
        None
    } else if staff.allows(Permission::SeeMoneyLog) {
        Some("money")
    } else {
        return Err(Error(StatusCode::FORBIDDEN, "You are not allowed to do this".into()));
    };
    Ok(Json(audit::list(&hq.db, category, page.before).await?))
}

async fn staff_list(State(hq): State<Hq>) -> Result<Json<Value>> {
    Ok(Json(staff::list(&hq.db).await?))
}

#[derive(Deserialize)]
struct StaffInput {
    email: String,
    #[serde(default)]
    owner: bool,
    #[serde(default)]
    roles: Vec<Uuid>,
    #[serde(default)]
    new_link: bool,
    reason: String,
}

async fn staff_save(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    Json(input): Json<StaffInput>,
) -> Result<Json<Value>> {
    let saving = staff::Saving {
        email: &input.email,
        owner: input.owner,
        roles: input.roles,
        new_link: input.new_link,
        reason: reason(&input.reason)?,
    };
    let invite = staff::save(&hq.db, &hq.origin, &by, &origin, saving).await?;
    let emailed = match (&hq.mail, &invite) {
        (Some(mail), Some(invite)) => mail.invite(invite).await,
        _ => false,
    };
    Ok(Json(json!({ "invite": invite, "emailed": emailed })))
}

#[derive(Deserialize)]
struct Removal {
    email: String,
    reason: String,
}

async fn staff_remove(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    Json(input): Json<Removal>,
) -> Result<StatusCode> {
    staff::remove(&hq.db, &by, &origin, &input.email, reason(&input.reason)?).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn role_list(State(hq): State<Hq>) -> Result<Json<Value>> {
    Ok(Json(staff::roles(&hq.db).await?))
}

#[derive(Deserialize)]
struct RoleInput {
    id: Option<Uuid>,
    name: String,
    permissions: Vec<String>,
    #[serde(default)]
    archived: bool,
    reason: String,
}

async fn role_save(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    Json(input): Json<RoleInput>,
) -> Result<Json<Value>> {
    let saving = staff::RoleSaving {
        id: input.id,
        name: &input.name,
        permissions: &input.permissions,
        archived: input.archived,
        reason: reason(&input.reason)?,
    };
    let id = staff::save_role(&hq.db, &by, &origin, saving).await?;
    Ok(Json(json!({ "id": id })))
}

/// A path id that is not a UUID is just an account that does not exist.
fn account_id(Path(id): Path<String>) -> Result<Uuid> {
    Uuid::parse_str(&id).map_err(|_| Error(StatusCode::NOT_FOUND, "No such account".into()))
}

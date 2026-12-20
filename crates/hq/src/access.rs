//! Who is calling HQ and what they may do.
use std::collections::BTreeSet;

use axum::http::{HeaderMap, header};
use sqlx::{PgPool, Row};
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

/// A session signed in longer ago than this must confirm with the passkey before changing money or access.
const FRESH_MINUTES: i32 = 15;
/// The auth service ends HQ sessions after this too; checked here so the core does not rely on it.
const SESSION_HOURS: i32 = 8;
/// The cookie the auth service sets for HQ sessions, with and without the prefix it adds on https.
const COOKIES: [&str; 2] = ["__Secure-tara-hq.session_token", "tara-hq.session_token"];

/// What a route needs. A role is made of the ones in `GRANTABLE`; they are fixed here, in code.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Permission {
    /// Any staff member.
    SignedIn,
    /// Owners only. No role can give it.
    Owner,
    SeeAccounts,
    DisableAccounts,
    AddCredit,
    SeeTraffic,
    SeeMoneyLog,
    SeeAuditLog,
    ManageStaff,
    /// Post and end announcements every member sees.
    Announce,
    /// Hide and restore what members posted (reviews, projects), and clear their reports.
    Moderate,
    /// Approve distributors and their stock purchases, and change their discount.
    Distributors,
    /// Pause, end and extend promotions (credit every member may claim). Making one, or raising its budget, is
    /// for owners.
    Promotions,
    /// Check creators' payment profiles and pay their payouts off-site (Tara Ads).
    Ads,
}

impl Permission {
    pub const GRANTABLE: [Permission; 12] = [
        Permission::SeeAccounts,
        Permission::DisableAccounts,
        Permission::AddCredit,
        Permission::SeeTraffic,
        Permission::SeeMoneyLog,
        Permission::SeeAuditLog,
        Permission::ManageStaff,
        Permission::Announce,
        Permission::Moderate,
        Permission::Distributors,
        Permission::Promotions,
        Permission::Ads,
    ];

    pub fn key(self) -> &'static str {
        match self {
            Permission::SignedIn => "signed_in",
            Permission::Owner => "owner",
            Permission::SeeAccounts => "accounts.see",
            Permission::DisableAccounts => "accounts.disable",
            Permission::AddCredit => "credit.add",
            Permission::SeeTraffic => "traffic.see",
            Permission::SeeMoneyLog => "audit.money",
            Permission::SeeAuditLog => "audit.all",
            Permission::ManageStaff => "staff.manage",
            Permission::Announce => "announce",
            Permission::Moderate => "content.moderate",
            Permission::Distributors => "distributors.manage",
            Permission::Promotions => "promotions.manage",
            Permission::Ads => "ads.manage",
        }
    }

    /// Only a permission a role may hold. Anything else is no permission at all.
    pub fn parse(key: &str) -> Option<Permission> {
        Permission::GRANTABLE.into_iter().find(|permission| permission.key() == key)
    }

    /// Shown beside the switch.
    pub fn label(self) -> &'static str {
        match self {
            Permission::SignedIn => "Sign in",
            Permission::Owner => "Owner",
            Permission::SeeAccounts => "See accounts",
            Permission::DisableAccounts => "Turn accounts off and on",
            Permission::AddCredit => "Add paid credit",
            Permission::SeeTraffic => "See traffic and errors",
            Permission::SeeMoneyLog => "Read the money log",
            Permission::SeeAuditLog => "Read the whole log",
            Permission::ManageStaff => "Invite and remove staff",
            Permission::Announce => "Post announcements to every member",
            Permission::Moderate => "Hide and restore what members posted",
            Permission::Distributors => "Approve distributors and their stock",
            Permission::Promotions => "Pause, end and extend promotions",
            Permission::Ads => "Check creator payment profiles and pay payouts",
        }
    }

    /// Moves money or controls who gets in.
    pub fn sensitive(self) -> bool {
        matches!(
            self,
            Permission::DisableAccounts | Permission::AddCredit | Permission::ManageStaff | Permission::Distributors | Permission::Promotions | Permission::Ads
        )
    }
}

#[derive(Clone, Debug)]
pub struct Staff {
    pub user_id: Uuid,
    pub email: String,
    pub owner: bool,
    /// Role names, for the screen and the audit log.
    pub roles: Vec<String>,
    pub permissions: BTreeSet<Permission>,
    /// Signed in recently enough to change money or access.
    pub fresh: bool,
}

impl Staff {
    pub fn allows(&self, permission: Permission) -> bool {
        self.owner || permission == Permission::SignedIn || self.permissions.contains(&permission)
    }

    /// Nobody may give, change or take away more than they hold themselves.
    pub fn covers(&self, owner: bool, permissions: &BTreeSet<Permission>) -> bool {
        self.owner || (!owner && permissions.is_subset(&self.permissions))
    }

    pub fn title(&self) -> String {
        if self.owner { "Owner".into() } else { self.roles.join(", ") }
    }
}

fn signed_out() -> Error {
    Error(StatusCode::UNAUTHORIZED, "Sign in to HQ".into())
}

/// The session token from the HQ cookie. The cookie is `token.signature`, URL-encoded.
fn session_token(headers: &HeaderMap) -> Option<&str> {
    let cookies: Vec<(&str, &str)> = headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .collect();
    COOKIES
        .iter()
        .find_map(|name| cookies.iter().find(|(key, _)| key == name))
        .map(|(_, value)| value.split(['.', '%']).next().unwrap_or(""))
        .filter(|token| !token.is_empty())
}

/// Only an HQ session counts. They live in their own table, so a session from the main site is not found here.
/// Roles are read on every request, so a change or a removal works at once.
pub async fn staff(db: &PgPool, headers: &HeaderMap) -> Result<Staff> {
    let token = session_token(headers).ok_or_else(signed_out)?;
    let session = sqlx::query(
        "SELECT s.user_id, lower(u.email) AS email, s.created_at > now() - make_interval(mins => $2) AS fresh
         FROM public.hq_session s JOIN public.\"user\" u ON u.id = s.user_id
         WHERE s.token = $1 AND s.expires_at > now() AND s.created_at > now() - make_interval(hours => $3)",
    )
    .bind(token)
    .bind(FRESH_MINUTES)
    .bind(SESSION_HOURS)
    .fetch_optional(db)
    .await?
    .ok_or_else(signed_out)?;
    let user_id: Uuid = session.get("user_id");
    let email: String = session.get("email");
    // The first sign-in ties the staff row to this person; afterwards the same email on another user is refused.
    sqlx::query("UPDATE core.staff SET user_id = $2 WHERE email = $1 AND user_id IS NULL AND active")
        .bind(&email)
        .bind(user_id)
        .execute(db)
        .await?;
    let staff = sqlx::query(
        "SELECT t.owner,
                ARRAY(SELECT r.name FROM core.role r WHERE r.id = ANY(t.roles) AND r.archived_at IS NULL ORDER BY r.name) AS roles,
                ARRAY(SELECT DISTINCT p FROM core.role r, unnest(r.permissions) AS p
                      WHERE r.id = ANY(t.roles) AND r.archived_at IS NULL) AS permissions
         FROM core.staff t JOIN public.hq_session s ON s.token = $3
         WHERE t.email = $1 AND t.user_id = $2 AND t.active AND s.created_at >= t.sessions_after",
    )
    .bind(&email)
    .bind(user_id)
    .bind(token)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| Error(StatusCode::FORBIDDEN, "You do not have access to HQ".into()))?;
    Ok(Staff {
        user_id,
        email,
        owner: staff.get("owner"),
        roles: staff.get("roles"),
        permissions: staff
            .get::<Vec<String>, _>("permissions")
            .iter()
            .filter_map(|key| Permission::parse(key))
            .collect(),
        fresh: session.get("fresh"),
    })
}

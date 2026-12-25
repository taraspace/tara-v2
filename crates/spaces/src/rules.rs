//! Who may do what, and the limits. Pure, so every rule is tested without a server.
use serde::{Deserialize, Serialize};
use tara_db::{Result, bad};
use uuid::Uuid;

pub const MAX_SPACES: i64 = 50;
pub const MAX_FILE: usize = 20 * 1024 * 1024;
pub const MAX_FILES_PER_SPACE: i64 = 5000;
/// Free storage per owner, over all their Spaces, visitors' uploads included. Paid storage is not built.
pub const FREE_BYTES: i64 = 200 * 1024 * 1024;
/// What is really kept, removed files that were not deleted included, may reach this much.
pub const KEPT_BYTES: i64 = 3 * FREE_BYTES;
/// Files deleted in one request.
pub const MAX_DELETE: usize = 100;
pub const MAX_ACTIONS: usize = 6;
pub const MAX_MEMBERS: i64 = 500;

/// Addresses the app or API uses itself.
const RESERVED: [&str; 8] = ["new", "explore", "mine", "inbox", "info", "settings", "admin", "api"];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Door {
    /// The owner only.
    Private,
    /// Anyone with the share link, and invited people.
    Link,
    /// Invited people.
    Members,
    /// Anyone, signed in or not.
    Public,
}

impl Door {
    pub fn as_str(self) -> &'static str {
        match self {
            Door::Private => "private",
            Door::Link => "link",
            Door::Members => "members",
            Door::Public => "public",
        }
    }

    pub fn parse(text: &str) -> Door {
        match text {
            "link" => Door::Link,
            "members" => Door::Members,
            "public" => Door::Public,
            // Anything unexpected is closed.
            _ => Door::Private,
        }
    }
}

/// How one person stands towards one Space.
#[derive(Clone, Copy, Debug, Default)]
pub struct Standing {
    pub signed_in: bool,
    pub owner: bool,
    pub member: bool,
    pub member_uploads: bool,
    /// They came with the current share link.
    pub link: bool,
}

pub fn may_enter(door: Door, who: Standing) -> bool {
    who.owner
        || match door {
            Door::Private => false,
            Door::Link => who.link || who.member,
            Door::Members => who.member,
            Door::Public => true,
        }
}

pub fn may_upload(door: Door, uploads_from: &str, who: Standing) -> bool {
    who.owner || (who.signed_in && uploads_from == "invited" && who.member && who.member_uploads && may_enter(door, who))
}

/// For someone who may already enter. The Space's owner sees all but what was taken back.
pub fn may_see(who: Standing, own_upload: bool, state: &str, audience: &str, removed_by_viewer: bool) -> bool {
    match state {
        "storing" => false,
        // The owner can still reach their own removed files, to restore them.
        "removed" => who.owner && removed_by_viewer && own_upload,
        _ => who.owner || own_upload || (state == "shown" && audience == "everyone"),
    }
}

pub fn text(value: &str, what: &str, max: usize, required: bool) -> Result<String> {
    let value = value.trim();
    if required && value.is_empty() {
        return Err(bad(&format!("{what} is required")));
    }
    if value.chars().count() > max {
        return Err(bad(&format!("{what} is longer than {max} characters")));
    }
    Ok(value.to_owned())
}

/// A file name to show: no folders, no control characters.
pub fn file_name(name: &str) -> Result<String> {
    let name: String = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or_default()
        .chars()
        .filter(|c| !c.is_control())
        .collect();
    text(&name, "A file name", 120, true)
}

pub fn email(value: &str) -> Result<String> {
    let value = value.trim().to_lowercase();
    let shaped = value.split_once('@').is_some_and(|(a, b)| !a.is_empty() && b.contains('.'));
    if !shaped || value.len() > 254 || value.contains(char::is_whitespace) {
        return Err(bad("That is not an email address"));
    }
    Ok(value)
}

pub fn slug(value: &str) -> Result<String> {
    let value = value.trim().to_lowercase();
    let good = (2..=60).contains(&value.len()) && !value.starts_with('-') && value.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if !good || RESERVED.contains(&value.as_str()) {
        return Err(bad("An address is 2 to 60 letters, digits and hyphens, and not a reserved word"));
    }
    Ok(value)
}

/// An address from a name. Names in other scripts give a random one.
pub fn slug_from(name: &str) -> String {
    let plain: String = name.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { ' ' }).collect();
    let joined: String = plain.split_whitespace().collect::<Vec<_>>().join("-").chars().take(48).collect();
    match slug(joined.trim_end_matches('-')) {
        Ok(good) => good,
        Err(_) => format!("space-{}", &Uuid::new_v4().simple().to_string()[..8]),
    }
}

/// A button on a Space's front page. Opening a file is the only kind so far.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Action {
    File {
        label: String,
        #[serde(rename = "fileId")]
        file_id: Uuid,
    },
}

pub fn actions(list: Vec<Action>) -> Result<Vec<Action>> {
    if list.len() > MAX_ACTIONS {
        return Err(bad("A Space has at most 6 quick actions"));
    }
    list.into_iter()
        .map(|Action::File { label, file_id }| {
            Ok(Action::File {
                label: text(&label, "A button label", 40, true)?,
                file_id,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const DOORS: [Door; 4] = [Door::Private, Door::Link, Door::Members, Door::Public];

    #[test]
    fn doors_let_in_only_who_they_name() {
        let nobody = Standing::default();
        let linked = Standing { link: true, ..nobody };
        let member = Standing {
            signed_in: true,
            member: true,
            ..nobody
        };
        let owner = Standing {
            signed_in: true,
            owner: true,
            ..nobody
        };
        let entry = |who| DOORS.map(|door| may_enter(door, who));
        assert_eq!(entry(nobody), [false, false, false, true]);
        assert_eq!(entry(linked), [false, true, false, true]);
        assert_eq!(entry(member), [false, true, true, true]);
        assert_eq!(entry(owner), [true; 4]);
        assert_eq!(Door::parse("anything else"), Door::Private);
    }

    #[test]
    fn only_invited_people_upload_and_only_when_switched_on() {
        let member = Standing {
            signed_in: true,
            member: true,
            member_uploads: true,
            ..Default::default()
        };
        assert!(may_upload(Door::Members, "invited", member));
        assert!(!may_upload(Door::Members, "nobody", member));
        assert!(!may_upload(Door::Private, "invited", member));
        assert!(!may_upload(
            Door::Public,
            "invited",
            Standing {
                member_uploads: false,
                ..member
            }
        ));
        assert!(!may_upload(
            Door::Public,
            "invited",
            Standing {
                signed_in: true,
                ..Default::default()
            }
        ));
        assert!(may_upload(Door::Private, "nobody", Standing { owner: true, ..member }));
    }

    #[test]
    fn a_file_is_seen_by_its_audience() {
        let visitor = Standing::default();
        let owner = Standing { owner: true, ..visitor };
        assert!(may_see(visitor, false, "shown", "everyone", false));
        for (state, audience) in [
            ("shown", "owner"),
            ("waiting", "everyone"),
            ("hidden", "everyone"),
            ("removed", "everyone"),
            ("storing", "everyone"),
        ] {
            assert!(!may_see(visitor, false, state, audience, false), "{state} {audience}");
        }
        assert!(may_see(visitor, true, "waiting", "owner", false));
        assert!(may_see(owner, false, "waiting", "owner", false));
        // What a visitor took back is gone for the owner too.
        assert!(!may_see(owner, false, "removed", "owner", false));
        assert!(may_see(owner, true, "removed", "everyone", true));
    }

    #[test]
    fn addresses() {
        assert_eq!(slug_from("Mi's  Photo Wall!"), "mi-s-photo-wall");
        assert!(slug_from("ဓာတ်ပုံ").starts_with("space-"));
        assert!(slug_from("explore").starts_with("space-"));
        for wrong in ["a", "-ab", "a b", "new", "a_b"] {
            assert!(slug(wrong).is_err(), "{wrong}");
        }
        assert_eq!(file_name("..\\..\\a/b.png").unwrap(), "b.png");
    }
}

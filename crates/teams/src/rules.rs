//! Who may do what in a team. Every other file asks here, so a rule is written once.

use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Owner,
    Admin,
    Member,
}

impl Role {
    pub fn read(text: &str) -> Option<Self> {
        match text {
            "owner" => Some(Self::Owner),
            "admin" => Some(Self::Admin),
            "member" => Some(Self::Member),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Owner => "owner",
            Self::Admin => "admin",
            Self::Member => "member",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Act {
    /// Own sessions, shared notes, the Brain, the member list, adding credit.
    Work,
    /// Invite, cancel an invitation, remove a member (see `may_remove`).
    People,
    /// Limits and controls, everyone's spending, the activity list.
    Control,
    /// Name, colour, roles, closing, handing over.
    Own,
}

pub fn may(role: Role, act: Act) -> bool {
    match act {
        Act::Work => true,
        Act::People | Act::Control => role != Role::Member,
        Act::Own => role == Role::Owner,
    }
}

/// The owner removes anyone else; an admin removes members only. Nobody removes the owner, or themselves (they leave).
pub fn may_remove(who: Role, whom: Role) -> bool {
    match who {
        Role::Owner => whom != Role::Owner,
        Role::Admin => whom == Role::Member,
        Role::Member => false,
    }
}

/// Whose monthly limit a person may set: an admin never their own, another admin's or the owner's.
pub fn may_limit(who: Role, whom: Role) -> bool {
    who == Role::Owner || (who == Role::Admin && whom == Role::Member)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_role_does_its_own_things_only() {
        use Act::*;
        let can = |role| [Work, People, Control, Own].map(|act| may(role, act));
        assert_eq!(can(Role::Owner), [true; 4]);
        assert_eq!(can(Role::Admin), [true, true, true, false]);
        assert_eq!(can(Role::Member), [true, false, false, false]);
    }

    #[test]
    fn nobody_removes_the_owner_and_admins_do_not_remove_each_other() {
        for who in [Role::Owner, Role::Admin, Role::Member] {
            assert!(!may_remove(who, Role::Owner));
        }
        assert!(may_remove(Role::Owner, Role::Admin) && may_remove(Role::Admin, Role::Member));
        assert!(!may_remove(Role::Admin, Role::Admin) && !may_remove(Role::Member, Role::Member));
        assert!(!may_limit(Role::Admin, Role::Admin) && !may_limit(Role::Member, Role::Member));
    }
}

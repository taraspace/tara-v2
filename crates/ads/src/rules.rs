//! What Tara Ads allows and what each event costs. Pure functions, no database: money is whole units
//! (1000 = $1) and prices per event are micro-units (1 unit = 1,000,000), so a price per thousand impressions
//! splits exactly and nothing is floating point.
use tara_db::{Result, bad};

pub const MICRO: i64 = 1_000_000;
/// A campaign's budget, in units: $5 to $1,000.
pub const MIN_BUDGET: i64 = 5_000;
pub const MAX_BUDGET: i64 = 1_000_000;
/// The creator's share of what an event costs, in basis points. Tara keeps the rest.
pub const CREATOR_BPS: i64 = 7_000;
/// The smallest payout, in units ($10), and the most one at a time ($500).
pub const MIN_PAYOUT: i64 = 10_000;
pub const MAX_PAYOUT: i64 = 500_000;
/// Campaigns a person makes in a day, and holds that are not ended.
pub const CAMPAIGNS_PER_DAY: i64 = 20;
pub const OPEN_CAMPAIGNS: i64 = 50;
/// Ads one viewer is shown in a day, and the hours before the same ad is shown to them again.
pub const VIEWS_PER_DAY: i64 = 300;
pub const REPEAT_HOURS: i32 = 1;
/// A click counts only this long after the ad was shown.
pub const CLICK_HOURS: i32 = 24;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Model {
    /// Pay per click.
    Cpc,
    /// Pay per thousand impressions.
    Cpm,
    /// Pay per action the advertiser reports after a click (a sign-up, a sale).
    Cpa,
}

impl Model {
    pub fn parse(text: &str) -> Result<Model> {
        match text {
            "cpc" => Ok(Model::Cpc),
            "cpm" => Ok(Model::Cpm),
            "cpa" => Ok(Model::Cpa),
            _ => Err(bad("model is cpc (per click), cpm (per thousand views) or cpa (per action)")),
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            Model::Cpc => "cpc",
            Model::Cpm => "cpm",
            Model::Cpa => "cpa",
        }
    }

    /// The least a bid may be, in units: per click $0.01, per thousand views $1, per action $0.10.
    pub fn min_bid(self) -> i64 {
        match self {
            Model::Cpc => 10,
            Model::Cpm => 1_000,
            Model::Cpa => 100,
        }
    }

    /// The most a bid may be, in units.
    pub fn max_bid(self) -> i64 {
        match self {
            Model::Cpc => 5_000,
            Model::Cpm => 100_000,
            Model::Cpa => 100_000,
        }
    }
}

/// A bid in units, checked against the model's range, as micro-units.
pub fn bid_micro(model: Model, bid: i64) -> Result<i64> {
    if bid < model.min_bid() || bid > model.max_bid() {
        return Err(bad(&format!(
            "A {} bid is {} to {} units (1000 = $1)",
            model.key(),
            model.min_bid(),
            model.max_bid()
        )));
    }
    Ok(bid * MICRO)
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Event {
    Impression,
    Click,
    Action,
}

/// What one event costs the advertiser, in micro-units: only the event the model pays for costs anything.
pub fn cost(model: Model, bid_micro: i64, event: Event) -> i64 {
    match (model, event) {
        (Model::Cpm, Event::Impression) => bid_micro / 1000,
        (Model::Cpc, Event::Click) => bid_micro,
        (Model::Cpa, Event::Action) => bid_micro,
        _ => 0,
    }
}

/// The creator's part of `cost`, rounded down.
pub fn creator_share(cost: i64) -> i64 {
    cost * CREATOR_BPS / 10_000
}

/// How the choice between campaigns is made: the expected price of one impression, in micro-units per thousand.
/// A click is taken as 2 in 100 impressions and an action as 1 in 20 clicks; these are starting guesses, not
/// measured numbers.
pub fn ecpm(model: Model, bid_micro: i64) -> i64 {
    match model {
        Model::Cpm => bid_micro,
        Model::Cpc => bid_micro * 20,
        Model::Cpa => bid_micro,
    }
}

/// Units of a budget not yet spent (rounded down), given what was spent in micro-units.
pub fn remaining_units(budget: i64, spent_micro: i64) -> i64 {
    ((budget * MICRO - spent_micro) / MICRO).max(0)
}

/// Whole units a creator may ask for, from micro-units earned, held and paid.
pub fn available_units(earned: i64, held: i64, paid: i64) -> i64 {
    ((earned - held - paid) / MICRO).max(0)
}

/// Words for an ad: single line, no control characters.
pub fn line(value: &str, name: &str, min: usize, max: usize) -> Result<String> {
    let value = value.trim();
    let count = value.chars().count();
    if count < min || count > max {
        return Err(bad(&format!("{name} must be {min} to {max} characters")));
    }
    if value.chars().any(char::is_control) {
        return Err(bad(&format!("{name} has characters that cannot be shown")));
    }
    Ok(value.to_string())
}

/// An ad's address: https, a public-looking name (a dot, not an IP), no login, no port, no spaces.
pub fn address(value: &str) -> Result<String> {
    let value = value.trim();
    let rest = value.strip_prefix("https://").ok_or_else(|| bad("The link must start with https://"))?;
    if value.len() > 500 || value.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(bad("The link is not a valid address"));
    }
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let labels: Vec<&str> = host.split('.').collect();
    let name_ok = labels.len() >= 2
        && labels
            .iter()
            .all(|l| !l.is_empty() && l.len() <= 63 && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
        && labels.last().is_some_and(|l| l.bytes().any(|b| b.is_ascii_alphabetic()));
    let local = host.ends_with(".local") || host.ends_with(".internal") || host.ends_with(".localhost") || host == "localhost";
    if !name_ok || local {
        return Err(bad("The link must go to a public website (no IP address, port or login)"));
    }
    Ok(value.to_string())
}

/// Method and holder for a payout profile.
pub fn profile(method: &str, holder: &str, details: &str) -> Result<(String, String, String)> {
    Ok((
        line(method, "Method", 2, 50)?,
        line(holder, "Account holder", 2, 100)?,
        line(details, "Account details", 4, 300)?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn models_cost_only_their_own_event() {
        let cpm = 2_000 * MICRO;
        assert_eq!(cost(Model::Cpm, cpm, Event::Impression), 2 * MICRO);
        assert_eq!(cost(Model::Cpm, cpm, Event::Click), 0);
        // A thousand impressions cost exactly the bid.
        assert_eq!(cost(Model::Cpm, cpm, Event::Impression) * 1000, cpm);
        let cpc = 50 * MICRO;
        assert_eq!(cost(Model::Cpc, cpc, Event::Impression), 0);
        assert_eq!(cost(Model::Cpc, cpc, Event::Click), cpc);
        assert_eq!(cost(Model::Cpa, cpc, Event::Click), 0);
        assert_eq!(cost(Model::Cpa, cpc, Event::Action), cpc);
    }

    #[test]
    fn creator_share_never_exceeds_cost() {
        for c in [0, 1, 999, 1_000_000, 123_456_789] {
            assert!(creator_share(c) <= c);
        }
        assert_eq!(creator_share(10_000), 7_000);
    }

    #[test]
    fn bids_are_ranged() {
        assert!(bid_micro(Model::Cpc, 9).is_err());
        assert!(bid_micro(Model::Cpc, 5_001).is_err());
        assert_eq!(bid_micro(Model::Cpc, 10).unwrap(), 10 * MICRO);
        assert!(bid_micro(Model::Cpm, 999).is_err());
        assert!(bid_micro(Model::Cpa, 100).is_ok());
        assert!(Model::parse("cpl").is_err());
    }

    #[test]
    fn ranking_prefers_higher_expected_price() {
        // 50 units a click at 2% is 1,000 units per thousand views: below a 2,000-unit CPM.
        assert!(ecpm(Model::Cpm, 2_000 * MICRO) > ecpm(Model::Cpc, 50 * MICRO));
        assert!(ecpm(Model::Cpc, 100 * MICRO) > ecpm(Model::Cpc, 50 * MICRO));
    }

    #[test]
    fn remaining_and_available_round_down() {
        assert_eq!(remaining_units(5_000, 0), 5_000);
        assert_eq!(remaining_units(5_000, 4_999_999_999), 0);
        assert_eq!(remaining_units(5_000, 1_500_000), 4_998);
        assert_eq!(available_units(10_500_000, 0, 0), 10);
        assert_eq!(available_units(10_500_000, 5_000_000, 5_000_000), 0);
    }

    #[test]
    fn addresses_must_be_public_https() {
        assert!(address("https://example.com/shop?x=1").is_ok());
        for bad in [
            "http://example.com",
            "https://127.0.0.1/",
            "https://localhost/",
            "https://user@example.com/",
            "https://example.com:8080/",
            "https://example",
            "https://a b.com",
            "javascript:alert(1)",
        ] {
            assert!(address(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn text_is_one_clean_line() {
        assert!(line("  hi  ", "x", 1, 5).unwrap() == "hi");
        assert!(line("a\nb", "x", 1, 5).is_err());
        assert!(line("", "x", 1, 5).is_err());
    }
}

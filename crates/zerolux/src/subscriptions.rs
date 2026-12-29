//! What a person's harness subscriptions have left: one entry per account, the plan's usage
//! rows as its provider gives them, extra usage, credit and earned resets. Read from the
//! harnesses ZeroLux already runs: Codex's app-server for a ChatGPT plan, a running Claude Code
//! session for a Claude plan. Kept in memory only: what the providers say now is the truth.

use serde::Serialize;
use serde_json::Value;

/// A plan's usage row.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Limit {
    /// `session`, `weekly_all` or `weekly_scoped` (a model's or a bucket's own week).
    pub kind: String,
    /// `session` or `weekly`: rows show grouped under it, in order.
    pub group: String,
    /// The model or bucket a scoped row is for.
    pub label: Option<String>,
    /// Share of the window used, 0-100.
    pub percent: f64,
    /// When the window starts again, in milliseconds.
    pub resets_at: Option<i64>,
    /// The provider's reading of the row (`normal`, `warning`, `critical`), when it gives one.
    pub severity: Option<String>,
    /// The provider's headline row, when it picks one.
    pub active: Option<bool>,
    /// How long its window is, when the provider says.
    pub window_minutes: Option<i64>,
    /// For a model counted in the week too, the most of the week's limit it may take.
    pub of_week: Option<f64>,
    /// What took it, by the provider's products, as shares of the limit.
    pub parts: Option<Vec<Part>>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Part {
    pub id: String,
    pub name: String,
    pub percent: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ExtraUsage {
    pub enabled: bool,
    /// Spent this month, in minor units of `currency`.
    pub used: Option<f64>,
    pub limit: Option<f64>,
    pub currency: Option<String>,
    pub percent: Option<f64>,
    /// What is left of the credits bought, in minor units of `currency`.
    pub balance: Option<f64>,
}

/// What one asks of a plan only to look closer: it takes longer to read than its limits.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Details {
    pub drivers: Option<Drivers>,
    pub activity: Option<Activity>,
}

/// What used a Claude plan from this computer's sessions, as Claude Code counts it: about, and
/// overlapping.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Drivers {
    pub day: Driven,
    pub week: Driven,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Driven {
    /// How the work was done: `long_context`, `subagent_heavy`, `high_parallel`…
    pub habits: Vec<Habit>,
    pub items: Vec<DrivenBy>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Habit {
    pub id: String,
    pub percent: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DrivenBy {
    /// `agent`, `skill`, `plugin` or `mcp_server`.
    pub kind: &'static str,
    pub name: String,
    pub percent: f64,
}

/// A plan's tokens by day, as its provider counts them.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Activity {
    pub days: Vec<Day>,
    pub peak: Option<i64>,
    pub streak: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Day {
    pub date: String,
    pub tokens: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Credits {
    pub balance: Option<String>,
    pub unlimited: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ResetCredit {
    pub id: String,
    /// What it resets, as the provider says: `codex_rate_limits`.
    pub kind: Option<String>,
    pub title: Option<String>,
    pub description: Option<String>,
    pub expires_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Resets {
    pub available: i64,
    pub credits: Vec<ResetCredit>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Subscription {
    /// `<provider>:<account>`.
    pub id: String,
    /// `claude` or `chatgpt`.
    pub provider: String,
    /// The provider's plan: `max`, `pro`, `plus`…
    pub plan: Option<String>,
    /// The plan as its provider names it to people (`Pro 100`, `Ultra`), when that is not
    /// its id.
    pub plan_name: Option<String>,
    pub account: Option<String>,
    /// Whether the plan can be used now; unknown when the provider does not say.
    pub allowed: Option<bool>,
    pub limits: Vec<Limit>,
    pub extra_usage: Option<ExtraUsage>,
    pub credits: Option<Credits>,
    pub resets: Option<Resets>,
    pub updated_at: i64,
    /// Why it could not be read this time; what was read before stays.
    pub error: Option<String>,
}

fn text(value: &Value) -> Option<String> {
    value
        .as_str()
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

/// Seconds since the epoch, as milliseconds.
fn seconds(value: &Value) -> Option<i64> {
    value.as_i64().map(|seconds| seconds * 1000)
}

fn iso(value: &Value) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(value.as_str()?)
        .ok()
        .map(|at| at.timestamp_millis())
}

/// A ChatGPT plan as Codex itself names it to people, from its plan type: the labels of
/// `codex-rs/tui/src/subscription.rs`. None where Codex has no name of its own.
pub fn chatgpt_plan_name(plan: &str) -> Option<&'static str> {
    Some(match plan {
        "free" => "Free",
        "go" => "Go",
        "plus" => "Plus",
        "pro" => "Pro 200",
        "prolite" => "Pro 100",
        "promax" => "Pro 500",
        "team" | "self_serve_business_usage_based" => "Business",
        "self_serve_business_prolite" => "Business Premium",
        "enterprise_cbp_automation" => "Enterprise (Automation)",
        "business" | "enterprise" | "ent26" | "enterprise_cbp_usage_based" => "Enterprise",
        "edu" => "Edu",
        "edu_plus" => "Edu Plus",
        "edu_pro" => "Edu Pro",
        _ => return None,
    })
}

/// A Claude plan as Claude Code names it to people. Its usage keeps the plan's id (`max`
/// for Ultra too); the account's own line carries the name, as `Claude Ultra`. None when it
/// says no more than the id.
pub fn claude_plan_name(account: &Value, plan: Option<&str>) -> Option<String> {
    let said = account["subscriptionType"].as_str()?.trim();
    let name = said.strip_prefix("Claude ").unwrap_or(said).trim();
    (!name.is_empty() && plan.is_none_or(|plan| !name.eq_ignore_ascii_case(plan)))
        .then(|| name.to_owned())
}

/// A ChatGPT plan from Codex's `account/read` and `account/rateLimits/read`; none for an API
/// key or no account.
pub fn from_codex(account: &Value, usage: &Value, now: i64) -> Option<Subscription> {
    let account = &account["account"];
    if account["type"] != "chatgpt" {
        return None;
    }
    let main = &usage["rateLimits"];
    let mut buckets: Vec<&Value> = vec![];
    if let Some(by_id) = usage["rateLimitsByLimitId"].as_object() {
        // The main bucket first, then the others in the order they came.
        let mut others: Vec<(&String, &Value)> = by_id.iter().collect();
        others.sort_by_key(|(id, _)| *id != "codex");
        buckets.extend(others.into_iter().map(|(_, bucket)| bucket));
    }
    if buckets.is_empty() && main.is_object() {
        buckets.push(main);
    }
    let mut limits = vec![];
    for bucket in &buckets {
        let scoped = bucket["limitId"].as_str().is_some_and(|id| id != "codex");
        let label = scoped
            .then(|| text(&bucket["limitName"]).or_else(|| text(&bucket["limitId"])))
            .flatten();
        for window in [&bucket["primary"], &bucket["secondary"]] {
            let Some(percent) = window["usedPercent"].as_f64() else {
                continue;
            };
            let window_minutes = window["windowDurationMins"].as_i64();
            let weekly = window_minutes.is_some_and(|minutes| minutes > 24 * 60);
            limits.push(Limit {
                kind: match (weekly, scoped) {
                    (false, _) => "session",
                    (true, false) => "weekly_all",
                    (true, true) => "weekly_scoped",
                }
                .into(),
                group: if weekly { "weekly" } else { "session" }.into(),
                label: label.clone(),
                percent,
                resets_at: seconds(&window["resetsAt"]),
                severity: None,
                active: None,
                window_minutes,
                of_week: None,
                parts: None,
            });
        }
    }
    let credits = &main["credits"];
    let resets = &usage["rateLimitResetCredits"];
    let email = text(&account["email"]);
    let plan = text(&main["planType"]).or_else(|| text(&account["planType"]));
    // A plan without credit has none to show: Codex says so itself.
    let unlimited = credits["unlimited"].as_bool().unwrap_or(false);
    let has_credits = unlimited || credits["hasCredits"].as_bool().unwrap_or(false);
    Some(Subscription {
        id: format!(
            "chatgpt:{}",
            text(&usage["accountId"])
                .or_else(|| email.clone())
                .unwrap_or_else(|| "account".into())
        ),
        provider: "chatgpt".into(),
        plan_name: plan
            .as_deref()
            .and_then(chatgpt_plan_name)
            .map(str::to_owned),
        plan,
        account: email,
        allowed: usage["ordinaryUsageAllowed"].as_bool(),
        limits,
        extra_usage: None,
        credits: has_credits.then(|| Credits {
            balance: text(&credits["balance"]),
            unlimited,
        }),
        resets: resets.is_object().then(|| Resets {
            available: resets["availableCount"].as_i64().unwrap_or(0),
            credits: resets["credits"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|credit| credit["status"] == "available")
                .filter_map(|credit| {
                    Some(ResetCredit {
                        id: text(&credit["id"])?,
                        kind: match credit["resetType"].as_str() {
                            Some("codexRateLimits") => Some("codex_rate_limits".into()),
                            _ => None,
                        },
                        title: text(&credit["title"]),
                        description: text(&credit["description"]),
                        expires_at: seconds(&credit["expiresAt"]),
                    })
                })
                .collect(),
        }),
        updated_at: now,
        error: None,
    })
}

/// A Claude plan from a Claude Code session: its `accountInfo()`, its plan usage
/// (`get_usage`), and the last rate-limit event it heard. None for an API key or a cloud
/// provider, where plan limits do not apply.
pub fn from_claude(
    account: &Value,
    usage: &Value,
    event: &Value,
    now: i64,
) -> Option<Subscription> {
    let first_party = account["apiProvider"]
        .as_str()
        .is_none_or(|provider| provider == "firstParty");
    if !first_party || usage["rate_limits_available"] == false {
        return None;
    }
    let windows = &usage["rate_limits"];
    let mut limits = vec![];
    let mut row = |kind: &str, group: &str, label: Option<String>, window: &Value| {
        if let Some(percent) = window["utilization_precise"]
            .as_f64()
            .or_else(|| window["utilization"].as_f64())
        {
            limits.push(Limit {
                kind: kind.into(),
                group: group.into(),
                label,
                percent,
                resets_at: iso(&window["resets_at"]),
                severity: None,
                active: None,
                window_minutes: None,
                of_week: None,
                parts: None,
            });
        }
    };
    // Claude's own rows, when it gives them: each with its reading and the one it puts first.
    let own: Vec<Limit> = windows["limits"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|limit| {
            Some(Limit {
                kind: text(&limit["kind"])?,
                group: text(&limit["group"])?,
                label: text(&limit["scope"]["model"]["display_name"]),
                percent: limit["percent_precise"]
                    .as_f64()
                    .or_else(|| limit["percent"].as_f64())?,
                resets_at: iso(&limit["resets_at"]),
                severity: text(&limit["severity"]),
                active: limit["is_active"].as_bool(),
                window_minutes: None,
                of_week: None,
                parts: None,
            })
        })
        .collect();
    row("session", "session", None, &windows["five_hour"]);
    row("weekly_all", "weekly", None, &windows["seven_day"]);
    match windows["model_scoped"].as_array() {
        Some(models) => {
            for model in models {
                row(
                    "weekly_scoped",
                    "weekly",
                    text(&model["display_name"]),
                    model,
                );
            }
        }
        None => {
            row(
                "weekly_scoped",
                "weekly",
                Some("Opus".into()),
                &windows["seven_day_opus"],
            );
            row(
                "weekly_scoped",
                "weekly",
                Some("Sonnet".into()),
                &windows["seven_day_sonnet"],
            );
        }
    }
    let listed = !own.is_empty();
    if listed {
        limits = own;
    }
    // The week by product, on the row of the whole week.
    let parts: Vec<Part> = windows["seven_day_breakdown"]["rows"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| {
            Some(Part {
                id: text(&row["key"])?,
                name: text(&row["display_name"])?,
                percent: row["percent_of_limit"].as_f64()?,
            })
        })
        .collect();
    if let Some(week) = limits.iter_mut().find(|limit| limit.kind == "weekly_all")
        && !parts.is_empty()
    {
        week.parts = Some(parts);
    }
    // How much of the week a model may take. A share names its row by its place in Claude's
    // own list; without that list, by its place among the models' rows, when there are as many.
    let shares: Vec<&Value> = windows["weekly_scoped_shares"]
        .as_array()
        .into_iter()
        .flatten()
        .collect();
    let scoped: Vec<usize> = (0..limits.len())
        .filter(|at| limits[*at].kind == "weekly_scoped")
        .collect();
    for (nth, share) in shares.iter().enumerate() {
        let at = if listed {
            share["limit_index"].as_u64().map(|at| at as usize)
        } else {
            (shares.len() == scoped.len()).then(|| scoped[nth])
        };
        if let Some(limit) = at
            .filter(|at| scoped.contains(at))
            .map(|at| &mut limits[at])
        {
            limit.of_week = share["allowance_percent_of_weekly"].as_f64();
        }
    }
    let extra = &windows["extra_usage"];
    // What was spent beyond the plan, where Claude says it apart.
    let spend = &windows["spend"];
    let info = &event["rate_limit_info"];
    let email = text(&account["email"]);
    let plan = text(&usage["subscription_type"]);
    Some(Subscription {
        id: format!(
            "claude:{}",
            email
                .clone()
                .or_else(|| text(&account["organization"]))
                .unwrap_or_else(|| "account".into())
        ),
        provider: "claude".into(),
        plan_name: claude_plan_name(account, plan.as_deref()),
        plan: plan.or_else(|| text(&account["subscriptionType"])),
        account: email,
        allowed: info["status"].as_str().map(|status| status != "rejected"),
        limits,
        extra_usage: extra.is_object().then(|| ExtraUsage {
            enabled: extra["is_enabled"].as_bool().unwrap_or(false),
            used: extra["used_credits"]
                .as_f64()
                .or_else(|| spend["used"]["amount_minor"].as_f64()),
            limit: extra["monthly_limit"].as_f64(),
            currency: text(&extra["currency"]).or_else(|| text(&spend["used"]["currency"])),
            percent: extra["utilization"]
                .as_f64()
                .or_else(|| spend["percent"].as_f64()),
            balance: spend["balance"]["amount_minor"].as_f64(),
        }),
        credits: None,
        resets: None,
        updated_at: now,
        error: None,
    })
}

/// What used a Claude plan, from `get_usage` with its scan of this computer's transcripts.
pub fn drivers(usage: &Value) -> Option<Drivers> {
    let driven = |window: &Value| -> Option<Driven> {
        let items = [
            ("agent", "agents"),
            ("skill", "skills"),
            ("plugin", "plugins"),
            ("mcp_server", "mcp_servers"),
        ];
        let mut items: Vec<DrivenBy> = items
            .into_iter()
            .flat_map(|(kind, list)| {
                window[list]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(move |item| {
                        Some(DrivenBy {
                            kind,
                            name: text(&item["name"])?,
                            percent: item["pct"].as_f64()?,
                        })
                    })
            })
            .collect();
        items.sort_by(|a, b| b.percent.total_cmp(&a.percent));
        window.is_object().then(|| Driven {
            habits: window["behaviors"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|habit| {
                    Some(Habit {
                        id: text(&habit["key"])?,
                        percent: habit["pct"].as_f64()?,
                    })
                })
                .collect(),
            items,
        })
    };
    let behaviors = &usage["behaviors"];
    Some(Drivers {
        day: driven(&behaviors["day"])?,
        week: driven(&behaviors["week"])?,
    })
}

/// A ChatGPT plan's tokens by day, from Codex's `account/usage/read`.
pub fn activity(usage: &Value) -> Option<Activity> {
    let mut days: Vec<Day> = usage["dailyUsageBuckets"]
        .as_array()?
        .iter()
        .filter_map(|day| {
            Some(Day {
                date: text(&day["startDate"])?,
                tokens: day["tokens"].as_i64()?,
            })
        })
        .collect();
    days.sort_by(|a, b| a.date.cmp(&b.date));
    let summary = &usage["summary"];
    Some(Activity {
        days,
        peak: summary["peakDailyTokens"].as_i64(),
        streak: summary["currentStreakDays"].as_i64(),
    })
}

/// What redeeming an earned reset did, as Codex says it.
pub fn outcome(codex: &Value) -> String {
    match codex["outcome"].as_str().unwrap_or("unknown") {
        "nothingToReset" => "nothing_to_reset".into(),
        "noCredit" => "no_credit".into(),
        "alreadyRedeemed" => "already_redeemed".into(),
        other => other.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_claude_week_says_what_took_it_and_how_much_of_it_a_model_may_take() {
        let account = json!({"email": "ines@example.com"});
        let breakdown = json!({"rows": [
            {"key": "claude_code", "display_name": "Claude Code", "percent": 80, "percent_of_limit": 32},
            {"key": "chat", "display_name": "Chats", "percent": 20, "percent_of_limit": 8}]});
        let shares = json!([{"limit_index": 2, "used_percent_of_weekly": 9, "allowance_percent_of_weekly": 50}]);
        // Without Claude's own list, a share is of the only model there is.
        let usage = json!({"rate_limits": {
            "seven_day": {"utilization": 40, "utilization_precise": 40.4, "resets_at": null},
            "model_scoped": [{"display_name": "Fable", "utilization": 21, "resets_at": null}],
            "seven_day_breakdown": breakdown, "weekly_scoped_shares": shares,
            "spend": {"balance": {"amount_minor": 1860, "currency": "EUR"}},
            "extra_usage": {"is_enabled": true}}});
        let plan = from_claude(&account, &usage, &json!({}), 5).unwrap();
        let [week, fable] = &plan.limits[..] else {
            panic!("{:?}", plan.limits)
        };
        assert_eq!(week.percent, 40.4);
        let parts: Vec<_> = week
            .parts
            .iter()
            .flatten()
            .map(|part| (part.id.as_str(), part.percent))
            .collect();
        assert_eq!(parts, [("claude_code", 32.0), ("chat", 8.0)]);
        assert_eq!((week.of_week, fable.of_week), (None, Some(50.0)));
        assert_eq!(plan.extra_usage.unwrap().balance, Some(1860.0));
        // In its list, it is of the row it names, and only of a model's.
        let row = |kind: &str| json!({"kind": kind, "group": "weekly", "percent": 1});
        let mut usage = usage;
        usage["rate_limits"]["limits"] = json!([
            row("weekly_all"),
            row("weekly_scoped"),
            row("weekly_scoped")
        ]);
        let plan = from_claude(&account, &usage, &json!({}), 5).unwrap();
        let shares: Vec<_> = plan.limits.iter().map(|limit| limit.of_week).collect();
        assert_eq!(shares, [None, None, Some(50.0)]);
    }

    #[test]
    fn a_chatgpt_plan_shows_each_window_of_each_bucket_its_credit_and_earned_resets() {
        let account =
            json!({"account": {"type": "chatgpt", "email": "ines@example.com", "planType": "pro"}});
        let usage = json!({
            "accountId": "acct-1",
            "ordinaryUsageAllowed": true,
            "rateLimits": {"limitId": "codex", "planType": "pro",
                "primary": {"usedPercent": 42, "windowDurationMins": 300, "resetsAt": 1_800_000_000},
                "secondary": {"usedPercent": 7, "windowDurationMins": 10080, "resetsAt": 1_800_500_000},
                "credits": {"hasCredits": true, "unlimited": false, "balance": "12.50"}},
            "rateLimitsByLimitId": {
                "gpt-5.5-max": {"limitId": "gpt-5.5-max", "limitName": "GPT-5.5 Max",
                    "secondary": {"usedPercent": 90, "windowDurationMins": 10080}},
                "codex": {"limitId": "codex",
                    "primary": {"usedPercent": 42, "windowDurationMins": 300, "resetsAt": 1_800_000_000},
                    "secondary": {"usedPercent": 7, "windowDurationMins": 10080, "resetsAt": 1_800_500_000}}},
            "rateLimitResetCredits": {"availableCount": 2, "credits": [
                {"id": "r1", "status": "available", "grantedAt": 1, "resetType": "codexRateLimits",
                    "title": "Thanks", "expiresAt": 1_900_000_000},
                {"id": "r0", "status": "redeemed", "grantedAt": 1, "resetType": "codexRateLimits"}]}
        });
        let plan = from_codex(&account, &usage, 5).unwrap();
        assert_eq!(plan.id, "chatgpt:acct-1");
        assert_eq!(plan.plan.as_deref(), Some("pro"));
        assert_eq!(plan.plan_name.as_deref(), chatgpt_plan_name("pro"));
        assert_eq!(plan.allowed, Some(true));
        let rows: Vec<(&str, &str, Option<&str>, f64)> = plan
            .limits
            .iter()
            .map(|row| {
                (
                    row.kind.as_str(),
                    row.group.as_str(),
                    row.label.as_deref(),
                    row.percent,
                )
            })
            .collect();
        assert_eq!(
            rows,
            [
                ("session", "session", None, 42.0),
                ("weekly_all", "weekly", None, 7.0),
                ("weekly_scoped", "weekly", Some("GPT-5.5 Max"), 90.0)
            ]
        );
        assert_eq!(plan.limits[0].resets_at, Some(1_800_000_000_000));
        assert_eq!(
            plan.credits.as_ref().unwrap().balance.as_deref(),
            Some("12.50")
        );
        let resets = plan.resets.unwrap();
        assert_eq!(resets.available, 2);
        assert_eq!(resets.credits.len(), 1);
        assert_eq!(resets.credits[0].expires_at, Some(1_900_000_000_000));
        assert_eq!(resets.credits[0].kind.as_deref(), Some("codex_rate_limits"));
    }

    #[test]
    fn a_plan_is_named_as_its_provider_names_it_and_shows_no_credit_it_does_not_have() {
        // Codex's own table: the id of a plan is not what people call it.
        let names: Vec<_> = ["prolite", "pro", "promax", "team"]
            .into_iter()
            .map(chatgpt_plan_name)
            .collect();
        assert!(names.iter().all(Option::is_some));
        assert_eq!(
            names.iter().collect::<std::collections::HashSet<_>>().len(),
            names.len()
        );
        assert_eq!(chatgpt_plan_name("a-plan-codex-has-not-named"), None);
        let account = json!({"account": {"type": "chatgpt", "planType": "prolite"}});
        let usage = json!({"rateLimits": {"limitId": "codex", "planType": "prolite",
            "secondary": {"usedPercent": 11, "windowDurationMins": 10080},
            "credits": {"hasCredits": false, "unlimited": false, "balance": "0"}},
            "rateLimitResetCredits": {"availableCount": 2, "credits": null}});
        let plan = from_codex(&account, &usage, 0).unwrap();
        assert_eq!(plan.plan.as_deref(), Some("prolite"));
        assert_eq!(plan.plan_name.as_deref(), chatgpt_plan_name("prolite"));
        assert_eq!(plan.credits, None);
        // Only how many are known: none to list, all of them to use.
        let resets = plan.resets.unwrap();
        assert_eq!((resets.available, resets.credits.len()), (2, 0));

        // Claude's usage keeps the id; the account's own line carries the name.
        let name = format!("N{}", uuid::Uuid::new_v4().simple());
        let usage = json!({"subscription_type": "max", "rate_limits_available": true,
            "rate_limits": {"seven_day": {"utilization": 26, "resets_at": null}}});
        let named =
            json!({"subscriptionType": format!("Claude {name}"), "apiProvider": "firstParty"});
        let plan = from_claude(&named, &usage, &json!({}), 0).unwrap();
        assert_eq!(plan.plan.as_deref(), Some("max"));
        assert_eq!(plan.plan_name.as_deref(), Some(name.as_str()));
        // An account that says no more than the id names nothing.
        for same in ["max", "Max", "Claude Max"] {
            let account = json!({"subscriptionType": same, "apiProvider": "firstParty"});
            assert_eq!(
                from_claude(&account, &usage, &json!({}), 0)
                    .unwrap()
                    .plan_name,
                None
            );
        }
    }

    #[test]
    fn no_plan_shows_for_an_api_key_or_no_account() {
        let usage = json!({"rateLimits": {}});
        assert!(from_codex(&json!({"account": {"type": "apiKey"}}), &usage, 0).is_none());
        assert!(from_codex(&json!({"account": null}), &usage, 0).is_none());
        let account = json!({"apiProvider": "bedrock"});
        assert!(from_claude(&account, &json!({}), &json!({}), 0).is_none());
        let account = json!({"email": "ines@example.com", "apiProvider": "firstParty"});
        assert!(
            from_claude(
                &account,
                &json!({"rate_limits_available": false}),
                &json!({}),
                0
            )
            .is_none()
        );
    }

    #[test]
    fn a_claude_plan_shows_its_windows_its_models_and_its_extra_usage() {
        let account = json!({"email": "ines@example.com", "subscriptionType": "max", "apiProvider": "firstParty"});
        let usage = json!({
            "subscription_type": "max",
            "rate_limits_available": true,
            "rate_limits": {
                "five_hour": {"utilization": 31.5, "resets_at": "2026-10-23T14:00:00Z"},
                "seven_day": {"utilization": 12, "resets_at": "2026-10-28T09:00:00+00:00"},
                "seven_day_opus": {"utilization": 99, "resets_at": null},
                "model_scoped": [{"display_name": "Fable", "utilization": 40, "resets_at": null}],
                "extra_usage": {"is_enabled": true, "monthly_limit": 5000, "used_credits": 1200,
                    "utilization": 24, "currency": "USD"}
            }
        });
        let event =
            json!({"rate_limit_info": {"status": "rejected", "rateLimitType": "five_hour"}});
        let plan = from_claude(&account, &usage, &event, 9).unwrap();
        assert_eq!(plan.id, "claude:ines@example.com");
        assert_eq!(plan.plan.as_deref(), Some("max"));
        assert_eq!(plan.allowed, Some(false));
        let rows: Vec<(&str, Option<&str>)> = plan
            .limits
            .iter()
            .map(|row| (row.kind.as_str(), row.label.as_deref()))
            .collect();
        // The server's per-model rows stand for its older Opus and Sonnet fields.
        assert_eq!(
            rows,
            [
                ("session", None),
                ("weekly_all", None),
                ("weekly_scoped", Some("Fable"))
            ]
        );
        assert_eq!(
            plan.limits[0].resets_at,
            Some(
                chrono::DateTime::parse_from_rfc3339("2026-10-23T14:00:00Z")
                    .unwrap()
                    .timestamp_millis()
            )
        );
        let extra = plan.extra_usage.unwrap();
        assert_eq!((extra.used, extra.limit), (Some(1200.0), Some(5000.0)));
        assert_eq!(
            from_claude(&account, &usage, &json!({}), 9)
                .unwrap()
                .allowed,
            None
        );
    }

    #[test]
    fn a_claude_plan_shows_the_rows_claude_gives_with_their_reading() {
        let account = json!({"email": "ines@example.com", "subscriptionType": "Claude Ultra",
            "apiProvider": "firstParty"});
        // As Claude Code answers now: no five-hour window, and its own rows beside the old ones.
        let usage = json!({
            "subscription_type": "max",
            "rate_limits_available": true,
            "rate_limits": {
                "five_hour": null,
                "seven_day": {"utilization": 46, "utilization_precise": 45.1,
                    "resets_at": "2026-10-28T09:00:00+00:00"},
                "model_scoped": [{"display_name": "Fable", "utilization": 86,
                    "resets_at": "2026-10-28T09:00:00+00:00"}],
                "limits": [
                    {"kind": "weekly_all", "group": "weekly", "percent": 46,
                        "percent_precise": 45.1, "severity": "normal", "scope": null,
                        "resets_at": "2026-10-28T09:00:00+00:00", "is_active": false},
                    {"kind": "weekly_scoped", "group": "weekly", "percent": 86,
                        "percent_precise": 85.5, "severity": "warning",
                        "scope": {"model": {"id": null, "display_name": "Fable"}, "surface": null},
                        "resets_at": "2026-10-28T09:00:00+00:00", "is_active": true}
                ],
                "extra_usage": {"is_enabled": false, "user_disabled": true},
                "spend": {"used": {"amount_minor": 250, "currency": "USD", "exponent": 2},
                    "percent": 5, "enabled": false}
            }
        });
        let plan = from_claude(&account, &usage, &json!({}), 9).unwrap();
        assert_eq!(plan.plan.as_deref(), Some("max"));
        assert_eq!(plan.plan_name.as_deref(), Some("Ultra"));
        let rows: Vec<_> = plan
            .limits
            .iter()
            .map(|row| {
                (
                    row.kind.as_str(),
                    row.label.as_deref(),
                    row.percent,
                    row.severity.as_deref(),
                    row.active,
                )
            })
            .collect();
        assert_eq!(
            rows,
            [
                ("weekly_all", None, 45.1, Some("normal"), Some(false)),
                (
                    "weekly_scoped",
                    Some("Fable"),
                    85.5,
                    Some("warning"),
                    Some(true)
                ),
            ]
        );
        let extra = plan.extra_usage.unwrap();
        assert!(!extra.enabled);
        assert_eq!(
            (extra.used, extra.currency.as_deref(), extra.percent),
            (Some(250.0), Some("USD"), Some(5.0))
        );
    }

    #[test]
    fn an_earned_reset_says_what_it_did() {
        assert_eq!(outcome(&json!({"outcome": "reset"})), "reset");
        assert_eq!(outcome(&json!({"outcome": "noCredit"})), "no_credit");
        assert_eq!(
            outcome(&json!({"outcome": "nothingToReset"})),
            "nothing_to_reset"
        );
    }
}

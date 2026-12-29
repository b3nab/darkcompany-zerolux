//! A person's harness subscriptions, read and kept up to date: from Codex's app-server for a
//! ChatGPT plan, and for a Claude plan from a running Claude Code session or, when none runs,
//! from the installed Claude Code itself. Read again every two minutes for whoever asked in
//! the last day, and soon after a session's turn; who asked hears `subscriptions.changed`
//! when what they show changed.

use super::*;
use crate::subscriptions::{self, Subscription};
use serde_json::json;

const USAGE: &str = "usage-v1";
/// How old a reading may be before asking for it reads it again.
const FRESH_MS: i64 = 60_000;
/// How often the plans of whoever asked are read again.
const EVERY_MS: i64 = 120_000;
/// After a session's turn, how soon its person's plans are read again.
const AFTER_TURN_MS: i64 = 20_000;
/// How long after asking a person's plans are kept up to date.
const WATCH_MS: i64 = 24 * 3600 * 1000;
/// With no session to ask, how often Claude Code is started only to read the plan; asking
/// to read now does not wait for it.
const PROBE_MS: i64 = 5 * 60_000;
/// How long what used a plan stays as read: Claude Code goes through every transcript for it.
const DETAILS_MS: i64 = 15 * 60_000;

struct Kept {
    who: ChatIdentity,
    plans: Vec<Subscription>,
    read_at: i64,
    asked_at: i64,
    /// A turn ended since the last reading.
    due: bool,
}

/// A plan's details as last read, with when; held while they are read, so that whoever asks
/// meanwhile gets the same.
type LookedAt = tokio::sync::Mutex<Option<(i64, subscriptions::Details)>>;

#[derive(Default)]
pub struct Plans {
    people: std::sync::Mutex<HashMap<String, Kept>>,
    /// When each person's Claude plan was last read without a session.
    probed: std::sync::Mutex<HashMap<String, i64>>,
    /// Each person's plans looked at closer, by person and plan.
    details: std::sync::Mutex<HashMap<(String, String), Arc<LookedAt>>>,
}

/// The same plans, whenever read: what a person sees did not change.
fn same(a: &[Subscription], b: &[Subscription]) -> bool {
    let strip = |plans: &[Subscription]| {
        plans
            .iter()
            .map(|plan| Subscription {
                updated_at: 0,
                ..plan.clone()
            })
            .collect::<Vec<_>>()
    };
    strip(a) == strip(b)
}

impl ChatRuntime {
    /// `who`'s subscriptions, read now when asked to or when the last reading is old.
    pub async fn subscriptions(
        &self,
        who: &ChatIdentity,
        refresh: bool,
    ) -> Result<Vec<Subscription>> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        let actor = who.actor()?.to_owned();
        let now = crate::store::now_ms();
        {
            let mut people = self.plans.people.lock().unwrap();
            if let Some(kept) = people.get_mut(&actor) {
                kept.asked_at = now;
                if !refresh && now - kept.read_at < FRESH_MS {
                    return Ok(kept.plans.clone());
                }
            }
        }
        Ok(self.read_plans(who, refresh).await)
    }

    /// What used one of `who`'s plans, and how much each day: read as one looks at it. Claude
    /// Code is started for it on its own, so that no session at work waits for the scan.
    pub async fn subscription_details(
        &self,
        who: &ChatIdentity,
        id: &str,
    ) -> Result<subscriptions::Details> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        // Of a plan that is theirs now: the account may have changed since it was shown.
        let mine = self.subscriptions(who, false).await?;
        ensure!(mine.iter().any(|plan| plan.id == id), Error::NotFound);
        let actor = who.actor()?.to_owned();
        let looked_at = {
            let mut details = self.plans.details.lock().unwrap();
            Arc::clone(details.entry((actor, id.to_owned())).or_default())
        };
        let mut kept = looked_at.lock().await;
        let now = crate::store::now_ms();
        if let Some((at, details)) = kept.as_ref()
            && now - at < DETAILS_MS
        {
            return Ok(details.clone());
        }
        let homes = self.store.homes(who).await?;
        let (details, of) = if id.starts_with("chatgpt:") {
            let rpc = crate::codex::CodexRpc::connect(&sessions::codex_endpoint_in(&homes)?)
                .await
                .context("Codex is not running on this computer")?;
            let details = subscriptions::Details {
                activity: subscriptions::activity(
                    &rpc.request("account/usage/read", json!({})).await?,
                ),
                ..Default::default()
            };
            (details, Self::read_chatgpt_plan(&rpc, now).await?)
        } else {
            let folder = self.account_folder().await?;
            let read = self.runners.usage(&folder, &homes, true).await?;
            let details = subscriptions::Details {
                drivers: subscriptions::drivers(&read["usage"]),
                ..Default::default()
            };
            let (account, usage) = (&read["account"], &read["usage"]);
            let plan = subscriptions::from_claude(account, usage, &read["rate_limit"], now);
            (details, plan)
        };
        // Another account's by now: what was read is not this plan's.
        if of.is_none_or(|plan| plan.id != id) {
            self.read_plans(who, false).await;
            return Err(Error::NotFound.into());
        }
        *kept = Some((now, details.clone()));
        Ok(details)
    }

    /// Uses one of the ChatGPT plan's earned resets: what Codex says it did.
    pub async fn reset_subscription(
        &self,
        who: &ChatIdentity,
        id: &str,
        credit: Option<&str>,
    ) -> Result<String> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        if !id.starts_with("chatgpt:") {
            return Err(Error::Invalid("Only a ChatGPT plan has resets to use here".into()).into());
        }
        let homes = self.store.homes(who).await?;
        let rpc = crate::codex::CodexRpc::connect(&sessions::codex_endpoint_in(&homes)?)
            .await
            .context("Codex is not running on this computer")?;
        // A window can still show the previous account. Codex consumes from the
        // account signed in now, so check it on the connection that will spend it.
        if Self::read_chatgpt_plan(&rpc, crate::store::now_ms())
            .await?
            .is_none_or(|plan| plan.id != id)
        {
            self.read_plans(who, false).await;
            return Err(Error::NotFound.into());
        }
        let mut params = json!({"idempotencyKey": uuid::Uuid::new_v4().to_string()});
        if let Some(credit) = credit {
            params["creditId"] = json!(credit);
        }
        let done = rpc
            .request("account/rateLimitResetCredit/consume", params)
            .await?;
        self.read_plans(who, false).await;
        Ok(subscriptions::outcome(&done))
    }

    /// Reads `who`'s plans from their harnesses, keeps them, and tells them when they changed.
    /// A harness that cannot be read keeps what it showed, with why. `now` reads the Claude
    /// plan even if it was read without a session a moment ago.
    async fn read_plans(&self, who: &ChatIdentity, now_too: bool) -> Vec<Subscription> {
        let Ok(actor) = who.actor().map(str::to_owned) else {
            return vec![];
        };
        let now = crate::store::now_ms();
        let before = self
            .plans
            .people
            .lock()
            .unwrap()
            .get(&actor)
            .map(|kept| kept.plans.clone())
            .unwrap_or_default();
        let kept = |provider: &str, error: Option<String>| -> Vec<Subscription> {
            before
                .iter()
                .filter(|plan| plan.provider == provider)
                .map(|plan| Subscription {
                    error: error.clone().or(plan.error.clone()),
                    ..plan.clone()
                })
                .collect()
        };
        let mut plans = vec![];
        match self.chatgpt_plan(who, now).await {
            Ok(Some(plan)) => plans.push(plan),
            Ok(None) => {}
            Err(error) => plans.extend(kept("chatgpt", Some(format!("{error:#}")))),
        }
        match self.claude_plan(who, now, now_too).await {
            Ok(Some(Some(plan))) => plans.push(plan),
            Ok(Some(None)) => {}
            // Read without a session a moment ago: that reading stays, with its time.
            Ok(None) => plans.extend(kept("claude", None)),
            Err(error) => plans.extend(kept("claude", Some(format!("{error:#}")))),
        }
        let changed = !same(&before, &plans);
        {
            let mut people = self.plans.people.lock().unwrap();
            let entry = people.entry(actor.clone()).or_insert_with(|| Kept {
                who: who.clone(),
                plans: vec![],
                read_at: 0,
                asked_at: now,
                due: false,
            });
            entry.plans = plans.clone();
            entry.read_at = now;
            entry.due = false;
        }
        if changed {
            self.plans.details.lock().unwrap().retain(|(whose, id), _| {
                *whose != actor || plans.iter().any(|plan| plan.id == *id)
            });
            let _ = self
                .livekit
                .notify(
                    &json!({"type": "subscriptions.changed", "subscriptions": plans}),
                    &[actor],
                )
                .await;
        }
        plans
    }

    /// The ChatGPT plan of `who`'s Codex, if its app-server runs and is signed in with ChatGPT.
    async fn chatgpt_plan(&self, who: &ChatIdentity, now: i64) -> Result<Option<Subscription>> {
        let homes = self.store.homes(who).await?;
        let Ok(rpc) = crate::codex::CodexRpc::connect(&sessions::codex_endpoint_in(&homes)?).await
        else {
            return Ok(None);
        };
        Self::read_chatgpt_plan(&rpc, now).await
    }

    async fn read_chatgpt_plan(
        rpc: &crate::codex::CodexRpc,
        now: i64,
    ) -> Result<Option<Subscription>> {
        let account = rpc.request("account/read", json!({})).await?;
        if account["account"]["type"] != "chatgpt" {
            return Ok(None);
        }
        let usage = rpc.request("account/rateLimits/read", json!({})).await?;
        Ok(subscriptions::from_codex(&account, &usage, now))
    }

    /// The Claude plan, from the first of `who`'s Claude sessions on this computer that can
    /// tell it, or with none running from the installed Claude Code itself: `Some(None)` when
    /// its account has no plan, none when it was read that way within [`PROBE_MS`] and
    /// `now_too` does not ask again.
    async fn claude_plan(
        &self,
        who: &ChatIdentity,
        now: i64,
        now_too: bool,
    ) -> Result<Option<Option<Subscription>>> {
        let mut failed = None;
        for session in self.store.sessions(who).await? {
            if session.harness != crate::harness::Harness::ClaudeCode.id()
                || session.stopped_at.is_some()
                || session.status != "connected"
                || session.host_id.as_deref() != self.store.host()
            {
                continue;
            }
            let read = async {
                let super::settings::Control::Claude(link) =
                    self.native_control(who, &session, USAGE).await?
                else {
                    bail!("Not a Claude session");
                };
                let described = link.describe().await?;
                ensure!(
                    described["capabilities"]
                        .as_array()
                        .is_some_and(|values| values.iter().any(|value| value == USAGE)),
                    "The Claude runner needs an update to read the plan"
                );
                link.request(json!({"method": "usage", "link_id": session.id}))
                    .await
            };
            match read.await {
                Ok(read) => {
                    return Ok(Some(subscriptions::from_claude(
                        &read["account"],
                        &read["usage"],
                        &read["rate_limit"],
                        now,
                    )));
                }
                Err(error) => failed = Some(error),
            }
        }
        // No session could tell: the installed Claude Code is asked itself.
        let actor = who.actor()?.to_owned();
        {
            let mut probed = self.plans.probed.lock().unwrap();
            if !now_too && probed.get(&actor).is_some_and(|at| now - at < PROBE_MS) {
                return failed.map_or(Ok(None), Err);
            }
            probed.insert(actor, now);
        }
        let read = async {
            let homes = self.store.homes(who).await?;
            let folder = match self.store.project_folder().await? {
                Some(folder) => folder,
                None => std::env::current_dir()?,
            };
            self.runners
                .usage(&folder.to_string_lossy(), &homes, false)
                .await
        };
        match read.await {
            Ok(read) => Ok(Some(subscriptions::from_claude(
                &read["account"],
                &read["usage"],
                &read["rate_limit"],
                now,
            ))),
            // A session that answered why it cannot is the nearer reason.
            Err(error) => Err(failed.unwrap_or(error)),
        }
    }

    /// A harness account of `who`'s on `host` signed in or out, or its sign-in went a step
    /// on: they hear `accounts.changed`, and signed in their plans are read again. `provider`
    /// is whose sign-in it is, for a harness with several.
    pub async fn account_changed(
        &self,
        who: &ChatIdentity,
        host: &str,
        harness: &str,
        provider: Option<&str>,
        signed_in: bool,
    ) {
        let Ok(actor) = who.actor().map(str::to_owned) else {
            return;
        };
        let mut notice = json!({"type": "accounts.changed", "host_id": host, "harness": harness,
            "signed_in": signed_in});
        if let Some(provider) = provider {
            notice["provider"] = json!(provider);
        }
        let _ = self.livekit.notify(&notice, &[actor]).await;
        if signed_in
            && [
                crate::harness::Harness::ClaudeCode.id(),
                crate::harness::Harness::Pi.id(),
            ]
            .contains(&harness)
        {
            // Its sessions here that failed only for the sign-in are no longer failed.
            let ids: Vec<String> = self
                .store
                .sessions(who)
                .await
                .unwrap_or_default()
                .into_iter()
                .filter(|session| {
                    session.harness == harness
                        && session.host_id.as_deref() == self.store.host()
                        && session.host_id.as_deref() == Some(host)
                })
                .map(|session| session.id)
                .collect();
            for id in crate::native_output::signed_in_again(&ids, provider) {
                let _ = self.store.session_changed(&id).await;
            }
        }
        if signed_in {
            self.read_plans(who, true).await;
        }
    }

    /// The folder a harness is asked about an account in: the project's.
    async fn account_folder(&self) -> Result<String> {
        Ok(match self.store.project_folder().await? {
            Some(folder) => folder,
            None => std::env::current_dir()?,
        }
        .to_string_lossy()
        .into_owned())
    }

    /// pi's providers with a stored credential on this computer, as pi resolves each now.
    pub async fn pi_accounts(
        &self,
        who: &ChatIdentity,
    ) -> Result<Vec<crate::accounts::PiProvider>> {
        let homes = self.store.homes(who).await?;
        let folder = self.account_folder().await?;
        crate::accounts::pi_accounts(&homes, || self.pi_runners.account_helper(&folder, &homes))
            .await
    }

    /// Starts pi's own sign-in to `provider` on this computer, or joins the one waiting. Its
    /// person hears `accounts.changed` at every step and at its end; signed in, the sessions
    /// that failed for that sign-in are no longer failed.
    pub async fn start_pi_login(
        self: &Arc<Self>,
        who: &ChatIdentity,
        host: &str,
        provider: &str,
    ) -> Result<crate::accounts::PiLoginView> {
        let homes = self.store.homes(who).await?;
        let helper = self
            .pi_runners
            .account_helper(&self.account_folder().await?, &homes)?;
        let weak = Arc::downgrade(self);
        let (person, host) = (who.clone(), host.to_owned());
        crate::accounts::start_pi_login(&homes, provider, helper, move |view| {
            let (weak, person, host) = (weak.clone(), person.clone(), host.clone());
            let (provider, signed_in) = (view.provider.clone(), view.state == "done");
            tokio::spawn(async move {
                if let Some(runtime) = weak.upgrade() {
                    runtime
                        .account_changed(&person, &host, "pi", Some(&provider), signed_in)
                        .await;
                }
            });
        })
        .await
    }

    /// The name of `who`'s Claude plan as last read, for where only its id is known.
    pub fn claude_plan_name(&self, who: &ChatIdentity) -> Option<String> {
        let actor = who.actor().ok()?;
        self.plans
            .people
            .lock()
            .unwrap()
            .get(actor)?
            .plans
            .iter()
            .find(|plan| plan.provider == "claude")?
            .plan_name
            .clone()
    }

    /// After a session's turn, its person's plans are read again soon.
    pub(super) async fn plans_after_turn(&self, session: &str) {
        let Ok(owner) = self.store.session_person(session).await else {
            return;
        };
        let Ok(actor) = owner.actor() else {
            return;
        };
        if let Some(kept) = self.plans.people.lock().unwrap().get_mut(actor) {
            kept.due = true;
        }
    }

    /// Keeps the plans of whoever asked in the last day up to date.
    pub(super) fn watch_plans(runtime: std::sync::Weak<Self>) {
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(std::time::Duration::from_secs(10)).await;
                let Some(runtime) = runtime.upgrade() else {
                    return;
                };
                if *runtime.stop.borrow() {
                    return;
                }
                let now = crate::store::now_ms();
                let due: Vec<ChatIdentity> = runtime
                    .plans
                    .people
                    .lock()
                    .unwrap()
                    .values()
                    .filter(|kept| {
                        now - kept.asked_at < WATCH_MS
                            && (now - kept.read_at >= EVERY_MS
                                || (kept.due && now - kept.read_at >= AFTER_TURN_MS))
                    })
                    .map(|kept| kept.who.clone())
                    .collect();
                for who in due {
                    runtime.read_plans(&who, false).await;
                }
            }
        });
    }
}

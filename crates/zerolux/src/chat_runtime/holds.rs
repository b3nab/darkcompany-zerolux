//! What a session's harness holds besides its words: what fills its context, the servers,
//! skills and agents it can call, the files and hooks it was given, the ways it works. Read
//! from the harness and changed through it, the same for every harness (`HarnessState` in
//! `packages/chat`). A person's choices are kept with the session, for each time it starts.
use super::settings::Control;
use super::*;
use crate::model::SessionCommand;
use serde_json::json;

/// The harness's integration says what it holds, and takes changes to it.
const HOLDS: &str = "harness-v1";

/// One change a person makes to what a session's harness holds, checked before anything is
/// asked of the harness: `{way, value}`, `{server, to}`, `{skill, on}`, `{folder}`,
/// `{branch: {at, to}}`, `{aside: true}` or `{stop}`.
pub(crate) fn checked(change: &Value) -> Result<(), Error> {
    let said = |key: &str| change[key].as_str().is_some_and(|text| !text.is_empty());
    let fields = change.as_object().map_or(0, serde_json::Map::len);
    let known = match fields {
        1 => {
            said("folder")
                || said("stop")
                || change["aside"] == true
                || (change["branch"]["at"].is_u64() && change["branch"]["to"].is_u64())
        }
        2 => {
            (said("way") && (change["value"].is_boolean() || said("value")))
                || (said("skill") && change["on"].is_boolean())
                || (said("server")
                    && matches!(
                        change["to"].as_str(),
                        Some("on" | "off" | "sign-in" | "again")
                    ))
        }
        _ => false,
    };
    if known {
        Ok(())
    } else {
        Err(Error::Invalid(
            "This is not a change a harness takes".into(),
        ))
    }
}

/// Adds a change its harness took to the person's choices for the session, as far as it is a
/// choice: a way of working, a server off, a skill on or off, one more folder. Going to a
/// branch, a sign-in or letting work go on beside are done once, and kept by nobody.
/// Whether the choices changed.
pub(crate) fn keep(choices: &mut Value, change: &Value) -> bool {
    let before = choices.clone();
    if !choices.is_object() {
        *choices = json!({});
    }
    if let Some(way) = change["way"].as_str() {
        choices["ways"][way] = change["value"].clone();
    } else if let Some(skill) = change["skill"].as_str() {
        choices["skills"][skill] = change["on"].clone();
    } else if let Some(server) = change["server"].as_str() {
        match change["to"].as_str() {
            Some("off") => choices["servers"][server] = json!(false),
            Some("on") => {
                if let Some(off) = choices["servers"].as_object_mut() {
                    off.remove(server);
                }
            }
            _ => {}
        }
    } else if let Some(folder) = change["folder"].as_str() {
        let folders = choices["folders"].as_array().cloned().unwrap_or_default();
        if !folders.iter().any(|kept| kept == folder) {
            choices["folders"] = json!([folders, vec![json!(folder)]].concat());
        }
    }
    *choices != before
}

/// What each session's harness last said it holds, for when it is not running to say it: in
/// memory, and in a file each, so that a session at rest still answers after the kernel
/// started again.
pub(super) struct Known {
    folder: PathBuf,
    said: std::sync::Mutex<HashMap<String, Report>>,
    /// One order per session for asking its harness what it holds and for changing it: what
    /// is kept is always what it said last, never an answer that left before a later change.
    orders: std::sync::Mutex<HashMap<String, Arc<Mutex<()>>>>,
}

struct Report {
    state: Value,
    saved: bool,
}

impl Known {
    pub(super) async fn commands(
        &self,
        id: &str,
        connected: bool,
        read: impl Future<Output = Result<Vec<SessionCommand>>>,
    ) -> Result<Vec<SessionCommand>> {
        let order = self.order(id);
        let _turn = order.lock().await;
        if connected {
            match read.await {
                Ok(commands) => {
                    self.keep(id, &json!({"commands": commands}));
                    return Ok(commands);
                }
                Err(error) => {
                    tracing::debug!(session_id = id, error = %error, "Command list unavailable")
                }
            }
        }
        match self.of(id) {
            Some(mut saved) => Ok(serde_json::from_value(saved["commands"].take())?),
            None => Ok(Vec::new()),
        }
    }

    pub(super) fn new(folder: PathBuf) -> Self {
        Self {
            folder,
            said: Default::default(),
            orders: Default::default(),
        }
    }

    fn order(&self, id: &str) -> Arc<Mutex<()>> {
        self.orders
            .lock()
            .expect("known")
            .entry(id.to_owned())
            .or_default()
            .clone()
    }

    fn file(&self, id: &str) -> Option<PathBuf> {
        // A session's id names its file: nothing else does.
        uuid::Uuid::parse_str(id)
            .ok()
            .map(|id| self.folder.join(format!("{id}.json")))
    }

<<<<<<< HEAD
    fn keep(&self, id: &str, state: &Value) {
=======
    pub(super) fn keep(&self, id: &str, state: &Value) {
>>>>>>> origin/main
        if self
            .said
            .lock()
            .expect("known")
            .get(id)
            .is_some_and(|last| last.saved && last.state == *state)
        {
            return;
        }
        let written = self.file(id).context("Not a session").and_then(|file| {
            use std::io::Write;
            crate::platform::private_dir(&self.folder)?;
            let next = file.with_extension("next");
            let _ = std::fs::remove_file(&next);
            crate::platform::private(std::fs::OpenOptions::new().write(true).create_new(true))
                .open(&next)?
                .write_all(state.to_string().as_bytes())?;
            Ok(std::fs::rename(next, file)?)
        });
        self.said.lock().expect("known").insert(
            id.to_owned(),
            Report {
                state: state.clone(),
                saved: written.is_ok(),
            },
        );
        if let Err(error) = written {
            tracing::debug!(
                session_id = id,
                error = format!("{error:#}"),
                "What a session's harness holds is kept in memory only"
            );
        }
    }

<<<<<<< HEAD
    fn of(&self, id: &str) -> Option<Value> {
=======
    pub(super) fn of(&self, id: &str) -> Option<Value> {
>>>>>>> origin/main
        if let Some(last) = self.said.lock().expect("known").get(id) {
            return Some(last.state.clone());
        }
        let state: Value = serde_json::from_slice(&std::fs::read(self.file(id)?).ok()?).ok()?;
        state.is_object().then(|| {
            self.said
                .lock()
                .expect("known")
                .entry(id.to_owned())
                .or_insert(Report { state, saved: true })
                .state
                .clone()
        })
    }
}

/// What a harness refused, in its own words, as a request that cannot be done.
fn refused(error: anyhow::Error) -> anyhow::Error {
    match error.downcast::<Error>() {
        Ok(error) => error.into(),
        Err(error) => Error::Invalid(format!("{error:#}")).into(),
    }
}

impl ChatRuntime {
    /// What a session's harness holds now, as it says itself. One that is not running says
    /// what it last said: reading wakes no harness and starts no turn. A harness, an
    /// integration or a computer from before this says nothing of it: there is none to read.
    pub async fn harness(&self, who: &ChatIdentity, id: &str) -> Result<Value> {
        let order = self.known.order(id);
        let _turn = order.lock().await;
        let session = self.store.chat_session(who, id).await?;
<<<<<<< HEAD
        if session.stopped_at.is_none() && session.status == "connected" {
=======
        if session.attached() {
>>>>>>> origin/main
            let request = json!({"method": "harness", "link_id": id});
            match self.ask_harness(who, &session, request).await {
                Ok(state) => {
                    self.known.keep(id, &state);
                    return Ok(state);
                }
                Err(error) => tracing::debug!(
                    session_id = id,
                    error = format!("{error:#}"),
                    "A session's harness did not say what it holds"
                ),
            }
        }
        let mut state = self.known.of(id);
        // A Codex at rest is no thread of its daemon's: what the daemon says of its folder
        // is read as it is now, where it runs. Nothing is started to ask it.
        if session.harness == "codex"
            && let Some(fresh) = self.codex_at_rest(who, &session).await
            && fresh.as_object().is_some_and(|fields| !fields.is_empty())
        {
            let known = state.get_or_insert_with(|| {
                json!({"version": "", "context": [], "agents": [], "memory": [],
                    "servers": [], "skills": [], "hooks": [], "ways": [], "next": null})
            });
            for (part, said) in fresh.as_object().into_iter().flatten() {
                known[part] = said.clone();
            }
        }
<<<<<<< HEAD
        // At rest nothing runs beside it, and it thinks of no next words.
        let mut state = state.ok_or(Error::NotFound)?;
        state["next"] = Value::Null;
=======
        // Nothing runs beside it. Stopped, it thinks of no next words either.
        let mut state = state.ok_or(Error::NotFound)?;
        if !session.resting {
            state["next"] = Value::Null;
        }
>>>>>>> origin/main
        if let Some(fields) = state.as_object_mut() {
            fields.remove("beside");
        }
        Ok(state)
    }

    /// One change to what a session's harness holds, taken by the harness as it runs: what it
    /// holds after it. A session that is not running goes on first, as when written to. What
    /// its person chose is kept with the session, and given to its harness each time it
    /// starts: what a harness only takes as it starts holds from then.
    pub async fn change_harness(
        &self,
        who: &ChatIdentity,
        id: &str,
        change: Value,
    ) -> Result<Value> {
        async {
            checked(&change)?;
            let session = self.store.chat_session(who, id).await?;
            // Not under its settings' gate: a session that goes on reads its settings as it
            // links, and waits for that gate itself.
            let session = self.going(who, session).await?;
            // In its turn among those who read what it holds: none of them keeps an answer
            // older than this change over it.
            let order = self.known.order(id);
            let _turn = order.lock().await;
            let request = json!({"method": "harness_change", "link_id": id, "change": change});
            let state = self.ask_harness(who, &session, request).await?;
            self.store.keep_harness_choice(id, &change).await?;
            self.known.keep(id, &state);
            if change.get("skill").is_some() {
                // A skill may have disappeared from the menu just before a stop.
                let _ = self.commands(who, id).await;
            }
            self.harness_changed(id).await;
            // Another branch of its record is in sight: whoever shows it reads it again.
            if change.get("branch").is_some()
                && let Ok(readers) = self.store.readers(id).await
            {
                let notice = json!({"type": "session.edited", "session_id": id,
                    "event_id": uuid::Uuid::new_v4().to_string()});
                let _ = self.livekit.notify(&notice, &readers).await;
            }
            Ok(state)
        }
        .await
        .map_err(refused)
    }

    /// The session as a page of its harness's own making, for one that says it makes them
    /// (`exports`): the page's text, whole. A session that is not running goes on first, as
    /// for a change, and no turn starts.
    pub async fn harness_page(&self, who: &ChatIdentity, id: &str) -> Result<String> {
        async {
            // One that makes none is not made to go on to say so.
            ensure!(
                self.known
                    .of(id)
                    .is_some_and(|state| state["exports"] == true),
                Error::Invalid("Its harness makes no page of it".into())
            );
            let session = self.store.chat_session(who, id).await?;
            let session = self.going(who, session).await?;
            let request = json!({"method": "harness_page", "link_id": id});
            let said = self.ask(who, &session, request).await?;
            said["page"]
                .as_str()
                .map(str::to_owned)
                .context("The harness made no page")
        }
        .await
        .map_err(refused)
    }

    /// A session's harness holds something else now, by itself or because it was changed:
    /// whoever may read the session is told it changed, and reads what it holds again.
    pub async fn harness_changed(&self, id: &str) {
        let Ok(people) = self.store.readers(id).await else {
            return;
        };
        let notice = json!({"type": "session.changed", "session_id": id,
            "event_id": format!("session.changed:{id}:{}", uuid::Uuid::new_v4())});
        if let Err(error) = self.livekit.notify(&notice, &people).await {
            tracing::debug!(error = format!("{error:#}"), "Harness notice not sent");
        }
    }

    /// What the Codex daemon a session was last linked through says of its folder, if it
    /// still runs.
    async fn codex_at_rest(&self, who: &ChatIdentity, session: &ChatSession) -> Option<Value> {
        if let Some(host) = self.remote_host(session) {
            return self
                .hosts
                .call_within(
                    &host,
                    "codex.at_rest",
                    json!({"workspace": session.workspace}),
                    Duration::from_secs(5),
                )
                .await
                .ok();
        }
        let locator = self
            .store
            .chat_session_locator(who, &session.id)
            .await
            .ok()?;
        let rpc = crate::codex::CodexRpc::connect_with_timeout(
            locator["endpoint"].as_str()?,
            Duration::from_secs(3),
        )
        .await
        .ok()?;
        Some(crate::codex_settings::at_rest(&rpc, &session.workspace).await)
    }

    /// What the session's harness answers to one request about what it holds.
    async fn ask(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
        request: Value,
    ) -> Result<Value> {
        Ok(match self.native_control(who, session, HOLDS).await? {
            Control::Codex(control) => control.request(request).await?,
            Control::Pi(record) => record.control(request).await?,
            Control::Claude(link) => {
                super::control::runner_offers(&link, HOLDS).await?;
                link.request(request).await?
            }
        })
    }

    async fn ask_harness(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
        request: Value,
    ) -> Result<Value> {
        let said = self.ask(who, session, request).await?;
        let state = said["harness"].clone();
        ensure!(state.is_object(), "The harness did not say what it holds");
        Ok(state)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_stopped_session_still_offers_its_commands_without_contacting_its_host() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = || Known::new(dir.path().join("commands"));
        let id = uuid::Uuid::new_v4().to_string();
        let menu = vec![crate::model::SessionCommand {
            name: "fixture".into(),
            invoke: "$fixture".into(),
            description: "fixture".into(),
            argument_hint: Some("argument".into()),
        }];
        catalog()
            .commands(&id, true, async { Ok(menu.clone()) })
            .await
            .unwrap();
        let offline = || async { panic!("read on a disconnected host") };
        assert_eq!(
            catalog().commands(&id, false, offline()).await.unwrap(),
            menu
        );
        assert!(
            catalog()
                .commands(&uuid::Uuid::new_v4().to_string(), false, offline())
                .await
                .unwrap()
                .is_empty()
        );
        let again = catalog();
        assert_eq!(
            again
                .commands(&id, true, async { bail!("host lost") })
                .await
                .unwrap(),
            menu
        );
        again
            .commands(&id, true, async { Ok(vec![]) })
            .await
            .unwrap();
        assert!(
            catalog()
                .commands(&id, false, offline())
                .await
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn a_change_is_one_of_those_a_harness_takes() {
        for change in [
            json!({"way": "fast", "value": true}),
            json!({"way": "style", "value": "Explanatory"}),
            json!({"server": "linear", "to": "sign-in"}),
            json!({"skill": "imagegen", "on": false}),
            json!({"folder": "/work/other"}),
            json!({"branch": {"at": 100, "to": 2}}),
            json!({"aside": true}),
            json!({"stop": "task-1"}),
        ] {
            assert!(checked(&change).is_ok(), "{change}");
        }
        for change in [
            json!({}),
            json!([]),
            json!({"way": "fast"}),
            json!({"way": "fast", "value": 1}),
            json!({"server": "linear", "to": "delete"}),
            json!({"aside": false}),
            json!({"folder": ""}),
            json!({"folder": "/work", "stop": "task-1"}),
        ] {
            assert!(checked(&change).is_err(), "{change}");
        }
    }

    #[test]
    fn what_a_person_chose_is_kept_and_what_they_did_once_is_not() {
        let mut choices = Value::Null;
        assert!(keep(&mut choices, &json!({"way": "fast", "value": true})));
        assert!(keep(
            &mut choices,
            &json!({"server": "sentry", "to": "off"})
        ));
        assert!(keep(
            &mut choices,
            &json!({"skill": "imagegen", "on": false})
        ));
        assert!(keep(&mut choices, &json!({"folder": "/work/other"})));
        // The same folder twice is one folder.
        assert!(!keep(&mut choices, &json!({"folder": "/work/other"})));
        for once in [
            json!({"server": "linear", "to": "sign-in"}),
            json!({"server": "linear", "to": "again"}),
            json!({"aside": true}),
            json!({"stop": "task-1"}),
            json!({"branch": {"at": 1, "to": 2}}),
        ] {
            assert!(!keep(&mut choices, &once), "{once}");
        }
        assert_eq!(
            choices,
            json!({"ways": {"fast": true}, "servers": {"sentry": false},
                "skills": {"imagegen": false}, "folders": ["/work/other"]})
        );
        // Turned on again, a server is as its harness has it: no choice is kept of it.
        assert!(keep(&mut choices, &json!({"server": "sentry", "to": "on"})));
        assert_eq!(choices["servers"], json!({}));
    }

    #[test]
    fn a_repeated_report_retries_a_failed_save() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("harness");
        let id = uuid::Uuid::new_v4().to_string();
        let state = json!({"version":"2", "ways":[]});
        let known = Known::new(path.clone());
        std::fs::write(&path, "occupied").unwrap();
        known.keep(&id, &state);
        assert_eq!(known.of(&id).as_ref(), Some(&state));
        std::fs::remove_file(&path).unwrap();
        known.keep(&id, &state);
        assert_eq!(Known::new(path).of(&id), Some(state));
    }

    #[test]
    fn what_a_harness_last_said_outlives_the_kernel() {
        let folder = tempfile::tempdir().unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let state = json!({"version": "1.0", "ways": []});
        Known::new(folder.path().join("harness")).keep(&id, &state);
        // Another run of the kernel, with nothing in memory.
        let known = Known::new(folder.path().join("harness"));
        assert_eq!(known.of(&id), Some(state));
        assert_eq!(known.of(&uuid::Uuid::new_v4().to_string()), None);
        // Only a session's id names a file.
        known.keep("../outside", &json!({"version": "2.0"}));
        assert!(!folder.path().join("outside.json").exists());
    }
}

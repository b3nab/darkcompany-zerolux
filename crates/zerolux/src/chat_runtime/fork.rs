//! A fork of a session: a new session that goes on from all of its history, or from what came
//! before one of its inputs, with the harness's own fork.
use super::*;

impl ChatRuntime {
    /// Forks a session with its harness, whole or before the input at `at` (an offset of its
    /// `/events`), and opens the fork in ZeroLux: without an agent, or with the one named.
    /// The fork's history is the harness's copy; the session forked from goes on unchanged.
    pub async fn fork(
        &self,
        who: &ChatIdentity,
        id: &str,
        at: Option<u64>,
        name: &str,
        actor_id: Option<String>,
    ) -> Result<(Option<Actor>, ChatSession)> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        let session = self.store.chat_session(who, id).await?;
        let elsewhere = self.remote_host(&session);
        let harness = match session.harness.as_str() {
            "codex" => Harness::Codex,
            "pi" => Harness::Pi,
            _ => Harness::ClaudeCode,
        };
        self.store
            .check_hire(who, harness, actor_id.as_deref(), name)
            .await?;
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        // What came before the input: the native record names it.
        let before = match at {
            Some(at) => Some(self.before(who, id, at).await?),
            None => None,
        };
        let title = format!("{} (fork)", session.title);
        // On a joined computer: forked and opened there.
        if let Some(host) = elsewhere {
            return self
                .fork_on(who, &host, &session, before, title, name, actor_id)
                .await;
        }
        match harness {
            Harness::Codex => {
                let homes = crate::homes::Homes::of_locator(
                    &self.store.chat_session_locator(who, id).await?,
                );
                let endpoint = sessions::ensure_codex_daemon_in(&homes).await?;
                let rpc = crate::codex::CodexRpc::connect(&endpoint).await?;
                let driver = CodexDriver::fork_with_rpc(
                    rpc,
                    &session.native_session_id,
                    before.as_deref(),
                    &session.workspace,
                )
                .await?;
                let target = sessions::NativeSessionTarget {
                    harness: Harness::Codex,
                    native_session_id: driver.thread_id().to_owned(),
                    title,
                    workspace: session.workspace.clone(),
                    native_locator: {
                        let mut locator = serde_json::json!({"endpoint": endpoint});
                        homes.record(&mut locator);
                        locator
                    },
                };
                self.bind(
                    who,
                    target,
                    name,
                    actor_id,
                    false,
                    Some(NativeDriver::Codex(Box::new(driver))),
                )
                .await
            }
            Harness::Pi => {
                let locator = self.store.chat_session_locator(who, id).await?;
                let homes = crate::homes::Homes::of_locator(&locator);
                let file = locator["session_file"]
                    .as_str()
                    .context("The pi session has no saved file to fork")?;
                let (native, file) = self
                    .pi_runners
                    .fork(file, &session.workspace, before.as_deref(), &homes)
                    .await?;
                let host = self
                    .pi_runners
                    .open(&native, &session.workspace, &file, &homes)
                    .await?;
                let result = async {
                    let mut opened = host.target().await?;
                    opened.title = title;
                    homes.record(&mut opened.native_locator);
                    self.link(who, opened, name, actor_id, false).await
                }
                .await;
                if result.is_err() {
                    host.discard_unstarted().await;
                }
                result
            }
            Harness::ClaudeCode => {
                let homes = crate::homes::Homes::of_locator(
                    &self.store.chat_session_locator(who, id).await?,
                );
                let native = self
                    .runners
                    .fork(
                        &session.native_session_id,
                        &session.workspace,
                        before.as_deref(),
                        &homes,
                    )
                    .await?;
                let target = sessions::NativeSessionTarget {
                    harness: Harness::ClaudeCode,
                    native_session_id: native,
                    title,
                    workspace: session.workspace.clone(),
                    native_locator: serde_json::json!({}),
                };
                self.open_claude(who, target, name, actor_id, &homes).await
            }
        }
    }

    /// Replace an input in the original session. Never substitute a fork or restore files.
    pub async fn edit_input(
        &self,
        who: &ChatIdentity,
        id: &str,
        at: u64,
        text: &str,
    ) -> Result<()> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        ensure!(
            !text.trim().is_empty(),
            Error::Invalid("Write something to send".into())
        );
        let gate = self.settings_gate(id).await;
        let _editing = gate.lock().await;
        let session = self.store.chat_session(who, id).await?;
        let (harness, record) = self.record_at(who, id, at).await?;
        let events = crate::native_events::project(
            &harness,
            &[crate::native_output::Record {
                at,
                record: record.clone(),
            }],
        );
        ensure!(events.iter().any(|item| matches!(&item.event, crate::native_events::Event::Input { chat: None, text, .. } if !text.starts_with("[ZeroLux] "))), Error::Invalid("Choose an input from this session".into()));
        let control = self.native_control(who, &session, "edit-input-v1").await?;
        let request = serde_json::json!({"method":"edit_input","link_id":id,"text":text,"at":at});
        match control {
            super::settings::Control::Pi(link) => {
                let mut request = request;
                request["entry"] = record["id"].clone();
                link.control(request).await?;
            }
            super::settings::Control::Claude(link) => {
                let mut request = request;
                request["before"] = record["parentUuid"].clone();
                request["entry"] = record["uuid"].clone();
                if record["parentUuid"].is_string() {
                    link.request(request).await?;
                } else {
                    self.edit_first_claude_input(who, &session, link, request)
                        .await?;
                }
            }
            super::settings::Control::Codex(link) => {
                let target = self.codex_input_turn(who, id, at).await?;
                let mut request = request;
                request["turn"] = target["turn"].clone();
                if target["inputs"].is_array() {
                    request["inputs"] = target["inputs"].clone();
                }
                link.request(request).await?;
            }
        }
        self.changed();
        // The old cursor may point into the abandoned suffix on another open client.
        // A notification failure must not turn an accepted edit into a second send.
        if let Ok(readers) = self.store.readers(id).await {
            let _ = self.livekit.notify(&serde_json::json!({"type":"session.edited", "session_id": id, "event_id":uuid::Uuid::new_v4().to_string()}), &readers).await;
        }
        Ok(())
    }

    /// Codex names the turn in its opening records, before the input itself. Both
    /// a fork and an edit use that turn, read on the computer that recorded it.
    async fn codex_input_turn(&self, who: &ChatIdentity, id: &str, at: u64) -> Result<Value> {
        let row = self.store.observed_session(who, id).await?;
        let reference = crate::host_ops::RecordRef::of(&row);
        let params = serde_json::json!({"at":at});
        let target = match row.host_id.as_deref() {
            Some(host) if Some(host) != self.store.host() => {
                self.hosts
                    .call(
                        host,
                        "record",
                        serde_json::json!({"op":"input_turn", "record":reference, "params":params}),
                    )
                    .await?
            }
            _ => crate::host_ops::record("input_turn", &reference, &params).await?,
        };
        // A joined computer of an earlier ZeroLux names the turn alone.
        Ok(if target.is_string() {
            serde_json::json!({"turn":target})
        } else {
            target
        })
    }

    /// What comes before the input at `at` in the session's native record, as its harness
    /// names it: Claude Code's previous message, pi's previous entry, Codex's turn.
    async fn before(&self, who: &ChatIdentity, id: &str, at: u64) -> Result<String> {
        let (harness, record) = self.record_at(who, id, at).await?;
        let before = match harness.as_str() {
            "codex" => record["payload"]["turn_id"]
                .as_str()
                .or(record["turn_id"].as_str()),
            "pi" => record["parentId"].as_str(),
            _ => record["parentUuid"].as_str(),
        };
        if harness == "codex" && before.is_none() {
            // beforeTurnId excludes this whole turn. A fork before the first turn is empty.
            let turn = self.codex_input_turn(who, id, at).await?;
            return Ok(turn["turn"]
                .as_str()
                .context("Codex did not name this turn")?
                .to_owned());
        }
        Ok(before
            .context("Nothing comes before this input to fork from")?
            .to_owned())
    }

    /// The record of the session's native record that starts at `at`, and the harness.
    pub(super) async fn record_at(
        &self,
        who: &ChatIdentity,
        id: &str,
        at: u64,
    ) -> Result<(String, Value)> {
        let row = self.store.observed_session(who, id).await?;
        // A session on a joined computer: its record is read there.
        if let Some(host) = row
            .host_id
            .clone()
            .filter(|host| Some(host.as_str()) != self.store.host())
        {
            let record = self
                .hosts
                .call(
                    &host,
                    "record",
                    serde_json::json!({"op": "at", "record": crate::host_ops::RecordRef::of(&row),
                        "params": {"at": at}}),
                )
                .await?;
            return Ok((row.harness, record));
        }
        let path = tokio::task::spawn_blocking({
            let row = row.clone();
            move || crate::native_output::locate(&row)
        })
        .await?
        .context("The session's native record is not there yet")?;
        let (records, ..) = crate::native_output::read(&path, at).await?;
        let record = records
            .into_iter()
            .next()
            .filter(|record| record.at == at)
            .context("No record of this session starts there")?
            .record;
        Ok((row.harness, record))
    }

    /// The files as they were before the session's input at `at`, from Claude Code's own
    /// checkpoints; with `dry_run`, only what would change. Its result, as Claude Code says.
    pub async fn rewind_files(
        &self,
        who: &ChatIdentity,
        id: &str,
        at: u64,
        dry_run: bool,
    ) -> Result<Value> {
        async {
            if !who.is_person() {
                return Err(Error::Forbidden.into());
            }
            let session = self.store.chat_session(who, id).await?;
            let (_, record) = self.record_at(who, id, at).await?;
            match self.native_control(who, &session, "input-v1").await? {
                super::settings::Control::Claude(link) => {
                    let message = record["uuid"]
                        .as_str()
                        .context("No message of the session starts there")?;
                    let actual = link.describe().await?;
                    ensure!(
                        actual["capabilities"]
                            .as_array()
                            .is_some_and(|values| values
                                .iter()
                                .any(|value| value == "rewind-files-v1")),
                        "The Claude runner needs an update for this control"
                    );
                    let reply = link
                        .request(
                            serde_json::json!({"method":"rewind_files","link_id":session.id,
                            "message_id":message,"dry_run":dry_run}),
                        )
                        .await?;
                    Ok(reply["result"].clone())
                }
                _ => bail!("Only Claude Code sessions restore files"),
            }
        }
        .await
        .map_err(|error: anyhow::Error| match error.downcast::<Error>() {
            Ok(error) => error.into(),
            Err(error) => Error::Invalid(format!("{error:#}")).into(),
        })
    }
}

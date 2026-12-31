//! Sessions on a person's computer joined to the workspace: the kernel keeps their records
//! and asks the computer, over its channel, to start, continue, stop and control them.
use super::*;
use serde_json::json;

/// A Codex session's controls: on this kernel's host, or on the joined computer it runs on.
#[derive(Clone)]
pub(crate) enum CodexControl {
    Here(crate::codex_settings::CodexSettings),
    There {
        hosts: Arc<crate::host_link::Links>,
        host: String,
        session: String,
    },
}

impl CodexControl {
    async fn ask(&self, request: Value) -> Result<Value> {
        match self {
            Self::Here(control) => control.request(&request).await,
            Self::There {
                hosts,
                host,
                session,
            } => {
                hosts
                    .call(
                        host,
                        "codex.control",
                        json!({"session_id": session, "request": request}),
                    )
                    .await
            }
        }
    }

    /// A control asked as the integrations are asked, `{method, ...}`.
    pub async fn request(&self, request: Value) -> Result<Value> {
        self.ask(request).await
    }

    pub fn values(&self) -> AgentSettings {
        match self {
            Self::Here(control) => control.values(),
            Self::There { .. } => AgentSettings::default(),
        }
    }

    pub async fn commands(&self) -> Result<Vec<crate::model::SessionCommand>> {
        match self {
            Self::Here(control) => control.commands().await,
            Self::There { .. } => Ok(serde_json::from_value(
                self.ask(json!({"method": "commands"})).await?["commands"].clone(),
            )?),
        }
    }

    pub async fn stop_background(&self) -> Result<()> {
        self.ask(json!({"method": "stop_background"}))
            .await
            .map(drop)
    }

    pub async fn unqueue(&self, item: &str) -> Result<()> {
        self.ask(json!({"method": "unqueue", "item": item}))
            .await
            .map(drop)
    }

    pub async fn requeue(&self, item: &str, text: &str) -> Result<()> {
        self.ask(json!({"method": "requeue", "item": item, "text": text}))
            .await
            .map(drop)
    }

    pub async fn goal(&self) -> Result<Option<crate::live::Goal>> {
        Ok(serde_json::from_value(
            self.ask(json!({"method": "goal"})).await?["goal"].clone(),
        )?)
    }

    pub async fn set_goal(
        &self,
        objective: Option<&str>,
        status: Option<&str>,
        token_budget: Option<i64>,
    ) -> Result<crate::live::Goal> {
        Ok(serde_json::from_value(
            self.ask(
                json!({"method": "set_goal", "objective": objective, "status": status,
                "token_budget": token_budget}),
            )
            .await?["goal"]
                .clone(),
        )?)
    }

    pub async fn clear_goal(&self) -> Result<()> {
        self.ask(json!({"method": "clear_goal"})).await.map(drop)
    }

    pub async fn interrupt(&self) -> Result<bool> {
        Ok(self.ask(json!({"method": "interrupt"})).await?["interrupted"] == true)
    }

    pub async fn compact(&self) -> Result<()> {
        self.ask(json!({"method": "compact"})).await.map(drop)
    }

    pub async fn read(&self) -> Result<crate::agent_settings::NativeSettings> {
        match self {
            Self::Here(control) => control.read().await,
            Self::There { .. } => Ok(serde_json::from_value(
                self.ask(json!({"method": "settings"})).await?["settings"].clone(),
            )?),
        }
    }

    pub async fn apply(
        &self,
        patch: &AgentSettings,
        check: bool,
    ) -> Result<crate::agent_settings::NativeSettings> {
        match self {
            Self::Here(control) => control.apply(patch, check).await,
            Self::There { .. } => Ok(serde_json::from_value(
                self.ask(json!({"method": "settings", "values": patch.patch_json(),
                    "check": check}))
                    .await?["settings"]
                    .clone(),
            )?),
        }
    }
}

/// A pi session's control: its integration's socket here, or on the joined computer.
#[derive(Clone)]
pub(crate) enum PiControl {
    Here(sessions::PiDescriptor),
    There {
        hosts: Arc<crate::host_link::Links>,
        host: String,
        session: String,
        /// Its integration's control there, as the kernel last recorded it.
        descriptor: Option<String>,
    },
}

impl PiControl {
    pub async fn control(&self, request: Value) -> Result<Value> {
        match self {
            Self::Here(record) => sessions::control(record, request).await,
            Self::There {
                hosts,
                host,
                session,
                descriptor,
            } => {
                hosts
                    .call(
                        host,
                        "pi.control",
                        json!({"session_id": session, "descriptor": descriptor,
                            "request": request}),
                    )
                    .await
            }
        }
    }

    /// The integration instance it was found with, here; there, the computer checks it.
    pub fn instance_id(&self) -> Option<&str> {
        match self {
            Self::Here(record) => Some(&record.instance_id),
            Self::There { .. } => None,
        }
    }
}

/// A Claude session's runner: here, or on the joined computer.
#[derive(Clone)]
pub(crate) enum ClaudeControl {
    Here(crate::claude_runner::RunnerLink),
    There {
        hosts: Arc<crate::host_link::Links>,
        host: String,
        native: String,
        workspace: String,
        mode: crate::model::ClaudePermissionMode,
    },
}

impl ClaudeControl {
    async fn ask(&self, op: &str, params: Value) -> Result<Value> {
        match self {
            Self::Here(_) => unreachable!("asked only there"),
            Self::There {
                hosts,
                host,
                native,
                workspace,
                mode,
            } => {
                hosts
                    .call(
                        host,
                        "claude.control",
                        json!({"op": op, "native": native, "workspace": workspace,
                            "mode": mode, "params": params}),
                    )
                    .await
            }
        }
    }

    pub async fn request(&self, request: Value) -> Result<Value> {
        match self {
            Self::Here(link) => link.request(request).await,
            Self::There { .. } => self.ask("request", request).await,
        }
    }

    pub async fn describe(&self) -> Result<Value> {
        match self {
            Self::Here(link) => link.describe().await,
            Self::There { .. } => self.ask("describe", json!({})).await,
        }
    }

    pub async fn settings(
        &self,
        session_id: &str,
        patch: Option<&AgentSettings>,
        check: bool,
    ) -> Result<crate::agent_settings::NativeSettings> {
        match self {
            Self::Here(link) => link.settings(session_id, patch, check).await,
            Self::There { .. } => Ok(serde_json::from_value(
                self.ask(
                    "settings",
                    json!({"session_id": session_id, "patch": patch, "check": check}),
                )
                .await?,
            )?),
        }
    }
}

/// How a session waits for its computer.
fn offline() -> ChatSessionStatus {
    ChatSessionStatus {
        status: "attention".into(),
        reason: Some("Its computer is offline".into()),
    }
}

impl ChatRuntime {
    /// Whether a session runs on a joined computer: its host, then.
    pub(super) fn remote_host(&self, session: &ChatSession) -> Option<String> {
        session
            .host_id
            .clone()
            .filter(|host| Some(host.as_str()) != self.store.host())
    }

    /// Cold recovery after an acknowledged idle update on this session's own computer.
    /// The host proves the previous native process is gone before launching the same ID.
    pub(super) async fn restore_claude_on(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
        host: &str,
    ) -> Result<bool> {
        let mut locator = self.store.chat_session_locator(who, &session.id).await?;
        let previous = self
            .owned_mode(who, &session.id)
            .await?
            .context("The session is not owned")?;
        let mode = super::owned::restored_mode(&mut locator, previous)?;
        let checkpoint = locator["integration_update"].clone();
        let previous_instance = checkpoint["instance_id"]
            .as_str()
            .context("Missing update checkpoint")?;
        let revision = checkpoint["revision"]
            .as_str()
            .context("Missing update revision")?;
        let ready = self
            .hosts
            .call(
                host,
                "claude.restore",
                json!({
                    "native":session.native_session_id, "workspace":session.workspace,
                    "previous_instance":previous_instance, "session_id":session.id, "mode":mode,
                    "system_prompt":locator["system_prompt"], "settings":locator["settings"],
                    "harness":locator["harness"],
                }),
            )
            .await?;
        if ready["ready"] != true {
            return Ok(false);
        }
        let issued = if ready["rebind"] == true {
            // Prepare acknowledged: retain this native query and every delivery state.
            self.store
                .renew_owned_chat_session(who, &session.id)
                .await?
        } else {
            self.store
                .hire_chat_session(
                    who,
                    HireChatSession {
                        name: String::new(),
                        actor_id: session.actor_id.clone(),
                        harness: Harness::ClaudeCode,
                        native_session_id: session.native_session_id.clone(),
                        title: session.title.clone(),
                        workspace: session.workspace.clone(),
                        native_locator: locator,
                        resume: true,
                    },
                )
                .await?
        };
        self.store.place_session(&issued.session.id, host).await?;
        let result = self
            .hosts
            .call(
                host,
                "claude.bind",
                json!({
                    "native":session.native_session_id, "workspace":session.workspace, "mode":mode,
                    "session_id":issued.session.id, "token":issued.token, "resume":true,
                }),
            )
            .await;
        if let Err(error) = result {
            // The response is ambiguous: this token may already run the native query.
            // Keep it valid until a verified prepare allows a normal warm rebind.
            self.owned_attention(who, &issued.session.id, &error).await;
            return Err(error);
        }
        self.store
            .clear_integration_update(
                &session.id,
                &session.native_session_id,
                previous_instance,
                revision,
                session.host_id.as_deref(),
            )
            .await?;
        let current = self.store.chat_session(who, &session.id).await?;
        let _ = self.observe_session_settings(who, &current).await;
        self.changed();
        Ok(true)
    }

    /// Claude Code of a session at rest, started again on its own computer: its process ended
    /// there as the kernel asked, and nothing is to be stopped first.
    pub(super) async fn start_claude_on(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
        host: &str,
    ) -> Result<()> {
        let mut locator = self.store.chat_session_locator(who, &session.id).await?;
        let launched = self
            .owned_mode(who, &session.id)
            .await?
            .context("This is not an owned Claude session")?;
        let mode = super::owned::restored_mode(&mut locator, launched)?;
        let place = json!({"native": session.native_session_id, "workspace": session.workspace,
            "mode": mode});
        let mut launch = place.clone();
        for part in ["system_prompt", "settings", "harness"] {
            launch[part] = locator[part].clone();
        }
        self.hosts.call(host, "claude.launch", launch).await?;
        let issued = self
            .store
            .hire_chat_session(
                who,
                HireChatSession {
                    name: String::new(),
                    actor_id: session.actor_id.clone(),
                    harness: Harness::ClaudeCode,
                    native_session_id: session.native_session_id.clone(),
                    title: session.title.clone(),
                    workspace: session.workspace.clone(),
                    native_locator: locator,
                    resume: true,
                },
            )
            .await?;
        self.store.place_session(&issued.session.id, host).await?;
        let mut bind = place;
        bind["session_id"] = json!(issued.session.id);
        bind["token"] = json!(issued.token);
        bind["resume"] = json!(true);
        self.hosts.call(host, "claude.bind", bind).await?;
        let current = self.store.chat_session(who, &session.id).await?;
        let _ = self.observe_session_settings(who, &current).await;
        self.changed();
        Ok(())
    }

    /// A new Codex session on one of `who`'s joined computers: the computer starts the thread,
    /// the kernel issues its token, and the computer runs its adapter with it.
    pub async fn create_codex_on(
        &self,
        who: &ChatIdentity,
        input: CreateCodexSession,
        host: &str,
    ) -> Result<(Option<Actor>, ChatSession)> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        ensure!(
            self.store.host_person(host).await? == who.actor_id,
            Error::Forbidden
        );
        self.store
            .check_hire(who, Harness::Codex, input.actor_id.as_deref(), &input.name)
            .await?;
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        let workspace = self
            .folder_on(host, &input.workspace, input.worktree.as_deref())
            .await?;
        let settings = json!({"model": input.model, "effort": input.effort,
            "approval_policy": input.approval_policy, "sandbox": input.sandbox});
        let agent = input.actor_id.is_some() || !input.name.trim().is_empty();
        let started = self
            .hosts
            .call(
                host,
                "codex.start",
                json!({"workspace": workspace, "settings": settings, "agent": agent}),
            )
            .await?;
        let thread = started["thread_id"]
            .as_str()
            .context("The computer did not name the thread")?
            .to_owned();
        let issued = self
            .store
            .hire_chat_session(
                who,
                HireChatSession {
                    name: input.name,
                    actor_id: input.actor_id,
                    harness: Harness::Codex,
                    native_session_id: thread.clone(),
                    title: "Codex".into(),
                    workspace: started["cwd"].as_str().unwrap_or(&workspace).to_owned(),
                    native_locator: json!({"endpoint": started["endpoint"]}),
                    resume: false,
                },
            )
            .await
            .context(CodexStartFailure::Unlinked {
                thread_id: thread.clone(),
            })?;
        self.store.place_session(&issued.session.id, host).await?;
        self.changed();
        let bound = self
            .hosts
            .call(
                host,
                "codex.bind",
                json!({"pending": started["pending"], "session_id": issued.session.id,
                    "token": issued.token}),
            )
            .await;
        if let Err(error) = bound {
            self.store
                .fail_chat_link(who, &issued.session.id, crate::chat::LINK_FAILED)
                .await?;
            self.changed();
            return Err(error);
        }
        let session = self.store.chat_session(who, &issued.session.id).await?;
        Ok((issued.actor, session))
    }

    /// That `who` may start sessions on a joined computer: theirs.
    async fn may_start_on(&self, who: &ChatIdentity, host: &str) -> Result<()> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        ensure!(
            self.store.host_person(host).await? == who.actor_id,
            Error::Forbidden
        );
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        Ok(())
    }

    /// A new session's folder on a joined computer: the one named, or a new worktree there.
    async fn folder_on(
        &self,
        host: &str,
        workspace: &str,
        worktree: Option<&str>,
    ) -> Result<String> {
        let Some(worktree) = worktree else {
            return Ok(workspace.to_owned());
        };
        let made = self
            .hosts
            .call(
                host,
                "session.folder",
                json!({"workspace": workspace, "worktree": worktree}),
            )
            .await?;
        Ok(made["folder"]
            .as_str()
            .context("The computer did not name the worktree")?
            .to_owned())
    }

    /// A new pi session on one of `who`'s joined computers: the computer starts pi under its
    /// runner, the kernel issues its token, and the runner's integration links with it.
    pub async fn create_pi_on(
        &self,
        who: &ChatIdentity,
        input: crate::model::CreatePiSession,
        host: &str,
    ) -> Result<(Option<Actor>, ChatSession)> {
        self.may_start_on(who, host).await?;
        let workspace = self
            .folder_on(host, &input.workspace, input.worktree.as_deref())
            .await?;
        self.store
            .check_hire(who, Harness::Pi, input.actor_id.as_deref(), &input.name)
            .await?;
        let started = self
            .hosts
            .call(
                host,
                "pi.create",
                json!({"workspace": workspace,
                    "settings": {"model": input.model, "effort": input.effort}}),
            )
            .await?;
        let native = started["native_session_id"]
            .as_str()
            .context("The computer did not name the pi session")?
            .to_owned();
        let issued = self
            .store
            .hire_chat_session(
                who,
                HireChatSession {
                    name: input.name,
                    actor_id: input.actor_id,
                    harness: Harness::Pi,
                    native_session_id: native,
                    title: "pi".into(),
                    workspace: started["workspace"]
                        .as_str()
                        .unwrap_or(&workspace)
                        .to_owned(),
                    native_locator: started["native_locator"].clone(),
                    resume: false,
                },
            )
            .await?;
        self.store.place_session(&issued.session.id, host).await?;
        self.changed();
        let workspace = self.store.workspace_info().await?;
        let bound = async {
            let bound = self
                .hosts
                .call(
                    host,
                    "pi.bind",
                    json!({"pending": started["pending"], "token": issued.token,
                        "session_id": issued.session.id, "workspace_id": workspace.id}),
                )
                .await?;
            // Where its record is, there, for reading it through the computer.
            self.store
                .remember_pi_locator(
                    &issued.session.id,
                    &issued.session.native_session_id,
                    &bound["native_locator"],
                )
                .await?;
            anyhow::Ok(())
        }
        .await;
        if let Err(error) = bound {
            self.store
                .fail_chat_link(who, &issued.session.id, crate::chat::LINK_FAILED)
                .await?;
            self.changed();
            return Err(error);
        }
        let session = self.store.chat_session(who, &issued.session.id).await?;
        Ok((issued.actor, session))
    }

    /// A new Claude Code session on one of `who`'s joined computers, under a runner there.
    pub async fn create_claude_on(
        &self,
        who: &ChatIdentity,
        input: crate::model::CreateClaudeSession,
        host: &str,
    ) -> Result<(Option<Actor>, ChatSession)> {
        self.may_start_on(who, host).await?;
        let workspace = self
            .folder_on(host, &input.workspace, input.worktree.as_deref())
            .await?;
        self.store
            .check_hire(
                who,
                Harness::ClaudeCode,
                input.actor_id.as_deref(),
                &input.name,
            )
            .await?;
        let mode = input.permission_mode.unwrap_or_default();
        let native = uuid::Uuid::new_v4().to_string();
        let initial = json!({"model": input.model, "effort": input.effort});
        // The computer launches the runner first, in its folder as it names it; the kernel
        // then issues the session, and the runner binds to it.
        let launched = self
            .hosts
            .call(
                host,
                "claude.launch",
                json!({"native": native, "workspace": workspace, "mode": mode,
                    "system_prompt": "claude_code", "settings": initial}),
            )
            .await?;
        let workspace = launched["workspace"]
            .as_str()
            .context("The computer did not name the folder")?
            .to_owned();
        let place = json!({"native": native, "workspace": workspace, "mode": mode});
        let issued = self
            .store
            .hire_chat_session(
                who,
                HireChatSession {
                    name: input.name,
                    actor_id: input.actor_id,
                    harness: Harness::ClaudeCode,
                    native_session_id: native.clone(),
                    title: "Claude Code".into(),
                    workspace,
                    native_locator: json!({"kind":"claude-runner","permission_mode":mode,
                        "system_prompt":"claude_code","initial_settings":initial}),
                    resume: false,
                },
            )
            .await;
        let issued = match issued {
            Ok(issued) => issued,
            Err(error) => {
                let mut stop = place.clone();
                stop["session_id"] = json!("");
                let _ = self.hosts.call(host, "claude.stop", stop).await;
                return Err(error.into());
            }
        };
        self.store.place_session(&issued.session.id, host).await?;
        self.changed();
        let mut bind = place.clone();
        bind["session_id"] = json!(issued.session.id);
        bind["token"] = json!(issued.token);
        bind["resume"] = json!(false);
        if let Err(error) = self.hosts.call(host, "claude.bind", bind).await {
            self.store
                .fail_chat_link(who, &issued.session.id, crate::chat::LINK_FAILED)
                .await?;
            self.changed();
            return Err(error);
        }
        let session = self.store.chat_session(who, &issued.session.id).await?;
        Ok((issued.actor, session))
    }

    /// A fork of a session on a joined computer, made there with its harness's own fork, and
    /// opened as a new session there: without an agent, or with the one named.
    #[allow(clippy::too_many_arguments)]
    pub(super) async fn fork_on(
        &self,
        who: &ChatIdentity,
        host: &str,
        session: &ChatSession,
        before: Option<String>,
        title: String,
        name: &str,
        actor_id: Option<String>,
    ) -> Result<(Option<Actor>, ChatSession)> {
        let harness = match session.harness.as_str() {
            "codex" => Harness::Codex,
            "pi" => Harness::Pi,
            _ => Harness::ClaudeCode,
        };
        let hire = |native: String, workspace: String, native_locator: Value| HireChatSession {
            name: name.into(),
            actor_id: actor_id.clone(),
            harness,
            native_session_id: native,
            title: title.clone(),
            workspace,
            native_locator,
            resume: false,
        };
        let (issued, bind, op) = match harness {
            Harness::Codex => {
                let forked = self
                    .hosts
                    .call(
                        host,
                        "codex.fork",
                        json!({"thread_id": session.native_session_id, "before": before,
                            "workspace": session.workspace}),
                    )
                    .await?;
                let issued = self
                    .store
                    .hire_chat_session(
                        who,
                        hire(
                            forked["thread_id"]
                                .as_str()
                                .context("The computer did not name the fork")?
                                .to_owned(),
                            session.workspace.clone(),
                            json!({"endpoint": forked["endpoint"]}),
                        ),
                    )
                    .await?;
                let bind = json!({"pending": forked["pending"], "session_id": issued.session.id,
                    "token": issued.token});
                (issued, bind, "codex.bind")
            }
            Harness::Pi => {
                let locator = self.store.chat_session_locator(who, &session.id).await?;
                let forked = self
                    .hosts
                    .call(
                        host,
                        "pi.fork",
                        json!({"file": locator["session_file"], "workspace": session.workspace,
                            "before": before}),
                    )
                    .await?;
                let issued = self
                    .store
                    .hire_chat_session(
                        who,
                        hire(
                            forked["native_session_id"]
                                .as_str()
                                .context("The computer did not name the fork")?
                                .to_owned(),
                            session.workspace.clone(),
                            forked["native_locator"].clone(),
                        ),
                    )
                    .await?;
                let workspace = self.store.workspace_info().await?;
                let bind = json!({"pending": forked["pending"], "session_id": issued.session.id,
                    "token": issued.token, "workspace_id": workspace.id});
                (issued, bind, "pi.bind")
            }
            Harness::ClaudeCode => {
                let mode = self
                    .owned_mode(who, &session.id)
                    .await?
                    .context("Claude Code in a terminal is forked there")?;
                let forked = self
                    .hosts
                    .call(
                        host,
                        "claude.fork",
                        json!({"native": session.native_session_id,
                            "workspace": session.workspace, "before": before}),
                    )
                    .await?;
                let native = forked["native"]
                    .as_str()
                    .context("The computer did not name the fork")?
                    .to_owned();
                let place = json!({"native": native, "workspace": session.workspace,
                    "mode": mode});
                let mut launch = place.clone();
                launch["system_prompt"] = json!("claude_code");
                launch["settings"] = json!({});
                self.hosts.call(host, "claude.launch", launch).await?;
                let issued = self
                    .store
                    .hire_chat_session(
                        who,
                        hire(
                            native,
                            session.workspace.clone(),
                            json!({"kind":"claude-runner","permission_mode":mode,
                                "system_prompt":"claude_code"}),
                        ),
                    )
                    .await?;
                let mut bind = place;
                bind["session_id"] = json!(issued.session.id);
                bind["token"] = json!(issued.token);
                // The fork's history is in its transcript already: it continues from it.
                bind["resume"] = json!(true);
                (issued, bind, "claude.bind")
            }
        };
        self.store.place_session(&issued.session.id, host).await?;
        self.changed();
        let bound = self.hosts.call(host, op, bind).await;
        match bound {
            Ok(bound) if op == "pi.bind" => {
                self.store
                    .remember_pi_locator(
                        &issued.session.id,
                        &issued.session.native_session_id,
                        &bound["native_locator"],
                    )
                    .await?;
            }
            Ok(_) => {}
            Err(error) => {
                self.store
                    .fail_chat_link(who, &issued.session.id, crate::chat::LINK_FAILED)
                    .await?;
                self.changed();
                return Err(error);
            }
        }
        let forked = self.store.chat_session(who, &issued.session.id).await?;
        Ok((issued.actor, forked))
    }

    /// Stops a session on a joined computer: its adapter or runner there ends.
    pub(super) async fn stop_on(&self, host: &str, session: &ChatSession) -> Result<()> {
        let place = json!({"session_id": session.id, "native": session.native_session_id,
            "workspace": session.workspace});
        match session.harness.as_str() {
            "codex" => self.hosts.call(host, "codex.stop", place).await?,
            "pi" => self.hosts.call(host, "pi.stop", place).await?,
            _ => {
                let owner = ChatIdentity::person(&session.owner_id);
                let mut place = place;
                place["mode"] = json!(self.owned_mode(&owner, &session.id).await?);
                self.hosts.call(host, "claude.stop", place).await?
            }
        };
        Ok(())
    }

    /// A joined computer went offline: the Codex sessions whose adapters ran there wait for it.
    pub async fn host_gone(&self, host: &str) {
        let Ok(sessions) = self.store.all_sessions().await else {
            return;
        };
        for session in sessions {
            // One being linked as its computer left waits for it too.
            if session.host_id.as_deref() != Some(host)
                || session.stopped_at.is_some()
                || session.resting
                || session.status == "attention"
                || session.harness != "codex"
            {
                continue;
            }
            let owner = ChatIdentity::person(&session.owner_id);
            let _ = self
                .store
                .set_chat_session_status(&owner, &session.id, offline())
                .await;
        }
        self.changed();
    }

    /// What a session says of its link, as it stands: one whose computer has left meanwhile is
    /// not connected, whatever its adapter there still says.
    pub async fn link_status(&self, id: &str, said: ChatSessionStatus) -> ChatSessionStatus {
        let Ok(owner) = self.store.session_person(id).await else {
            return said;
        };
        let Ok(session) = self.store.chat_session(&owner, id).await else {
            return said;
        };
        match self.remote_host(&session) {
            // As in `host_gone`: Codex's adapter there is the one linked again as it comes back.
            Some(host)
                if session.harness == "codex"
                    && said.status == "connected"
                    && !self.hosts.online(&host).await =>
            {
                offline()
            }
            _ => said,
        }
    }

    /// The Codex sessions of a joined computer that has just connected, continued there with a
    /// new token each: the kernel or the computer may have restarted meanwhile.
    pub async fn relink_host(&self, host: &str) -> Result<()> {
        for session in self.store.all_sessions().await? {
            if session.host_id.as_deref() != Some(host)
                || session.stopped_at.is_some()
                || session.resting
                || session.harness != "codex"
            {
                continue;
            }
            let owner = ChatIdentity::person(&session.owner_id);
            if let Err(error) = self.continue_on(host, &session, true).await {
                tracing::warn!(
                    session_id = session.id,
                    error = format!("{error:#}"),
                    "A joined computer's session was not continued"
                );
                let _ = self
                    .store
                    .fail_chat_link(&owner, &session.id, crate::chat::LINK_FAILED)
                    .await;
            }
            self.changed();
        }
        Ok(())
    }

    /// A session on a joined computer, continued there with a new token: after a break, or
    /// as its person writes to it again.
    pub(super) async fn continue_on(
        &self,
        host: &str,
        session: &ChatSession,
        relink: bool,
    ) -> Result<(Option<Actor>, ChatSession)> {
        // One the owner has not stopped is continued as it is, whoever asks.
        let relink = relink || session.stopped_at.is_none();
        match session.harness.as_str() {
            "codex" => self.continue_codex_on(host, session, relink).await,
            "pi" => self.continue_pi_on(host, session, relink).await,
            _ => self.continue_claude_on(host, session).await,
        }
    }

    /// pi on a joined computer: the runner that still holds the session there, else a new one
    /// on its saved file, takes the new token.
    async fn continue_pi_on(
        &self,
        host: &str,
        session: &ChatSession,
        relink: bool,
    ) -> Result<(Option<Actor>, ChatSession)> {
        let owner = ChatIdentity::person(&session.owner_id);
        let locator = self.store.chat_session_locator(&owner, &session.id).await?;
        let resumed = self
            .hosts
            .call(
                host,
                "pi.resume",
                json!({"native": session.native_session_id, "workspace": session.workspace,
                    "locator": locator}),
            )
            .await?;
        let issued = self
            .store
            .hire_chat_session(
                &owner,
                HireChatSession {
                    name: String::new(),
                    actor_id: session.actor_id.clone(),
                    harness: Harness::Pi,
                    native_session_id: session.native_session_id.clone(),
                    title: session.title.clone(),
                    workspace: session.workspace.clone(),
                    native_locator: locator,
                    resume: relink,
                },
            )
            .await?;
        self.store.place_session(&issued.session.id, host).await?;
        self.changed();
        let workspace = self.store.workspace_info().await?;
        let bound = async {
            let bound = self
                .hosts
                .call(
                    host,
                    "pi.bind",
                    json!({"pending": resumed["pending"], "token": issued.token,
                        "session_id": issued.session.id, "workspace_id": workspace.id,
                        "resume": relink}),
                )
                .await?;
            self.store
                .remember_pi_locator(
                    &issued.session.id,
                    &issued.session.native_session_id,
                    &bound["native_locator"],
                )
                .await?;
            anyhow::Ok(())
        }
        .await;
        if let Err(error) = bound {
            self.store
                .fail_chat_link(&owner, &issued.session.id, crate::chat::LINK_FAILED)
                .await?;
            self.changed();
            return Err(error);
        }
        let session = self.store.chat_session(&owner, &issued.session.id).await?;
        Ok((issued.actor, session))
    }

    /// Claude Code on a joined computer, started again there on its saved session with the
    /// permissions it last had: a runner still there is ended first, as on this computer.
    async fn continue_claude_on(
        &self,
        host: &str,
        session: &ChatSession,
    ) -> Result<(Option<Actor>, ChatSession)> {
        let owner = ChatIdentity::person(&session.owner_id);
        let launched = self
            .owned_mode(&owner, &session.id)
            .await?
            .context("This is not an owned Claude session")?;
        let place = |mode| {
            json!({"native": session.native_session_id, "workspace": session.workspace,
                "mode": mode})
        };
        let mut stop = place(launched);
        stop["session_id"] = json!(session.id);
        // Nothing may be running it there: that is no reason not to start it.
        let _ = self.hosts.call(host, "claude.stop", stop).await;
        if session.stopped_at.is_none() {
            self.store.stop_chat_session(&owner, &session.id).await?;
        }
        let mut locator = self.store.chat_session_locator(&owner, &session.id).await?;
        let mode = super::owned::restored_mode(&mut locator, launched)?;
        let mut launch = place(mode);
        launch["system_prompt"] = locator["system_prompt"].clone();
        launch["settings"] = locator["settings"].clone();
        launch["harness"] = locator["harness"].clone();
        self.hosts.call(host, "claude.launch", launch).await?;
        let issued = self
            .store
            .hire_chat_session(
                &owner,
                HireChatSession {
                    name: String::new(),
                    actor_id: session.actor_id.clone(),
                    harness: Harness::ClaudeCode,
                    native_session_id: session.native_session_id.clone(),
                    title: session.title.clone(),
                    workspace: session.workspace.clone(),
                    native_locator: locator,
                    resume: false,
                },
            )
            .await?;
        self.store.place_session(&issued.session.id, host).await?;
        self.changed();
        let mut bind = place(mode);
        bind["session_id"] = json!(issued.session.id);
        bind["token"] = json!(issued.token);
        bind["resume"] = json!(true);
        if let Err(error) = self.hosts.call(host, "claude.bind", bind).await {
            self.owned_attention(&owner, &issued.session.id, &error)
                .await;
            return Err(error);
        }
        let session = self.store.chat_session(&owner, &issued.session.id).await?;
        let _ = self.observe_session_settings(&owner, &session).await;
        self.changed();
        Ok((issued.actor, session))
    }

    /// Codex on a joined computer: its thread continued there, under a new adapter.
    async fn continue_codex_on(
        &self,
        host: &str,
        session: &ChatSession,
        relink: bool,
    ) -> Result<(Option<Actor>, ChatSession)> {
        let owner = ChatIdentity::person(&session.owner_id);
        let resumed = self
            .hosts
            .call(
                host,
                "codex.resume",
                json!({"thread_id": session.native_session_id, "workspace": session.workspace}),
            )
            .await?;
        // What the computer was running for it before ends: the new token replaces it.
        self.hosts
            .call(host, "codex.stop", json!({"session_id": session.id}))
            .await?;
        let issued = self
            .store
            .hire_chat_session(
                &owner,
                HireChatSession {
                    name: String::new(),
                    actor_id: session.actor_id.clone(),
                    harness: Harness::Codex,
                    native_session_id: session.native_session_id.clone(),
                    title: session.title.clone(),
                    workspace: session.workspace.clone(),
                    native_locator: json!({"endpoint": resumed["endpoint"]}),
                    resume: relink,
                },
            )
            .await?;
        self.store.place_session(&issued.session.id, host).await?;
        self.changed();
        let locator = self
            .store
            .chat_session_locator(&owner, &issued.session.id)
            .await?;
        self.hosts
            .call(
                host,
                "codex.bind",
                json!({"pending": resumed["pending"], "session_id": issued.session.id,
                    "token": issued.token, "ways": locator["harness"]["ways"]}),
            )
            .await?;
        let session = self.store.chat_session(&owner, &issued.session.id).await?;
        Ok((issued.actor, session))
    }
}

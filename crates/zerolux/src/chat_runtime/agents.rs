//! Writing to an agent rather than to one of its sessions: the agent works in its own
//! folder, its last session there goes on, and its sessions read one after another as one
//! thread. Nothing here is a second kind of session: every chapter is a native one.

use super::*;
use crate::model::{
    CreateClaudeSession, CreateCodexSession, CreatePiSession, InputImage, InputMode,
};
use serde::Serialize;

/// One of an agent's sessions, as a chapter of its thread.
#[derive(Debug, Clone, Serialize)]
pub struct Chapter {
    pub session_id: String,
    pub folder: String,
    pub harness: String,
    pub status: String,
    pub stopped: bool,
    pub started_at: i64,
    /// When its record last grew; when it started, until it has one.
    pub last_at: i64,
    pub title: String,
}

/// What writing to an agent did: the session that took it, whether it was just started, and
/// the input waiting in ZeroLux's queue when the session could not take it at once.
pub struct Written {
    pub session: ChatSession,
    pub created: bool,
    pub queued: Option<crate::queue::Queued>,
    /// The id ZeroLux keeps the words by, handed to the harness, until the session has them.
    pub kept: Option<String>,
}

fn last_at(session: &ChatSession) -> i64 {
    session.tail.output_at.unwrap_or(session.created_at)
}

impl ChatRuntime {
    /// The folder an agent works in when it is written to: its own, or the workspace's until
    /// it has one.
    async fn agent_folder(&self, agent: &Actor) -> Result<String> {
        if let Some(folder) = agent.folder.as_deref().filter(|folder| !folder.is_empty()) {
            return Ok(folder.to_owned());
        }
        Ok(self
            .store
            .project_folder()
            .await?
            .ok_or_else(|| Error::Invalid("Choose a folder for this agent".into()))?
            .to_string_lossy()
            .into_owned())
    }

    /// The agent's own sessions on this computer, oldest first: not those it delegated work
    /// to, nor those put away.
    async fn agent_sessions(&self, who: &ChatIdentity, agent: &Actor) -> Result<Vec<ChatSession>> {
        let mut sessions: Vec<ChatSession> =
            crate::native_output::with_tails(self.store.sessions(who).await?)
                .into_iter()
                .filter(|session| {
                    session.actor_id.as_deref() == Some(agent.id.as_str())
                        && session.archived_at.is_none()
                        && session.parent_session_id.is_none()
                        && session.host_id.as_deref() == self.store.host()
                })
                .collect();
        sessions.sort_by_key(|session| (session.created_at, session.id.clone()));
        Ok(sessions)
    }

    /// The session writing to the agent now would reach: in `folder`, its main one, else the
    /// one that last did something.
    fn current<'a>(
        sessions: &'a [ChatSession],
        folder: &str,
        main: Option<&str>,
    ) -> Option<&'a ChatSession> {
        sessions
            .iter()
            .filter(|session| session.workspace.same_as(folder))
            .max_by_key(|session| {
                (
                    main == Some(session.id.as_str()),
                    last_at(session),
                    session.created_at,
                )
            })
    }

    /// Makes a session its agent's main one: its chats and the words written to it go there.
    pub async fn set_main_session(
        &self,
        who: &ChatIdentity,
        id: &str,
        session: &str,
    ) -> Result<Actor> {
        let actor = self.store.set_main_session(who, id, session).await?;
        self.changed();
        Ok(actor)
    }

    /// The folder one's agent works in from now on.
    pub async fn set_agent_folder(
        &self,
        who: &ChatIdentity,
        id: &str,
        folder: &str,
    ) -> Result<Actor> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        let folder = workspace_dir(folder)?;
        let actor = self.store.set_agent_folder(who, id, &folder).await?;
        self.changed();
        Ok(actor)
    }

    /// The agent's thread: its sessions as chapters, oldest first, and the one that writing
    /// to it now would reach.
    pub async fn agent_thread(
        &self,
        who: &ChatIdentity,
        id: &str,
    ) -> Result<(Vec<Chapter>, Option<String>)> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        let agent = self.store.settings_actor(who, id).await?;
        let sessions = self.agent_sessions(who, &agent).await?;
        let current = match self.agent_folder(&agent).await {
            Ok(folder) => Self::current(&sessions, &folder, agent.main_session_id.as_deref())
                .map(|session| session.id.clone()),
            Err(_) => None,
        };
        let chapters = sessions
            .iter()
            .map(|session| Chapter {
                session_id: session.id.clone(),
                folder: session.workspace.clone(),
                harness: session.harness.clone(),
                status: session.status.clone(),
                stopped: session.stopped_at.is_some(),
                started_at: session.created_at,
                last_at: last_at(session),
                title: session.title.clone(),
            })
            .collect();
        Ok((chapters, current))
    }

    /// The person's words to one of their agents. It works in `folder`, which becomes its
    /// own, or in the folder it already has; its main or last session there takes them, started
    /// again by this very writing if it was stopped, and a new one is made when it has none
    /// there or `new` asks for one. Then the input goes as to any session.
    #[allow(clippy::too_many_arguments)]
    pub async fn write_to_agent(
        &self,
        who: &ChatIdentity,
        id: &str,
        text: &str,
        mode: InputMode,
        images: &[InputImage],
        folder: Option<&str>,
        new: bool,
    ) -> Result<Written> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        if text.trim().is_empty() && images.is_empty() {
            return Err(Error::Invalid("Write something, or send an image".into()).into());
        }
        let mut agent = self.store.settings_actor(who, id).await?;
        if let Some(folder) = folder {
            agent = self.set_agent_folder(who, id, folder).await?;
        }
        let folder = self.agent_folder(&agent).await?;
        let sessions = self.agent_sessions(who, &agent).await?;
        let last = (!new)
            .then(|| Self::current(&sessions, &folder, agent.main_session_id.as_deref()).cloned())
            .flatten();
        let (session, created) = match last {
            Some(session) => (session, false),
            None => {
                let actor_id = Some(agent.id.clone());
                let workspace = folder.clone();
                let (_, mut session) = match agent.harness.as_deref() {
                    Some("pi") => {
                        self.create_pi(
                            who,
                            CreatePiSession {
                                name: String::new(),
                                actor_id,
                                workspace,
                                worktree: None,
                                model: None,
                                effort: None,
                                host: None,
                            },
                        )
                        .await?
                    }
                    Some("codex") => {
                        self.create_codex(
                            who,
                            CreateCodexSession {
                                name: String::new(),
                                actor_id,
                                workspace,
                                worktree: None,
                                approval_policy: None,
                                sandbox: None,
                                model: None,
                                effort: None,
                                host: None,
                            },
                        )
                        .await?
                    }
                    Some("claude-code") => {
                        self.create_claude(
                            who,
                            CreateClaudeSession {
                                name: String::new(),
                                actor_id,
                                workspace,
                                worktree: None,
                                permission_mode: None,
                                model: None,
                                effort: None,
                                host: None,
                            },
                        )
                        .await?
                    }
                    _ => bail!(Error::Invalid("This agent has no harness to run".into())),
                };
                self.store.mark_created(&mut session).await?;
                (session, true)
            }
        };
        // Written to, a stopped session goes on: there is no Resume to press first. One that
        // does not go on keeps the words in its queue, as when they are written to it.
        let taken = self.write(who, &session.id, text, mode, images).await?;
        // As it is after taking the words: connecting again, working, or waiting.
        let session = self.store.chat_session(who, &session.id).await?;
        Ok(Written {
            session,
            created,
            queued: taken.queued,
            kept: taken.kept,
        })
    }
}

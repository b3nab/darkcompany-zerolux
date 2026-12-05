//! Programs an extension runs in a session's folder, on the computer the session runs on.
use std::collections::BTreeMap;

use super::*;
use crate::chat::Access;
use serde_json::json;

/// A program to run beside a session, as an extension asks for it.
#[derive(Debug, serde::Deserialize)]
pub struct SessionRun {
    /// Who the extension runs it for, as its action was told: a person, an agent's session,
    /// or nobody when it acts of its own.
    #[serde(default)]
    pub caller: Value,
    pub session_id: String,
    /// Found on that computer's PATH: no shell reads it.
    pub program: String,
    #[serde(default)]
    pub args: Vec<String>,
    /// What the program reads from its standard input.
    #[serde(default)]
    pub input: Option<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    /// How long it may run; a minute when not said.
    #[serde(default)]
    pub seconds: Option<u64>,
    /// `read` when the program changes nothing; `write` when not said.
    #[serde(default)]
    pub access: Option<String>,
}

impl ChatRuntime {
    /// Runs it where the session works: `{code, stdout, stderr}`, whole. A person must be able
    /// to read, or to write, the session; an agent's session runs programs beside itself only.
    pub async fn run_in_session(&self, run: SessionRun) -> Result<Value> {
        let need = match run.access.as_deref() {
            None | Some("write") => Access::Write,
            Some("read") => Access::Read,
            Some(_) => bail!(Error::Invalid("A program reads or writes".into())),
        };
        ensure!(
            !run.program.trim().is_empty(),
            Error::Invalid("Name the program".into())
        );
        let of = |key: &str| run.caller[key].as_str().filter(|value| !value.is_empty());
        let owner = match (of("session_id"), of("actor_id")) {
            (Some(own), _) => {
                ensure!(own == run.session_id, Error::Forbidden);
                self.store.session_person(&run.session_id).await?
            }
            (None, Some(person)) => {
                self.store
                    .acting_for(&ChatIdentity::person(person), &run.session_id, need)
                    .await?
            }
            // The extension itself, as on a trigger: what it uses was told to its people.
            (None, None) => self.store.session_person(&run.session_id).await?,
        };
        let session = self.store.chat_session(&owner, &run.session_id).await?;
        let seconds = run.seconds.unwrap_or(60).max(1);
        let params = json!({"program": run.program, "args": run.args, "input": run.input,
            "env": run.env, "seconds": seconds});
        match self.remote_host(&session) {
            None => {
                crate::host_ops::folder("run", std::path::Path::new(&session.workspace), &params)
                    .await
            }
            // Its computer is given a little longer than the program, to answer for it.
            Some(host) => {
                self.hosts
                    .call_within(
                        &host,
                        "folder",
                        json!({"op": "run", "folder": session.workspace, "params": params}),
                        std::time::Duration::from_secs(seconds + 15),
                    )
                    .await
            }
        }
    }
}

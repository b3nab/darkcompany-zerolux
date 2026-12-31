//! The commands pi and Codex keep for their own terminals. Neither lists them to who runs it
//! without one, nor runs one it is sent: they would reach the model as words. ZeroLux does what
//! each does by the harness's public functions, or by its own control for the same thing. A
//! command the harness comes to offer itself is its own again: what it lists always wins.
use super::settings::Control;
use super::*;
use crate::model::{AgentSettings, GoalChange, InputMode, SessionCommand};
use serde_json::json;

const RELOAD: &str = "reload-v1";
const HOLDS: &str = "harness-v1";

/// How the kernel runs one.
#[derive(Clone, Copy, PartialEq)]
enum Run {
    /// The harness's adapter takes it as it is written, in its place among the inputs.
    Adapter,
    Reload,
    Compact,
    Model,
    Effort,
    Goal,
    Plan,
    Fast,
    StopBackground,
    /// Written to the agent for its person.
    Words(&'static str),
    /// Only the app that shows the session does it.
    App,
}

struct Command {
    name: &'static str,
    about: &'static str,
    hint: Option<&'static str>,
    /// The app's own control that does the same, for the command alone.
    does: Option<&'static str>,
    run: Run,
}

const fn runs(name: &'static str, about: &'static str, run: Run) -> Command {
    Command {
        name,
        about,
        hint: None,
        does: None,
        run,
    }
}
const fn opens(name: &'static str, about: &'static str, does: &'static str) -> Command {
    Command {
        name,
        about,
        hint: None,
        does: Some(does),
        run: Run::App,
    }
}
impl Command {
    const fn takes(mut self, hint: &'static str) -> Self {
        self.hint = Some(hint);
        self
    }
    /// With words after it, the kernel runs it.
    const fn with_words(mut self, run: Run) -> Self {
        self.run = run;
        self
    }
}

const PI: &[Command] = &[
    runs(
        "reload",
        "Read extensions, skills, prompts and context files again",
        Run::Reload,
    ),
    runs("compact", "Summarize the older work", Run::Compact).takes("what to keep"),
    opens("model", "Choose the model", "model")
        .takes("which one")
        .with_words(Run::Model),
    opens("thinking", "Choose how hard it thinks", "model")
        .takes("level")
        .with_words(Run::Effort),
    opens("name", "Rename the session", "rename").takes("new name"),
    opens("new", "Start another session", "new"),
    opens("resume", "Open another session", "sessions"),
    opens("fork", "Go on from here in another session", "fork"),
    opens("clone", "Go on from here in another session", "fork"),
    opens("session", "What the session is and has used", "overview"),
    opens("copy", "Copy the last answer", "copy"),
    opens("export", "Save the session as a page", "export"),
    opens("login", "Accounts of this computer", "accounts"),
    opens("logout", "Accounts of this computer", "accounts"),
];
/// Of pi's terminal alone, with what one takes after it.
const PI_TERMINAL: &[&str] = &[
    "settings",
    "scoped-models",
    "tree",
    "import <file>",
    "share",
    "bug <what>",
    "trust",
    "hotkeys",
    "changelog",
    "quit",
];

const CODEX: &[Command] = &[
    runs(
        "review",
        "Review the changes, a branch or a commit",
        Run::Adapter,
    )
    .takes("what to look at"),
    runs("compact", "Summarize the older work", Run::Compact),
    opens("goal", "What it works toward, turn after turn", "overview")
        .takes("goal, pause, resume or clear")
        .with_words(Run::Goal),
    runs("plan", "Plan before anything, or stop planning", Run::Plan).takes("what to plan"),
    runs("fast", "Answer sooner, for more usage", Run::Fast).takes("on or off"),
    runs(
        "init",
        "Write an AGENTS.md for this folder",
        Run::Words(
            "Write an AGENTS.md at the root of this folder: what one who works here needs to \
             know of how it is organized, how to build, check and test it, and its conventions, \
             as the files here show them. Keep it short. If there is one already, improve it.",
        ),
    ),
    opens("model", "Choose the model and how hard it thinks", "model")
        .takes("which one")
        .with_words(Run::Model),
    opens(
        "permissions",
        "Choose what it may do without asking",
        "mode",
    ),
    opens("rename", "Rename the session", "rename").takes("new name"),
    opens("new", "Start another session", "new"),
    opens("clear", "Start another session", "new"),
    opens("resume", "Open another session", "sessions"),
    opens("fork", "Go on from here in another session", "fork"),
    opens("archive", "Archive the session", "archive"),
    opens(
        "side",
        "Ask on the side, without touching the session",
        "aside",
    ),
    opens(
        "btw",
        "Ask on the side, without touching the session",
        "aside",
    ),
    opens("diff", "What changed in its folder", "changes"),
    opens("mention", "Name a file", "file"),
    opens("copy", "Copy the last answer", "copy"),
    opens("status", "What the session is and has used", "overview"),
    opens("usage", "What your plan has left", "usage"),
    opens("mcp", "Its MCP servers", "overview"),
    opens("skills", "Its skills", "overview"),
    opens("hooks", "Its hooks", "overview"),
    opens("subagents", "The agents it started", "overview"),
    opens("ps", "Commands running in the background", "background"),
    runs(
        "stop",
        "Stop the commands running in the background",
        Run::StopBackground,
    ),
    opens("logout", "Accounts of this computer", "accounts"),
];
/// Of Codex's terminal alone, with what one takes after it.
const CODEX_TERMINAL: &[&str] = &[
    "presets",
    "daybreak",
    "ide",
    "keymap",
    "vim",
    "setup-default-sandbox",
    "experimental",
    "approve",
    "memories",
    "import",
    "delete",
    "worktree <name>",
    "app",
    "config",
    "recap",
    "voice",
    "persistent",
    "agents",
    "dot",
    "export <file>",
    "raw",
    "tui",
    "daemon",
    "rc",
    "remote",
    "warnings",
    "cd <folder>",
    "pwd",
    "cwd",
    "debug-config",
    "title",
    "statusline",
    "theme",
    "pets",
    "pet",
    "apps",
    "plugins",
    "quit",
    "exit",
    "feedback",
    "rollout",
];

/// The name of a command written with what it takes.
fn name(written: &str) -> &str {
    written.split(' ').next().unwrap_or_default()
}

/// What ZeroLux does for a harness's own terminal, and what is only there.
fn of(harness: &str) -> (&'static [Command], &'static [&'static str]) {
    match harness {
        "pi" => (PI, PI_TERMINAL),
        "codex" => (CODEX, CODEX_TERMINAL),
        // Claude Code lists all it runs, and says itself what is only for its terminal.
        _ => (&[], &[]),
    }
}

/// The commands of a session, as its box offers them.
#[derive(Debug, PartialEq, serde::Serialize)]
pub struct Commands {
    pub commands: Vec<SessionCommand>,
    /// The harness's commands that are of its own terminal alone, by name.
    pub elsewhere: Vec<String>,
}

/// What the harness offers, and what ZeroLux does in the place of the rest of its commands.
fn joined(harness: &str, offered: Vec<SessionCommand>) -> Commands {
    let (own, terminal) = of(harness);
    let its = |name: &str| {
        offered
            .iter()
            .any(|command| command.invoke.strip_prefix('/') == Some(name))
    };
    let elsewhere = terminal
        .iter()
        .map(|written| name(written))
        .filter(|name| !its(name))
        .map(str::to_owned)
        .collect();
    let own: Vec<_> = own
        .iter()
        .filter(|command| !its(command.name))
        .map(|command| SessionCommand {
            name: command.name.into(),
            description: command.about.into(),
            argument_hint: command.hint.map(str::to_owned),
            invoke: format!("/{}", command.name),
            does: command.does.map(str::to_owned),
            runs: !matches!(command.run, Run::App | Run::Adapter),
        })
        .collect();
    Commands {
        commands: own.into_iter().chain(offered).collect(),
        elsewhere,
    }
}

/// `/name` and what follows it, where a text is a command.
fn typed(text: &str) -> Option<(String, &str)> {
    let rest = text.trim().strip_prefix('/')?;
    let (name, args) = rest
        .split_once(char::is_whitespace)
        .map_or((rest, ""), |(name, args)| (name, args.trim()));
    (!name.is_empty()).then(|| (name.to_lowercase(), args))
}

impl ChatRuntime {
    /// The commands and skills the session's harness offers, as they are typed, and those
    /// ZeroLux does for it.
    pub async fn offered(&self, who: &ChatIdentity, id: &str) -> Result<Commands> {
        let harness = self.store.chat_session(who, id).await?.harness;
        Ok(joined(&harness, self.commands(who, id).await?))
    }

    /// Runs a command of the harness's own terminal that a person wrote; none for all other
    /// words, and for a command the harness takes itself.
    pub(super) async fn translated(
        &self,
        who: &ChatIdentity,
        id: &str,
        text: &str,
    ) -> Result<Option<Taken>> {
        let Some((named, args)) = typed(text) else {
            return Ok(None);
        };
        let session = self.store.chat_session(who, id).await?;
        let (own, terminal) = of(&session.harness);
        // One that takes nothing after it, with words after it, begins a sentence.
        let takes = |hint: bool| args.is_empty() || hint;
        let command = own.iter().find(|command| command.name == named);
        let known = match command {
            Some(command) => takes(command.hint.is_some()),
            None => terminal
                .iter()
                .any(|written| name(written) == named && takes(written.contains(' '))),
        };
        if !known {
            return Ok(None);
        }
        let its = self
            .commands(who, id)
            .await?
            .iter()
            .any(|offered| offered.invoke.strip_prefix('/') == Some(&named));
        if its {
            return Ok(None);
        }
        // Alone, one that opens a control of the app is the app's to open.
        let run = command
            .filter(|command| command.does.is_none() || !args.is_empty())
            .map_or(Run::App, |command| command.run);
        let done = match run {
            Run::Adapter => return Ok(None),
            Run::App => Err(Error::Invalid(format!("/{named} is not available here")).into()),
            Run::Words(words) => {
                return self
                    .write_words(who, id, words, InputMode::Queue, &[])
                    .await
                    .map(Some);
            }
            Run::Reload => self.reload_harness(who, id).await,
            // A session in a terminal is written to for these, by the way that led here.
            Run::Compact => Box::pin(self.compact(who, id, Some(args))).await,
            Run::Model => self.choose_model(who, id, args).await,
            Run::Effort => {
                let effort = AgentSettings {
                    effort: Some(args.to_lowercase()),
                    ..Default::default()
                };
                self.change_session_settings(who, id, effort)
                    .await
                    .map(drop)
            }
            Run::Goal => self.write_goal(who, id, args).await,
            Run::Plan => {
                self.plan(who, id, args.is_empty()).await?;
                if !args.is_empty() {
                    return self
                        .write_words(who, id, args, InputMode::Queue, &[])
                        .await
                        .map(Some);
                }
                Ok(())
            }
            Run::Fast => self.go_fast(who, id, args).await,
            Run::StopBackground => self.stop_all_background(who, id).await,
        };
        done.map(|()| {
            Some(Taken {
                ran: true,
                ..Default::default()
            })
        })
    }

    /// pi reads its extensions, skills, prompts and context files again, once its turn ends.
    async fn reload_harness(&self, who: &ChatIdentity, id: &str) -> Result<()> {
        let session = self
            .going(who, self.store.chat_session(who, id).await?)
            .await?;
        let Control::Pi(record) = self.native_control(who, &session, RELOAD).await? else {
            bail!("This harness does not reload");
        };
        record
            .control(json!({"method":"reload","link_id":session.id}))
            .await
            .map(drop)
    }

    async fn choose_model(&self, who: &ChatIdentity, id: &str, named: &str) -> Result<()> {
        let models = self.session_settings(who, id).await?.models;
        let same = |said: &str| said.eq_ignore_ascii_case(named);
        let model = models
            .iter()
            .find(|model| same(&model.value))
            .or_else(|| {
                models.iter().find(|model| {
                    same(&model.label)
                        || model.value.split_once('/').is_some_and(|(_, id)| same(id))
                })
            })
            .ok_or_else(|| Error::Invalid(format!("No model is called {named}")))?;
        let model = AgentSettings {
            model: Some(model.value.clone()),
            ..Default::default()
        };
        self.change_session_settings(who, id, model).await.map(drop)
    }

    async fn write_goal(&self, who: &ChatIdentity, id: &str, said: &str) -> Result<()> {
        let status = |status: &str| {
            Some(GoalChange {
                objective: None,
                status: Some(status.into()),
                token_budget: None,
            })
        };
        let (change, clear) = match said {
            "clear" => (None, true),
            "pause" => (status("paused"), false),
            "resume" => (status("active"), false),
            objective => (
                Some(GoalChange {
                    objective: Some(objective.into()),
                    status: Some("active".into()),
                    token_budget: None,
                }),
                false,
            ),
        };
        Box::pin(self.goal(who, id, change, clear)).await.map(drop)
    }

    /// Planning first; with `turning`, acting again when it plans already.
    async fn plan(&self, who: &ChatIdentity, id: &str, turning: bool) -> Result<()> {
        let now = self
            .session_settings(who, id)
            .await?
            .values
            .collaboration_mode;
        let mode = if turning && now.as_deref() == Some("plan") {
            "default"
        } else {
            "plan"
        };
        let mode = AgentSettings {
            collaboration_mode: Some(mode.into()),
            ..Default::default()
        };
        self.change_session_settings(who, id, mode).await.map(drop)
    }

    async fn go_fast(&self, who: &ChatIdentity, id: &str, said: &str) -> Result<()> {
        let on = match said {
            "on" => true,
            "off" => false,
            "" => {
                let state = self.harness(who, id).await?;
                let way = state["ways"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .find(|way| way["key"] == "fast")
                    .ok_or_else(|| Error::Invalid("This model has one speed".into()))?;
                way["value"] != true
            }
            _ => return Err(Error::Invalid("Write /fast on or /fast off".into()).into()),
        };
        self.change_harness(who, id, json!({"way": "fast", "value": on}))
            .await
            .map(drop)
    }

    /// What its harness left running, and what ZeroLux runs for it.
    async fn stop_all_background(&self, who: &ChatIdentity, id: &str) -> Result<()> {
        let session = self
            .going(who, self.store.chat_session(who, id).await?)
            .await?;
        if let Control::Codex(control) = self.native_control(who, &session, HOLDS).await? {
            control.stop_background().await?;
        }
        for command in self.background_commands(who, id).await? {
            if command.status == "running" {
                self.stop_background(who, &command.id).await?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn offered(name: &str) -> SessionCommand {
        SessionCommand {
            name: name.into(),
            description: "its own".into(),
            argument_hint: None,
            invoke: format!("/{name}"),
            does: None,
            runs: false,
        }
    }

    #[test]
    fn what_a_harness_offers_is_its_own_and_the_rest_of_its_commands_is_done_for_it() {
        let named = |commands: &Commands, name: &str| {
            commands
                .commands
                .iter()
                .filter(|command| command.name == name)
                .cloned()
                .collect::<Vec<_>>()
        };
        let pi = joined("pi", vec![offered("mcp")]);
        assert!(named(&pi, "reload")[0].runs);
        assert_eq!(named(&pi, "model")[0].does.as_deref(), Some("model"));
        assert!(pi.elsewhere.iter().any(|name| name == "tree"));
        // Once it offers them itself, they are done by it alone.
        let later = joined("pi", vec![offered("reload"), offered("tree")]);
        assert_eq!(named(&later, "reload"), [offered("reload")]);
        assert_eq!(named(&later, "tree"), [offered("tree")]);
        assert!(!later.elsewhere.iter().any(|name| name == "tree"));
        // Claude Code lists what it runs, and says itself what it does not.
        let claude = joined("claude-code", vec![offered("compact")]);
        assert_eq!(claude.commands, [offered("compact")]);
        assert_eq!(claude.elsewhere, Vec::<String>::new());
    }

    #[test]
    fn a_command_is_written_once_and_named_as_it_is_typed() {
        for harness in ["pi", "codex"] {
            let (own, terminal) = of(harness);
            let mut names: Vec<_> = own.iter().map(|command| command.name).collect();
            names.extend(terminal.iter().map(|written| name(written)));
            let all = names.len();
            names.sort_unstable();
            names.dedup();
            assert_eq!(names.len(), all, "{harness}");
            assert!(
                own.iter()
                    .all(|command| command.does.is_some() || command.run != Run::App)
            );
        }
        assert_eq!(typed(" /Model  gpt-6 \n"), Some(("model".into(), "gpt-6")));
        assert_eq!(typed("/reload"), Some(("reload".into(), "")));
        assert_eq!(typed("see /reload"), None);
        assert_eq!(typed("/"), None);
    }
}

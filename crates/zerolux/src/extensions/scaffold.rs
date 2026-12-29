//! A new extension, ready to run: its manifest, a first action, and the SDK of its language in
//! one file beside it, so it needs nothing from a registry.

use std::{
    io::Write,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, bail};

use super::manifest::{FILE, Manifest};

/// The SDKs, as one file each, carried by the kernel.
const TYPESCRIPT_SDK: &str = include_str!("../../../../packages/extension-sdk/src/index.ts");
const PYTHON_SDK: &str = include_str!("../../../../packages/extension-sdk/python/zerolux.py");

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, clap::ValueEnum, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    #[default]
    Typescript,
    Python,
}

/// What a new extension can begin with: a page of its own, a widget for the home, a panel beside
/// sessions, an action on messages, tools for agents.
pub const PIECES: &[&str] = &["page", "home", "session", "message", "tools"];

/// Writes a new extension `id` (`publisher.name`) into `folder`, which must not exist or be
/// empty: its manifest, its `main` file with what it `brings`, of [`PIECES`], the SDK, and for
/// an agent that works on it how one is made.
pub fn create(
    id: &str,
    name: &str,
    language: Language,
    brings: &[String],
    folder: &Path,
) -> Result<PathBuf> {
    if let Some(other) = brings.iter().find(|one| !PIECES.contains(&one.as_str())) {
        bail!(
            "A new extension begins with {}, not {other}",
            PIECES.join(", ")
        );
    }
    let (publisher, _) = id.split_once('.').unwrap_or((id, ""));
    let command = match language {
        Language::Typescript => r#"["bun", "run", "main.ts"]"#,
        Language::Python => r#"["uv", "run", "--script", "main.py"]"#,
    };
    let manifest = format!(
        "[extension]\nid = {id:?}\nname = {name:?}\nversion = \"0.1.0\"\npublisher = {publisher:?}\ndescription = \"\"\n\n[process]\ncommand = {command}\n"
    );
    Manifest::parse(&manifest).map_err(anyhow::Error::from)?;
    if folder.exists()
        && std::fs::read_dir(folder)
            .with_context(|| format!("Cannot read {}", folder.display()))?
            .next()
            .is_some()
    {
        bail!("{} is not empty", folder.display());
    }
    std::fs::create_dir_all(folder)
        .with_context(|| format!("Cannot create {}", folder.display()))?;
    let (main, sdk) = match language {
        Language::Typescript => (
            ("main.ts", typescript_main(name, brings)),
            ("zerolux.ts", TYPESCRIPT_SDK),
        ),
        Language::Python => (
            ("main.py", python_main(name, brings)),
            ("zerolux.py", PYTHON_SDK),
        ),
    };
    let files = [
        (FILE, manifest.as_str()),
        (main.0, main.1.as_str()),
        sdk,
        ("AGENTS.md", GUIDE),
        ("CLAUDE.md", "@AGENTS.md\n"),
    ];
    for (file, text) in files {
        // Never over what someone put there meanwhile.
        std::fs::File::create_new(folder.join(file))
            .and_then(|mut into| into.write_all(text.as_bytes()))
            .with_context(|| format!("Cannot write {file}"))?;
    }
    Ok(dunce::canonicalize(folder)?)
}

/// What an agent reads in the folder of an extension it makes.
const GUIDE: &str = r#"# A ZeroLux extension

This folder is one extension. ZeroLux runs its program and shows what it brings to the people
and agents of a workspace, on their computers and phones.

- `zerolux-extension.toml`: its id (`publisher.name`, lowercase), name, version, description, and the command that runs it. Give it a name and a description that say what it does.
- `main.ts` or `main.py`: what it brings.
- `zerolux.ts` or `zerolux.py`: the SDK, whole, in one file. Read it first: its comments say what each part does. Do not change it.

What it can bring:

- **Actions**: what people press and agents call as tools. Each has a title, a description, and a JSON Schema of its input.
- **Pieces of interface** (`ui`), each in a space: `page`, `home`, `session`, `chat`, `message`, `settings`, `tray`. The simplest view is `described`: one of its actions returns a tree of parts (`stack`, `heading`, `text`, `markdown`, `badge`, `divider`, `empty`, `image`, `list`, `table`, `button`, `form`), drawn natively everywhere. A `message` piece runs an `action`.
- **Schedules and events**: `triggers` run an action at a time or when something happens.

Keep values and secrets with the SDK, not in files here. Words it shows are short: labels, values, states.

When it works, offer it with the `zerolux_extension_propose` tool (`extension_propose` in Claude Code): the owner reads what it asks for and enables it. After that, a change to these files is taken by itself.
"#;

/// What each piece shows to begin with, and its action.
struct Piece {
    space: &'static str,
    action: &'static str,
    icon: &'static str,
}

const SHOWN: &[Piece] = &[
    Piece {
        space: "page",
        action: "page",
        icon: "sparkles",
    },
    Piece {
        space: "home",
        action: "widget",
        icon: "layout-grid",
    },
    Piece {
        space: "session",
        action: "panel",
        icon: "panel-right",
    },
];

fn typescript_main(name: &str, brings: &[String]) -> String {
    let has = |piece: &str| brings.iter().any(|one| one == piece);
    let (mut actions, mut ui) = (String::new(), String::new());
    for piece in SHOWN.iter().filter(|piece| has(piece.space)) {
        let Piece {
            space,
            action,
            icon,
        } = piece;
        actions += &format!(
            r#"      {action}: {{
        title: {name:?},
        description: "What its {action} shows",
        run: () => ({{
          type: "stack",
          direction: "column",
          children: [{{ type: "text", text: "Hello from {action}" }}],
        }}),
      }},
"#
        );
        ui += &format!(
            r#"      {{
        space: "{space}",
        name: "{action}",
        title: {name:?},
        icon: "{icon}",
        view: {{ kind: "described", action: "{action}" }},
      }},
"#
        );
    }
    if has("message") {
        actions += r#"      take_message: {
        title: "Take the message",
        description: "Does something with a message",
        input: { type: "object", properties: { message_id: { type: "string" } } },
        effects: "write",
        run: (input: { message_id?: string }) => ({
          text: `Taken: ${input.message_id}`,
        }),
      },
"#;
        ui += &format!(
            r#"      {{
        space: "message",
        name: "take",
        title: {name:?},
        icon: "message-square-plus",
        view: {{ kind: "action", action: "take_message" }},
      }},
"#
        );
    }
    if has("tools") || actions.is_empty() {
        actions += r#"      hello: {
        title: "Say hello",
        description: "Greets whoever runs it",
        input: { type: "object", properties: { name: { type: "string" } } },
        run: (input: { name?: string }, context) => ({
          text: `Hello, ${input.name ?? context.caller.actor_id ?? "there"}`,
        }),
      },
"#;
    }
    if !ui.is_empty() {
        ui = format!("    ui: [\n{ui}    ],\n");
    }
    format!(
        r#"import {{ defineExtension, serve }} from "./zerolux.ts";

await serve(
  defineExtension({{
    actions: {{
{actions}    }},
{ui}  }}),
);
"#
    )
}

fn python_main(name: &str, brings: &[String]) -> String {
    let has = |piece: &str| brings.iter().any(|one| one == piece);
    let mut body = String::new();
    for piece in SHOWN.iter().filter(|piece| has(piece.space)) {
        let Piece {
            space,
            action,
            icon,
        } = piece;
        body += &format!(
            r#"

@extension.action("{action}", {name:?}, "What its {action} shows")
def {action}(input, caller):
    return {{"type": "stack", "direction": "column",
            "children": [{{"type": "text", "text": "Hello from {action}"}}]}}


extension.ui("{space}", "{action}", {name:?},
             {{"kind": "described", "action": "{action}"}}, icon="{icon}")
"#
        );
    }
    if has("message") {
        body += &format!(
            r#"

@extension.action("take_message", "Take the message", "Does something with a message",
                  input={{"type": "object", "properties": {{"message_id": {{"type": "string"}}}}}},
                  effects="write")
def take_message(input, caller):
    return {{"text": f"Taken: {{input.get('message_id')}}"}}


extension.ui("message", "take", {name:?},
             {{"kind": "action", "action": "take_message"}}, icon="message-square-plus")
"#
        );
    }
    if has("tools") || body.is_empty() {
        body += r#"

@extension.action("hello", "Say hello", "Greets whoever runs it",
                  input={"type": "object", "properties": {"name": {"type": "string"}}})
def hello(input, caller):
    return {"text": f"Hello, {input.get('name') or caller.get('actor_id') or 'there'}"}
"#;
    }
    format!(
        r#"# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""{name}: a ZeroLux extension."""

from zerolux import Extension

extension = Extension()
{body}

if __name__ == "__main__":
    extension.serve()
"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_extension_is_a_valid_folder_and_never_overwrites_one() {
        let dir = tempfile::tempdir().unwrap();
        for (language, main) in [
            (Language::Typescript, "main.ts"),
            (Language::Python, "main.py"),
        ] {
            let folder = dir.path().join(format!("{language:?}"));
            let all: Vec<String> = PIECES.iter().map(|one| (*one).to_owned()).collect();
            create("acme.hello", "Hello", language, &all, &folder).unwrap();
            let manifest =
                Manifest::parse(&std::fs::read_to_string(folder.join(FILE)).unwrap()).unwrap();
            assert_eq!(manifest.extension.publisher, "acme");
            assert!(folder.join(main).is_file());
            assert!(create("acme.hello", "Hello", language, &all, &folder).is_err());
        }
        let bad = dir.path().join("bad");
        assert!(create("Not An Id", "x", Language::Python, &[], &bad).is_err());
        assert!(create("acme.x", "x", Language::Python, &["sky".into()], &bad).is_err());
        assert!(!dir.path().join("bad").exists());
    }
}

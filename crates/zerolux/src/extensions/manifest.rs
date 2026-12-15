//! An extension's manifest, `zerolux-extension.toml`, and what it brings once running.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::store::{Error, Result};

/// The manifest's file name, at the root of an extension.
pub const FILE: &str = "zerolux-extension.toml";
/// The version of the protocol between the kernel and an extension's parts.
pub const API: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub extension: Identity,
    #[serde(default)]
    pub dependencies: BTreeMap<String, String>,
    pub kernel: Option<KernelPart>,
    pub process: Option<ProcessPart>,
    pub remote: Option<RemotePart>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content: Option<ContentPart>,
    #[serde(default)]
    pub settings: BTreeMap<String, Setting>,
    /// Where people read more of it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub links: Option<Links>,
}

/// An extension's addresses, each on HTTPS.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Links {
    pub homepage: Option<String>,
    pub repository: Option<String>,
    pub issues: Option<String>,
    pub privacy: Option<String>,
}

/// What an extension is for in a workspace, as marketplaces group them; at most two each.
pub const CATEGORIES: [&str; 13] = [
    "files-storage",
    "projects-tasks",
    "communication",
    "meetings-voice",
    "agents-ai",
    "development",
    "knowledge",
    "data-analytics",
    "automation",
    "calendar-time",
    "customers-business",
    "security-admin",
    "other",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Identity {
    /// `publisher.name`, in lowercase letters, digits and dashes.
    pub id: String,
    pub name: String,
    pub version: String,
    pub publisher: String,
    #[serde(default)]
    pub description: String,
    /// The kernel versions it works with, as a semver range.
    pub kernel: Option<String>,
    /// Its icon: a square PNG in its folder, and one for dark themes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_dark: Option<String>,
    /// One or two of `CATEGORIES`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub categories: Vec<String>,
    /// Up to four words people search it by.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub keywords: Vec<String>,
    /// Its licence, as an SPDX expression such as `MIT`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub license: Option<String>,
    /// What it asks of the kernel that people are told before they enable it: of [`USES`].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub uses: Vec<String>,
}

/// What an extension declares before the kernel lets it: `sessions.run`, programs run in the
/// folders of the workspace's sessions, on their computers.
pub const USES: [&str; 1] = ["sessions.run"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct KernelPart {
    pub library: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct ProcessPart {
    /// The program and its arguments, run in the extension's folder.
    pub command: Vec<String>,
    /// How long it may take to start, in seconds, when longer than a minute: the first start
    /// may prepare what it runs, such as its packages.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_seconds: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct RemotePart {
    pub url: String,
}

/// Files only, in its `content/` folder, which another extension opens: what they are is that
/// extension's to say. The kernel keeps them and serves them, without reading them.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct ContentPart {
    /// The extension that opens it, one of its dependencies.
    #[serde(rename = "for")]
    pub opener: String,
}

/// The folder of a content package's files.
pub const CONTENT: &str = "content";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Setting {
    /// `text`, `number`, `boolean`, `secret` or `choice`.
    #[serde(rename = "type")]
    pub kind: String,
    pub label: String,
    #[serde(default)]
    pub description: String,
    pub default: Option<Value>,
    /// A choice's values, each with its label.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<SettingOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct SettingOption {
    pub value: String,
    pub label: String,
}

/// What an extension in `folder` runs, as people see it before enabling it: a kernel module, a
/// process, a remote part, content another extension opens, an interface run inside the apps.
pub fn parts_of(manifest: &Manifest, folder: &std::path::Path) -> Vec<&'static str> {
    let mut parts = Vec::new();
    if manifest.kernel.is_some() {
        parts.push("kernel");
    }
    if manifest.process.is_some() {
        parts.push("process");
    }
    if manifest.remote.is_some() {
        parts.push("remote");
    }
    if manifest.content.is_some() {
        parts.push("content");
    }
    if folder.join("ui/native").is_dir() {
        parts.push("interface");
    }
    parts
}

/// This kernel's version as extensions' ranges are matched against it: a build before a
/// release, such as `0.0.1-alpha.20261023.1`, counts as that release.
pub fn kernel_version() -> semver::Version {
    let mut version = semver::Version::parse(crate::build::version()).expect("a version");
    version.pre = semver::Prerelease::EMPTY;
    version.build = semver::BuildMetadata::EMPTY;
    version
}

/// A path within an extension's folder: relative, without `..`.
pub fn inside(path: &str) -> bool {
    let path = std::path::Path::new(path);
    !path.as_os_str().is_empty()
        && path
            .components()
            .all(|part| matches!(part, std::path::Component::Normal(_)))
}

fn invalid(message: impl Into<String>) -> Error {
    Error::Invalid(message.into())
}

fn name_part(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

impl Manifest {
    /// Whether `id` is an extension's id, `publisher.name`.
    pub fn valid_id(id: &str) -> bool {
        id.split_once('.')
            .is_some_and(|(publisher, name)| name_part(publisher) && name_part(name))
    }

    /// Reads and checks a manifest.
    pub fn parse(text: &str) -> Result<Self> {
        let manifest: Self =
            toml::from_str(text).map_err(|error| invalid(format!("Invalid manifest: {error}")))?;
        manifest.check()?;
        Ok(manifest)
    }

    fn check(&self) -> Result<()> {
        let identity = &self.extension;
        let Some((publisher, name)) = identity.id.split_once('.') else {
            return Err(invalid("An extension's id is `publisher.name`"));
        };
        if !name_part(publisher) || !name_part(name) || publisher != identity.publisher {
            return Err(invalid(
                "An extension's id is `publisher.name`, in lowercase letters, digits and dashes, with its publisher",
            ));
        }
        semver::Version::parse(&identity.version)
            .map_err(|_| invalid("An extension's version is semver, such as 1.0.0"))?;
        if let Some(range) = &identity.kernel {
            let range = semver::VersionReq::parse(range)
                .map_err(|_| invalid("The kernel versions are a semver range, such as >=0.1"))?;
            let kernel = kernel_version();
            if !range.matches(&kernel) {
                return Err(invalid(format!(
                    "This extension works with kernel {range}; this one is {kernel}"
                )));
            }
        }
        if identity
            .categories
            .iter()
            .any(|category| !CATEGORIES.contains(&category.as_str()))
        {
            return Err(invalid(format!(
                "An extension's categories are of {}",
                CATEGORIES.join(", ")
            )));
        }
        if identity
            .keywords
            .iter()
            .any(|keyword| keyword.trim().is_empty())
        {
            return Err(invalid("A keyword cannot be empty"));
        }
        for (index, used) in identity.uses.iter().enumerate() {
            if !USES.contains(&used.as_str()) || identity.uses[..index].contains(used) {
                return Err(invalid(format!(
                    "An extension uses each of {} once at most, not `{used}`",
                    USES.join(", ")
                )));
            }
        }
        if identity
            .license
            .as_ref()
            .is_some_and(|license| license.trim().is_empty())
        {
            return Err(invalid("A licence is an SPDX expression, such as MIT"));
        }
        for icon in [&identity.icon, &identity.icon_dark].into_iter().flatten() {
            if !inside(icon) || !icon.to_ascii_lowercase().ends_with(".png") {
                return Err(invalid("An icon is a PNG file in the extension's folder"));
            }
        }
        if let Some(links) = &self.links {
            for link in [
                &links.homepage,
                &links.repository,
                &links.issues,
                &links.privacy,
            ]
            .into_iter()
            .flatten()
            {
                if !link.starts_with("https://") {
                    return Err(invalid(format!("{link} is not an HTTPS address")));
                }
            }
        }
        for (dependency, range) in &self.dependencies {
            if dependency.split_once('.').is_none() {
                return Err(invalid(format!("Unknown dependency `{dependency}`")));
            }
            semver::VersionReq::parse(range)
                .map_err(|_| invalid(format!("`{dependency}` needs a semver range")))?;
        }
        if let Some(process) = &self.process
            && process
                .command
                .first()
                .is_none_or(|program| program.is_empty())
        {
            return Err(invalid("A process part names its command"));
        }
        if let Some(process) = &self.process
            && process.start_seconds == Some(0)
        {
            return Err(invalid("A process part takes at least a second to start"));
        }
        if let Some(remote) = &self.remote
            && !remote.url.starts_with("https://")
            && !remote.url.starts_with("http://127.0.0.1")
            && !remote.url.starts_with("http://localhost")
        {
            return Err(invalid("A remote part is reached over HTTPS"));
        }
        for (key, setting) in &self.settings {
            if !name_part(&key.replace('_', "-")) {
                return Err(invalid(format!("Invalid setting name `{key}`")));
            }
            if !matches!(
                setting.kind.as_str(),
                "text" | "number" | "boolean" | "secret" | "choice"
            ) {
                return Err(invalid(format!(
                    "Setting `{key}` is text, number, boolean, secret or choice"
                )));
            }
            if (setting.kind == "choice") == setting.options.is_empty() {
                return Err(invalid(format!(
                    "Setting `{key}` has options only if it is a choice"
                )));
            }
            if setting.kind == "choice"
                && let Some(default) = &setting.default
                && !setting
                    .options
                    .iter()
                    .any(|option| Some(option.value.as_str()) == default.as_str())
            {
                return Err(invalid(format!(
                    "Setting `{key}` defaults to one of its options"
                )));
            }
        }
        if self.remote.is_some() {
            return Err(invalid(
                "Remote parts are not called yet by this kernel; use a kernel or process part",
            ));
        }
        if let Some(kernel) = &self.kernel
            && !name_part(&kernel.library.replace('_', "-"))
        {
            return Err(invalid(
                "A kernel part names its library in lowercase letters, digits, dashes and underscores",
            ));
        }
        if let Some(content) = &self.content
            && !self.dependencies.contains_key(&content.opener)
        {
            return Err(invalid(
                "Content names the extension that opens it among its dependencies",
            ));
        }
        let parts = [
            self.kernel.is_some(),
            self.process.is_some(),
            self.content.is_some(),
        ];
        if parts.into_iter().filter(|part| *part).count() != 1 {
            return Err(invalid(
                "An extension has a kernel part, a process part or content",
            ));
        }
        Ok(())
    }
}

/// What an extension brings, as its running parts declare it.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Contributes {
    #[serde(default)]
    pub actions: Vec<Action>,
    /// Extension points it opens, with their contracts.
    #[serde(default)]
    pub points: Vec<Point>,
    /// Extension points of others it implements.
    #[serde(default)]
    pub implements: Vec<Implementation>,
    /// Events it publishes.
    #[serde(default)]
    pub events: Vec<EventSpec>,
    /// Events, its own or others', it hears.
    #[serde(default)]
    pub subscribes: Vec<String>,
    #[serde(default)]
    pub triggers: Vec<Trigger>,
    /// What it shows in the clients, and where.
    #[serde(default)]
    pub ui: Vec<UiPiece>,
}

/// A piece of an extension's interface, in one of the clients' spaces.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct UiPiece {
    /// `page`, `session`, `chat`, `message` or `settings`.
    pub space: String,
    pub name: String,
    pub title: String,
    /// The name of one of the clients' icons.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// One of its actions that counts what the piece holds, `{count}`, from the place the
    /// piece is in: the clients show the number on the way to it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub badge: Option<String>,
    pub view: UiView,
}

/// How a piece is drawn.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum UiView {
    /// By its own interface code, `ui/native/<piece>.js` in its package, written with
    /// `@zerolux/ui` and run inside the clients, which draw it with their components.
    Native {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        entry: Option<String>,
    },
    /// From the tree an action of its returns, drawn again after its own actions and on the
    /// events it names.
    Described {
        action: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        refresh_on: Vec<String>,
    },
    /// From a tree the extension keeps up to date itself, starting from an action's.
    Remote { action: String },
    /// From its own page, `ui/…` in its folder, isolated in a frame.
    Web { entry: String },
    /// One of its actions, run on a message.
    Action { action: String },
}

/// An operation, defined once for people, agents and the API.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Action {
    pub name: String,
    pub title: String,
    pub description: String,
    /// JSON Schema of its input.
    #[serde(default = "object")]
    pub input: Value,
    /// JSON Schema of its result.
    pub output: Option<Value>,
    /// `read`, `write` or `destructive`.
    #[serde(default = "read")]
    pub effects: String,
    /// How long it may take, in seconds, when longer than a minute.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seconds: Option<u64>,
}

fn object() -> Value {
    serde_json::json!({"type": "object"})
}

fn read() -> String {
    "read".into()
}

/// An extension point, versioned, with the operations its implementations offer.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Point {
    pub name: String,
    pub version: u32,
    #[serde(default)]
    pub description: String,
    pub operations: Vec<Operation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Operation {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "object")]
    pub input: Value,
    pub output: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Implementation {
    /// `publisher.extension/point@version`.
    pub point: String,
    /// What it is called among the point's implementations, such as `s3`.
    pub name: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct EventSpec {
    pub name: String,
    #[serde(default)]
    pub description: String,
}

/// When something happens, run one of its actions.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Trigger {
    /// `event:<name>` or `schedule:<cron>`.
    pub on: String,
    pub action: String,
}

fn local_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 100
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

impl Contributes {
    /// Checks what an extension declared, in its own namespace.
    pub fn check(&self, extension: &str) -> Result<()> {
        let mut names = std::collections::HashSet::new();
        for action in &self.actions {
            if !local_name(&action.name) || !names.insert(&action.name) {
                return Err(invalid(format!(
                    "Invalid or repeated action `{}`",
                    action.name
                )));
            }
            if action.seconds == Some(0) {
                return Err(invalid(format!(
                    "`{}` takes at least a second",
                    action.name
                )));
            }
            if !matches!(action.effects.as_str(), "read" | "write" | "destructive") {
                return Err(invalid(format!(
                    "Action `{}` reads, writes or is destructive",
                    action.name
                )));
            }
            jsonschema::validator_for(&action.input).map_err(|error| {
                invalid(format!(
                    "Action `{}` has an invalid input schema: {error}",
                    action.name
                ))
            })?;
        }
        for point in &self.points {
            if !local_name(&point.name) || point.operations.is_empty() {
                return Err(invalid(format!("Invalid extension point `{}`", point.name)));
            }
        }
        for implementation in &self.implements {
            parse_point(&implementation.point)?;
            if !local_name(&implementation.name) {
                return Err(invalid(format!(
                    "Invalid implementation name `{}`",
                    implementation.name
                )));
            }
        }
        for event in &self.events {
            if !local_name(&event.name) {
                return Err(invalid(format!("Invalid event `{}`", event.name)));
            }
        }
        let mut pieces = std::collections::HashSet::new();
        for piece in &self.ui {
            if !local_name(&piece.name) || !pieces.insert((&piece.space, &piece.name)) {
                return Err(invalid(format!(
                    "Invalid or repeated interface piece `{}`",
                    piece.name
                )));
            }
            if !matches!(
                piece.space.as_str(),
                "page" | "session" | "chat" | "message" | "settings" | "tray"
            ) {
                return Err(invalid(format!(
                    "`{}` goes in a page, session, chat, message, settings or the tray",
                    piece.name
                )));
            }
            let action = match &piece.view {
                UiView::Native { entry } => {
                    if let Some(entry) = entry {
                        let path = std::path::Path::new(entry);
                        if !entry.starts_with("ui/native/")
                            || !entry.ends_with(".js")
                            || path
                                .components()
                                .any(|part| !matches!(part, std::path::Component::Normal(_)))
                        {
                            return Err(invalid(format!(
                                "`{}` runs a script in its `ui/native/` folder",
                                piece.name
                            )));
                        }
                    }
                    None
                }
                UiView::Described { action, .. } | UiView::Remote { action } => Some(action),
                UiView::Web { entry } => {
                    let path = std::path::Path::new(entry);
                    if !entry.starts_with("ui/")
                        || path
                            .components()
                            .any(|part| !matches!(part, std::path::Component::Normal(_)))
                    {
                        return Err(invalid(format!(
                            "`{}` shows a page in its `ui/` folder",
                            piece.name
                        )));
                    }
                    None
                }
                UiView::Action { action } => Some(action),
            };
            // A message's piece runs an action on it, or opens a view of the app's own beside
            // it, as a form about the message; an action piece goes there only.
            let runs = matches!(piece.view, UiView::Action { .. });
            if (piece.space == "message" && !runs && !matches!(piece.view, UiView::Native { .. }))
                || (runs && piece.space != "message")
            {
                return Err(invalid(format!(
                    "`{}`: a message's piece runs an action or shows a native view; an action runs only there",
                    piece.name
                )));
            }
            for action in action.into_iter().chain(&piece.badge) {
                if !self.actions.iter().any(|known| &known.name == action) {
                    return Err(invalid(format!(
                        "`{}` shows `{action}`, which {extension} does not have",
                        piece.name
                    )));
                }
            }
        }
        for trigger in &self.triggers {
            if !self
                .actions
                .iter()
                .any(|action| action.name == trigger.action)
            {
                return Err(invalid(format!(
                    "A trigger runs `{}`, which {extension} does not have",
                    trigger.action
                )));
            }
            match trigger.on.split_once(':') {
                Some(("event", name)) if name.contains('/') => {}
                Some(("schedule", cron)) => {
                    crate::schedules::next_run(cron, crate::store::now_ms())?;
                }
                _ => {
                    return Err(invalid(
                        "A trigger is on `event:<extension>/<event>` or `schedule:<cron>`",
                    ));
                }
            }
        }
        Ok(())
    }
}

/// `publisher.extension/point@version` as its parts.
pub fn parse_point(value: &str) -> Result<(String, String, u32)> {
    let (owner, rest) = value
        .split_once('/')
        .ok_or_else(|| invalid("An extension point is `publisher.extension/point@version`"))?;
    let (name, version) = rest
        .split_once('@')
        .ok_or_else(|| invalid("An extension point is `publisher.extension/point@version`"))?;
    let version = version
        .parse()
        .map_err(|_| invalid("An extension point's version is a number"))?;
    Ok((owner.to_owned(), name.to_owned(), version))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_manifest_names_its_extension_and_parts_and_is_checked() {
        let manifest = Manifest::parse(
            r#"
[extension]
id = "zerolux.hello"
name = "Hello"
version = "1.0.0"
publisher = "zerolux"

[process]
command = ["bun", "run", "main.ts"]

[settings]
greeting = { type = "text", label = "Greeting", default = "Hello" }
token = { type = "secret", label = "Token" }
"#,
        )
        .unwrap();
        assert_eq!(manifest.extension.id, "zerolux.hello");
        assert_eq!(manifest.settings["token"].kind, "secret");
        for wrong in [
            "[extension]\nid = \"Hello\"\nname = \"x\"\nversion = \"1.0.0\"\npublisher = \"zerolux\"",
            "[extension]\nid = \"acme.x\"\nname = \"x\"\nversion = \"1.0.0\"\npublisher = \"zerolux\"",
            "[extension]\nid = \"zerolux.x\"\nname = \"x\"\nversion = \"one\"\npublisher = \"zerolux\"",
            "[extension]\nid = \"zerolux.x\"\nname = \"x\"\nversion = \"1.0.0\"\npublisher = \"zerolux\"\nkernel = \">=99\"",
            "[extension]\nid = \"zerolux.x\"\nname = \"x\"\nversion = \"1.0.0\"\npublisher = \"zerolux\"\nunknown = 1",
        ] {
            let wrong = format!("{wrong}\n[process]\ncommand = [\"bun\"]");
            assert!(Manifest::parse(&wrong).is_err(), "{wrong}");
        }
        let identity = "[extension]\nid = \"zerolux.x\"\nname = \"x\"\nversion = \"1.0.0\"\npublisher = \"zerolux\"";
        assert!(Manifest::parse(identity).is_err(), "it has no part");
        // What it asks of the kernel is of what the kernel offers that way, each once.
        let using = |uses: &str| {
            Manifest::parse(&format!(
                "{identity}\nuses = {uses}\n[process]\ncommand = [\"bun\"]"
            ))
        };
        assert_eq!(
            using("[\"sessions.run\"]").unwrap().extension.uses,
            ["sessions.run"]
        );
        assert!(using("[\"sessions.run\", \"sessions.run\"]").is_err());
        assert!(using("[\"everything\"]").is_err());
        assert!(Manifest::parse(&format!("{identity}\n[process]\ncommand = [\"bun\"]")).is_ok());
        // A licence and links as long as they are.
        let license = format!("MIT OR {}", ["Apache-2.0"; 20].join(" OR "));
        let link = format!("https://example.com/{}", "docs/".repeat(500));
        let long = Manifest::parse(&format!(
            "{identity}\nlicense = \"{license}\"\n[links]\nhomepage = \"{link}\"\n[process]\ncommand = [\"bun\"]"
        ))
        .unwrap();
        assert_eq!(long.extension.license.as_deref(), Some(license.as_str()));
        assert_eq!(long.links.unwrap().homepage.as_deref(), Some(link.as_str()));
        assert!(
            Manifest::parse(&format!(
                "{identity}\n[process]\ncommand = [\"bun\"]\n[remote]\nurl = \"https://example.com\""
            ))
            .is_err(),
            "remote parts are not called yet"
        );
    }

    #[test]
    fn content_is_files_only_for_the_extension_that_opens_it() {
        let identity = "[extension]\nid = \"acme.dune\"\nname = \"Dune\"\nversion = \"1.0.0\"\npublisher = \"acme\"";
        let content = Manifest::parse(&format!(
            "{identity}\n[dependencies]\n\"acme.characters\" = \">=1\"\n[content]\nfor = \"acme.characters\""
        ))
        .unwrap();
        assert_eq!(content.content.unwrap().opener, "acme.characters");
        for wrong in [
            // Opened by an extension it does not depend on.
            "[content]\nfor = \"acme.characters\"".to_owned(),
            // Content with a part that runs.
            "[dependencies]\n\"acme.characters\" = \">=1\"\n[content]\nfor = \"acme.characters\"\n[process]\ncommand = [\"bun\"]".to_owned(),
            "[content]\nfor = \"acme.characters\"\nfiles = [\"x\"]".to_owned(),
        ] {
            assert!(
                Manifest::parse(&format!("{identity}\n{wrong}")).is_err(),
                "{wrong}"
            );
        }
        let dir = tempfile::tempdir().unwrap();
        let manifest = Manifest::parse(&format!(
            "{identity}\n[dependencies]\n\"acme.characters\" = \">=1\"\n[content]\nfor = \"acme.characters\""
        ))
        .unwrap();
        assert_eq!(parts_of(&manifest, dir.path()), ["content"]);
    }

    #[test]
    fn what_an_extension_brings_is_checked_in_its_namespace() {
        let mut contributes: Contributes = serde_json::from_value(serde_json::json!({
            "actions": [{"name": "greet", "title": "Greet", "description": "Says hello",
                "input": {"type": "object", "properties": {"name": {"type": "string"}}}}],
            "triggers": [{"on": "schedule:0 9 * * 1", "action": "greet"},
                {"on": "event:zerolux.projects/issue.created", "action": "greet"}],
            "implements": [{"point": "zerolux.storage/providers@1", "name": "s3", "title": "S3"}]
        }))
        .unwrap();
        contributes.check("zerolux.hello").unwrap();
        contributes.triggers.push(Trigger {
            on: "event:nothing".into(),
            action: "greet".into(),
        });
        assert!(contributes.check("zerolux.hello").is_err());
        assert_eq!(
            parse_point("zerolux.storage/providers@1").unwrap(),
            ("zerolux.storage".into(), "providers".into(), 1)
        );
    }

    #[test]
    fn interface_pieces_go_in_known_spaces_and_show_their_own_actions() {
        let with = |ui: serde_json::Value| -> Result<()> {
            let contributes: Contributes = serde_json::from_value(serde_json::json!({
                "actions": [{"name": "board", "title": "Board", "description": "The board"}],
                "ui": ui,
            }))
            .map_err(|error| invalid(error.to_string()))?;
            contributes.check("acme.board")
        };
        with(serde_json::json!([
            {"space": "page", "name": "board", "title": "Board", "icon": "kanban",
                "view": {"kind": "described", "action": "board", "refresh_on": ["acme.board/moved"]}},
            {"space": "session", "name": "board", "title": "Board", "view": {"kind": "remote", "action": "board"}},
            {"space": "settings", "name": "page", "title": "Board", "view": {"kind": "web", "entry": "ui/index.html"}},
            {"space": "chat", "name": "files", "title": "Files", "view": {"kind": "native"}},
            {"space": "message", "name": "save", "title": "Save", "view": {"kind": "action", "action": "board"}},
            {"space": "message", "name": "task", "title": "Task",
                "view": {"kind": "native", "entry": "ui/native/message.js"}},
            {"space": "tray", "name": "next", "title": "Next", "view": {"kind": "native"}},
            {"space": "session", "name": "counted", "title": "Counted", "badge": "board",
                "view": {"kind": "native"}},
        ]))
        .unwrap();
        for wrong in [
            serde_json::json!([{"space": "sky", "name": "a", "title": "A", "view": {"kind": "native"}}]),
            serde_json::json!([{"space": "page", "name": "a", "title": "A",
                "view": {"kind": "described", "action": "missing"}}]),
            serde_json::json!([{"space": "page", "name": "a", "title": "A",
                "view": {"kind": "web", "entry": "ui/../secret"}}]),
            serde_json::json!([{"space": "page", "name": "a", "title": "A",
                "view": {"kind": "action", "action": "board"}}]),
            serde_json::json!([{"space": "message", "name": "a", "title": "A",
                "view": {"kind": "described", "action": "board"}}]),
            serde_json::json!([{"space": "session", "name": "a", "title": "A", "badge": "missing",
                "view": {"kind": "native"}}]),
            serde_json::json!([
                {"space": "page", "name": "a", "title": "A", "view": {"kind": "native"}},
                {"space": "page", "name": "a", "title": "B", "view": {"kind": "native"}}]),
        ] {
            assert!(with(wrong.clone()).is_err(), "{wrong}");
        }
    }
}

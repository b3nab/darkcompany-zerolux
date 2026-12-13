use crate::{
    catalog::{AdoptionJournal, Catalog, Instance, Profile, Source},
    computer::{LinkView, Links},
    connection,
    local::{self, LocalWorkspace},
    preferences::LaunchOptions,
};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU8, Ordering},
    },
    time::Duration,
};
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::{Notify, mpsc, oneshot, watch};
use zerolux::{
    claude_runner::{RunnerProgram, executable},
    server::{Server, ServerOptions},
};

const MANAGER: &str = "manager";
/// The page of a ZeroLux's window where a new workspace is made.
const NEW_WORKSPACE: &str = "/workspaces?new";
/// The session: the windows open, each in its place on its page.
const WINDOWS: &str = "windows.json";

#[derive(Clone, Default, Serialize)]
pub(crate) struct View {
    revision: u64,
    pub(crate) profiles: Vec<ProfileView>,
    pub(crate) active: Option<String>,
    /// The app's kernel, which serves the workspaces in this computer's folders.
    kernel: KernelView,
    /// Other workspaces this computer joined, to run their person's sessions here.
    computers: Vec<LinkView>,
    ready: bool,
    busy: bool,
    error: Option<String>,
}

#[derive(Clone, Default, Serialize)]
struct KernelView {
    running: bool,
}

#[derive(Clone, Serialize)]
pub(crate) struct ProfileView {
    #[serde(flatten)]
    pub(crate) profile: Profile,
    running: bool,
    #[serde(rename = "dataDirectory")]
    data_directory: Option<PathBuf>,
    database: Option<PathBuf>,
    #[serde(rename = "localUrl")]
    local_url: Option<String>,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum Action {
    List,
    /// A ZeroLux's window, on `page` when one is named.
    Open {
        id: String,
        #[serde(default)]
        page: Option<String>,
    },
    /// Another computer's ZeroLux, at its kernel's address.
    Add {
        url: String,
    },
    /// A new workspace, made in this computer's own ZeroLux, which starts with the first one.
    NewWorkspace,
    Edit {
        id: String,
        url: String,
    },
    Adopt {
        id: String,
        directory: String,
    },
    Startup {
        id: String,
        enabled: bool,
    },
    Forget {
        id: String,
    },
    /// Joins a workspace as one of its computers, with the code its person made there.
    Join {
        url: String,
        code: String,
        name: String,
    },
    /// Leaves a workspace this computer joined.
    Leave {
        id: String,
    },
    /// Another window of a workspace: the one named, else the one in front or last opened.
    NewWindow {
        #[serde(default)]
        id: Option<String>,
    },
    /// The app was brought back with no window open: its workspace comes back.
    Reopen,
    /// Another ZeroLux from a window's switcher: in a window of its own, or instead of the one
    /// that asks, where it was.
    #[serde(skip)]
    Switch {
        id: String,
        replacing: Option<String>,
        /// The page a new window opens on.
        page: Option<String>,
    },
    /// Internal only: package activation is requested by the authenticated updater.
    #[serde(skip)]
    InstallUpdate(Box<crate::updates::Pending>),
    /// Internal only: the app's kernel opened or closed this computer's networks, as its person
    /// asked in its settings.
    #[serde(skip)]
    KeepAccess {
        access: bool,
    },
    /// Internal only: the app's kernel is to start again at this port, with these public
    /// addresses, as its person asked in its settings.
    #[serde(skip)]
    Restart {
        port: u16,
        public_origin: Option<String>,
        public_livekit_url: Option<String>,
    },
}

/// Keeps the app's kernel's network for it: what its person changes in its settings is saved
/// for the next launch, and a new port or public address starts the kernel again.
struct NetworkKeeper(mpsc::Sender<(Action, Reply)>);

impl NetworkKeeper {
    // The kernel does not wait: the desktop does it in its turn.
    fn ask(&self, action: Action) {
        let send = self.0.clone();
        tauri::async_runtime::spawn(async move {
            let (reply, _) = oneshot::channel();
            let _ = send.send((action, reply)).await;
        });
    }
}

impl zerolux::network::Keeper for NetworkKeeper {
    fn keep(&self, access: bool) {
        self.ask(Action::KeepAccess { access });
    }

    fn restart(
        &self,
        port: u16,
        public_origin: Option<String>,
        public_livekit_url: Option<String>,
    ) {
        self.ask(Action::Restart {
            port,
            public_origin,
            public_livekit_url,
        });
    }
}

type Reply = oneshot::Sender<Result<View, String>>;
pub(crate) struct Commands {
    pub(crate) send: mpsc::Sender<(Action, Reply)>,
    pub(crate) view: Arc<Mutex<View>>,
    /// A window closed or went to another page.
    session: Arc<Notify>,
}

/// The session is kept again: a window closed or went to another page.
pub(crate) fn session_changed(app: &tauri::AppHandle) {
    if let Some(commands) = app.try_state::<Commands>() {
        commands.session.notify_one();
    }
}

/// A workspace's window went to another page.
#[tauri::command]
fn desktop_page(app: tauri::AppHandle) {
    session_changed(&app);
}

// Only the trusted, packaged manager can read or change the connection registry.
#[tauri::command]
async fn workspace_action(
    window: WebviewWindow,
    commands: tauri::State<'_, Commands>,
    action: Action,
) -> Result<View, String> {
    if window.label() != MANAGER || !window.url().ok().as_ref().is_some_and(local::boot_page) {
        return Err(
            "Workspace connections are managed from the desktop's local window only".into(),
        );
    }
    if matches!(action, Action::List) {
        return Ok(commands.view.lock().expect("desktop view lock").clone());
    }
    let (send, receive) = oneshot::channel();
    commands
        .send
        .try_send((action, send))
        .map_err(|_| "The desktop is busy or closing".to_owned())?;
    receive
        .await
        .map_err(|_| "The desktop is closing".to_owned())?
}

/// The kernels other computers announce on this one's networks, for who looks for one to open
/// or to join: asked by the trusted, packaged manager only.
#[tauri::command]
async fn network_kernels(window: WebviewWindow) -> Result<Vec<zerolux::announce::Found>, String> {
    if window.label() != MANAGER || !window.url().ok().as_ref().is_some_and(local::boot_page) {
        return Err("Kernels are looked for from the desktop's local window only".into());
    }
    zerolux::announce::find(std::time::Duration::from_secs(2))
        .await
        .map_err(|error| format!("{error:#}"))
}

/// A ZeroLux in a window's switcher, beside the workspaces of the window's own.
#[derive(Serialize)]
struct Choice {
    profile: String,
    name: String,
    /// The window's own.
    here: bool,
    /// The computer whose kernel it is; none for this one.
    computer: Option<String>,
}

fn workspace_window(window: &WebviewWindow) -> Result<String, String> {
    window
        .url()
        .ok()
        .and_then(|url| crate::chrome::workspace_profile(window.label(), &url).map(str::to_owned))
        .ok_or_else(|| "Only a workspace's own view has its switcher".into())
}

/// Every workspace the app knows, in their order, for a window's switcher.
#[tauri::command]
fn desktop_workspaces(
    window: WebviewWindow,
    commands: tauri::State<'_, Commands>,
) -> Result<Vec<Choice>, String> {
    let here = workspace_window(&window)?;
    let view = commands.view.lock().expect("desktop view lock").clone();
    Ok(view
        .profiles
        .into_iter()
        .map(|entry| Choice {
            here: entry.profile.id == here,
            computer: entry
                .profile
                .existing_url()
                .and_then(|url| tauri::Url::parse(url).ok())
                .and_then(|url| url.host_str().map(str::to_owned)),
            name: entry.profile.name,
            profile: entry.profile.id,
        })
        .collect())
}

/// Another ZeroLux from a window's switcher, instead of this window or in a new one; or a new
/// window of this one's, on a page of its own.
#[tauri::command]
fn desktop_switch(
    window: WebviewWindow,
    profile: String,
    new_window: bool,
    path: Option<String>,
) -> Result<(), String> {
    workspace_window(&window)?;
    ask_and_tell(
        window.app_handle(),
        Action::Switch {
            id: profile,
            replacing: (!new_window).then(|| window.label().to_owned()),
            page: path.as_deref().and_then(local::app_route),
        },
    );
    Ok(())
}

/// The images a session's words show, as the kernel serves them.
const IMAGES: [&str; 7] = ["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp"];

/// A file an agent's words name on this computer, from a window of this computer's ZeroLux,
/// where its sessions run: absolute, or under the home folder as `~/`.
fn file_here(window: &WebviewWindow, commands: &Commands, path: &str) -> Result<PathBuf, String> {
    let profile = workspace_window(window)?;
    let here = commands
        .view
        .lock()
        .expect("desktop view lock")
        .profiles
        .iter()
        .any(|entry| entry.profile.id == profile && entry.profile.source == Source::Local);
    if !here {
        return Err("Only this computer's ZeroLux shows its files".into());
    }
    let path = match path.strip_prefix("~/") {
        Some(rest) => window
            .path()
            .home_dir()
            .map_err(|error| error.to_string())?
            .join(rest),
        None => PathBuf::from(path),
    };
    if !path.is_absolute() {
        return Err("A file is named by its whole path".into());
    }
    std::fs::canonicalize(path).map_err(|error| error.to_string())
}

/// A file an agent's words name, shown in the Finder or the system's file manager.
#[tauri::command]
async fn reveal_file(
    window: WebviewWindow,
    commands: tauri::State<'_, Commands>,
    path: String,
) -> Result<(), String> {
    let path = file_here(&window, &commands, &path)?;
    window
        .opener()
        .reveal_item_in_dir(path)
        .map_err(|error| error.to_string())
}

/// An image an agent's words show, in the system's viewer: only an image, never a program.
#[tauri::command]
async fn open_image(
    window: WebviewWindow,
    commands: tauri::State<'_, Commands>,
    path: String,
) -> Result<(), String> {
    let path = file_here(&window, &commands, &path)?;
    let image = path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| IMAGES.contains(&extension.to_ascii_lowercase().as_str()));
    if !image || !path.is_file() {
        return Err("Only an image opens from here".into());
    }
    window
        .opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|error| error.to_string())
}

#[derive(Serialize)]
struct AdoptionPreview {
    id: String,
    #[serde(flatten)]
    info: zerolux::handoff::Info,
}

async fn adoption_info(profile: &Profile, directory: &Path) -> Result<zerolux::handoff::Info> {
    let url = profile
        .existing_url()
        .context("Only an existing CLI workspace can be adopted")?;
    ensure!(
        profile.app_ui,
        "Open this workspace once before adopting it, to preserve its previous drafts"
    );
    let workspace_id = profile
        .instance_id
        .as_deref()
        .context("The connection has no verified workspace identity")?;
    let info = zerolux::handoff::describe(directory).await?;
    info.validate(directory, workspace_id)?;
    let expected = connection::kernel_url(url)?;
    let mut addresses = vec![format!("http://{}", info.network.address())];
    if let Some(expose) = info.network.expose {
        addresses.push(format!(
            "http://{}",
            std::net::SocketAddr::new(expose, info.network.port)
        ));
    }
    if let Some(public) = &info.network.public_origin {
        addresses.push(public.clone());
    }
    ensure!(
        addresses
            .iter()
            .any(|address| connection::kernel_url(address).is_ok_and(|url| url == expected)),
        "The chosen kernel does not serve this connection's address"
    );
    connection::verify(url, Some(workspace_id)).await?;
    Ok(info)
}

#[tauri::command]
async fn workspace_adoption_preview(
    window: WebviewWindow,
    commands: tauri::State<'_, Commands>,
    id: String,
    directory: String,
) -> Result<AdoptionPreview, String> {
    if window.label() != MANAGER || !window.url().ok().as_ref().is_some_and(local::boot_page) {
        return Err("Adoption is available only in Manage Workspaces".into());
    }
    let profile = commands
        .view
        .lock()
        .expect("desktop view lock")
        .profiles
        .iter()
        .find(|entry| entry.profile.id == id)
        .map(|entry| entry.profile.clone())
        .ok_or("This connection is no longer saved")?;
    adoption_info(&profile, Path::new(&directory))
        .await
        .map(|info| AdoptionPreview { id, info })
        .map_err(|error| format!("{error:#}"))
}

struct Lifecycle {
    stop: watch::Sender<bool>,
    task: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    phase: AtomicU8,
    /// Asked to open while it closed: the app starts again once this one has gone.
    again: AtomicBool,
}

impl Lifecycle {
    /// On its way out: its kernel stops, then the app ends.
    fn closing(&self) -> bool {
        matches!(self.phase.load(Ordering::Acquire), 1 | 2)
    }

    /// Asked to open on its way out: kept for the app that starts once this one has closed
    /// (true). Otherwise the running app shows itself (false).
    fn keep_for_next(&self) -> bool {
        let closing = self.closing();
        if closing {
            self.again.store(true, Ordering::Release);
        }
        closing
    }
}

/// The app's kernel, running: this computer's ZeroLux, with all its workspaces.
struct Kernel {
    url: tauri::Url,
    network: crate::catalog::Network,
    stop: watch::Sender<bool>,
    task: tokio::task::JoinHandle<Result<()>>,
}

struct WorkspaceView {
    window: WebviewWindow,
}

fn replace_tracked<T>(
    current: &mut Vec<T>,
    next: Vec<T>,
    show: impl Fn(&T) -> Result<()>,
    close: impl Fn(&T) -> Result<()>,
) -> Result<()> {
    let previous = std::mem::replace(current, next);
    let mut error = None;
    for view in current.iter() {
        if let Err(failed) = show(view) {
            error.get_or_insert(failed);
        }
    }
    if error.is_some() {
        current.extend(previous);
    } else {
        for view in previous {
            if let Err(failed) = close(&view) {
                error.get_or_insert(failed);
                current.push(view);
            }
        }
    }
    match error {
        Some(error) => Err(error),
        None => Ok(()),
    }
}

impl WorkspaceView {
    fn close(&self) -> Result<()> {
        self.window.close().context("Close the workspace view")
    }

    /// Its place among its workspace's windows.
    fn place(&self) -> usize {
        view_of(self.window.label()).map_or(1, |(_, place)| place)
    }
}

#[derive(Clone, Default, Deserialize, PartialEq, Serialize)]
struct SavedView {
    #[serde(rename = "canLeave")]
    can_leave: Option<bool>,
    reason: Option<String>,
    drafts: Option<HashMap<String, String>>,
    path: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
struct UpdateViews {
    version: String,
    views: HashMap<String, Places>,
}

impl UpdateViews {
    fn merge(previous: Option<&Self>, version: String, live: HashMap<String, Places>) -> Self {
        let mut views = previous
            .map(|saved| saved.views.clone())
            .unwrap_or_default();
        views.extend(live);
        Self { version, views }
    }

    fn persist(root: &Path, saved: Option<&Self>) -> Result<()> {
        if let Some(saved) = saved.filter(|saved| !saved.views.is_empty()) {
            crate::preferences::write_json(root, "update-views.json", saved)
        } else {
            match std::fs::remove_file(root.join("update-views.json")) {
                Ok(()) => Ok(()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(error) => Err(error.into()),
            }
        }
    }
}

pub(crate) async fn install_update(
    app: &tauri::AppHandle,
    pending: crate::updates::Pending,
) -> Result<(), String> {
    let (send, receive) = oneshot::channel();
    app.state::<Commands>()
        .send
        .try_send((Action::InstallUpdate(Box::new(pending)), send))
        .map_err(|_| "The desktop is busy or closing".to_owned())?;
    receive
        .await
        .map_err(|_| "The desktop is closing".to_owned())??;
    Ok(())
}

struct Host {
    app: tauri::AppHandle,
    root: Arc<LocalWorkspace>,
    catalog: Catalog,
    kernel: Option<Kernel>,
    /// Each workspace's open windows, the one last opened at the end.
    windows: HashMap<String, Vec<WorkspaceView>>,
    /// The last session's windows not open again yet: each opens with its workspace.
    unopened: HashMap<String, Places>,
    /// The session as its file has it.
    remembered: HashMap<String, Places>,
    active: Option<String>,
    generation: u64,
    view: Arc<Mutex<View>>,
    stopped: watch::Receiver<bool>,
    computers: Links,
    startup_retry: HashMap<String, (u32, tokio::time::Instant)>,
}

pub(crate) fn open_external(handle: &tauri::AppHandle, url: &tauri::Url) {
    if local::external_link(url)
        && let Err(error) = handle.opener().open_url(url.as_str(), None::<&str>)
    {
        eprintln!("Could not open link in the browser: {error}");
    }
}

// Opens the system's Microphone pane. Only the person can change the permission there.
#[tauri::command]
fn open_microphone_settings(app: tauri::AppHandle) -> Result<(), String> {
    let pane = match std::env::consts::OS {
        "macos" => "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
        "windows" => "ms-settings:privacy-microphone",
        _ => return Err("Check microphone access in system settings.".into()),
    };
    app.opener()
        .open_url(pane, None::<&str>)
        .map_err(|error| error.to_string())
}

// A web address a workspace's view asks for opens in the system browser, never in the app.
#[tauri::command]
fn open_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let url = tauri::Url::parse(&url).map_err(|error| error.to_string())?;
    if !local::external_link(&url) {
        return Err("Only web addresses open outside the app".into());
    }
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|error| error.to_string())
}

/// A folder of this computer, chosen by its person in macOS's own panel, attached to the window
/// that asks; none when they cancel. Only a path comes back: the folder is read by the kernel.
#[tauri::command]
async fn choose_folder(
    app: tauri::AppHandle,
    window: tauri::Window,
    start: Option<String>,
) -> Result<Option<String>, String> {
    #[cfg(target_os = "macos")]
    {
        use block2::RcBlock;
        use objc2::MainThreadMarker;
        use objc2_app_kit::{NSModalResponseCancel, NSModalResponseOK, NSOpenPanel, NSWindow};
        use objc2_foundation::{NSString, NSURL};
        use std::cell::RefCell;

        let start = start.filter(|start| Path::new(start).is_dir());
        let (send, receive) = oneshot::channel();
        app.run_on_main_thread(move || {
            let parent = match window.ns_window() {
                Ok(parent) => parent,
                Err(error) => {
                    let _ = send.send(Err(error.to_string()));
                    return;
                }
            };
            let panel = NSOpenPanel::openPanel(MainThreadMarker::new().expect("Tauri main thread"));
            panel.setCanChooseDirectories(true);
            panel.setCanChooseFiles(false);
            panel.setAllowsMultipleSelection(false);
            panel.setShowsHiddenFiles(true);
            if let Some(start) = start {
                panel.setDirectoryURL(Some(&NSURL::fileURLWithPath_isDirectory(
                    &NSString::from_str(&start),
                    true,
                )));
            }
            let selected = panel.clone();
            let send = RefCell::new(Some(send));
            let complete = RcBlock::new(move |response| {
                let result = if response == NSModalResponseOK {
                    selected
                        .URL()
                        .and_then(|url| url.path())
                        .map(|path| Some(path.to_string()))
                        .ok_or_else(|| "The selected folder has no local path".to_owned())
                } else if response == NSModalResponseCancel {
                    Ok(None)
                } else {
                    Err("The folder chooser could not open".to_owned())
                };
                if let Some(send) = send.borrow_mut().take() {
                    let _ = send.send(result);
                }
            });
            // Tauri owns this NSWindow; AppKit is called only on its main thread.
            panel.beginSheetModalForWindow_completionHandler(
                unsafe { &*parent.cast::<NSWindow>() },
                &complete,
            );
        })
        .map_err(|error| error.to_string())?;
        receive.await.map_err(|error| error.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri_plugin_dialog::DialogExt;
        let mut panel = app.dialog().file().set_parent(&window);
        if let Some(start) = start.filter(|start| std::path::Path::new(start).is_dir()) {
            panel = panel.set_directory(start);
        }
        panel
            .blocking_pick_folder()
            .map(|chosen| {
                chosen
                    .into_path()
                    .map(|path| path.to_string_lossy().into_owned())
                    .map_err(|error| error.to_string())
            })
            .transpose()
    }
}

fn manager_request(url: &tauri::Url) -> bool {
    url.scheme() == "zerolux"
        && url.host_str() == Some("workspaces")
        && matches!(url.path(), "" | "/")
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
}

/// The workspace a window shows, from its label `workspace-<profile>-<generation>`.
/// A workspace window's label: its workspace, its place among that workspace's windows, and
/// which window it is.
fn view_label(profile: &str, place: usize, generation: u64) -> String {
    format!("workspace-{profile}-{place}-{generation}")
}

/// The workspace a window's label names, and its place among the workspace's windows.
fn view_of(label: &str) -> Option<(&str, usize)> {
    let (rest, _) = label.strip_prefix("workspace-")?.rsplit_once('-')?;
    let (id, place) = rest.rsplit_once('-')?;
    Some((id, place.parse().ok()?))
}

pub(crate) fn profile_of(label: &str) -> Option<&str> {
    view_of(label).map(|(id, _)| id)
}

/// What the window-state plugin keeps a workspace window's frame under: its workspace and place,
/// so the next window in that place, after a quit or an update, opens where it was.
fn state_key(label: &str) -> &str {
    match view_of(label) {
        Some(_) => label.rsplit_once('-').map_or(label, |(key, _)| key),
        None => label,
    }
}

/// What the plugin keeps of a window: where it is and how large, maximized or full screen.
fn window_state() -> tauri_plugin_window_state::StateFlags {
    use tauri_plugin_window_state::StateFlags;
    StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED | StateFlags::FULLSCREEN
}

/// A workspace's windows by their place, the first place first; a place left empty has none.
type Places = Vec<Option<SavedView>>;

fn by_place(views: impl IntoIterator<Item = (usize, SavedView)>) -> Places {
    let mut places = Places::new();
    for (place, view) in views {
        if places.len() < place {
            places.resize(place, None);
        }
        places[place - 1] = Some(view);
    }
    places
}

/// The session its file keeps: none before the first window.
fn read_session(root: &Path) -> Result<HashMap<String, Places>> {
    match std::fs::read(root.join(WINDOWS)) {
        Ok(bytes) => serde_json::from_slice(&bytes).context("Read the windows of the last session"),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(HashMap::new()),
        Err(error) => Err(error.into()),
    }
}

/// The session: each workspace's windows by place, those open, on their pages, over those of the
/// last session not open again yet.
fn session_of(
    unopened: &HashMap<String, Places>,
    open: impl IntoIterator<Item = (String, usize, Option<String>)>,
) -> HashMap<String, Places> {
    let mut views: HashMap<String, Vec<(usize, SavedView)>> = HashMap::new();
    for (id, places) in unopened {
        let saved = places.iter().enumerate();
        views
            .entry(id.clone())
            .or_default()
            .extend(saved.filter_map(|(at, view)| Some((at + 1, view.clone()?))));
    }
    for (id, place, path) in open {
        let view = SavedView {
            path,
            ..Default::default()
        };
        views.entry(id).or_default().push((place, view));
    }
    views
        .into_iter()
        .map(|(id, views)| (id, by_place(views)))
        .collect()
}

/// The workspace in front.
pub(crate) fn active_profile<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Option<String> {
    app.state::<Commands>()
        .view
        .lock()
        .expect("desktop view lock")
        .active
        .clone()
}

/// Which of a workspace's windows came later, from the same label.
pub(crate) fn generation_of(label: &str) -> u64 {
    label
        .rsplit('-')
        .next()
        .and_then(|part| part.parse().ok())
        .unwrap_or(0)
}

/// Asks the desktop for something from its menu or the Dock, without waiting for its answer.
pub(crate) fn ask(app: &tauri::AppHandle, action: Action) {
    let (reply, _) = oneshot::channel();
    let _ = app.state::<Commands>().send.try_send((action, reply));
}

/// The app is asked to open, from the Dock, `open` or a second launch: the running app shows a
/// workspace. While it closes, nothing would take the request: it opens again once closed.
fn reopen(app: &tauri::AppHandle) {
    if !app
        .try_state::<Lifecycle>()
        .is_some_and(|state| state.keep_for_next())
    {
        ask(app, Action::Reopen);
    }
}

/// The settings with no workspace's window open: in the window of this computer's own ZeroLux.
pub(crate) fn show_settings(app: &tauri::AppHandle) {
    let own = app
        .state::<Commands>()
        .view
        .lock()
        .expect("desktop view lock")
        .profiles
        .iter()
        .find(|entry| entry.profile.source == Source::Local)
        .map(|entry| entry.profile.id.clone());
    if let Some(id) = own {
        ask_and_tell(
            app,
            Action::Open {
                id,
                page: Some("/settings".into()),
            },
        );
    }
}

/// Asks the desktop for something, and says in a dialog when it could not be done.
pub(crate) fn ask_and_tell(app: &tauri::AppHandle, action: Action) {
    let (reply, answer) = oneshot::channel();
    if app
        .state::<Commands>()
        .send
        .try_send((action, reply))
        .is_err()
    {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Ok(Err(error)) = answer.await {
            use tauri_plugin_dialog::DialogExt;
            app.dialog().message(error).title("ZeroLux").show(|_| {});
        }
    });
}

pub(crate) fn show_manager(app: &tauri::AppHandle, profile: Option<&str>) {
    if let Some(window) = app.get_webview_window(MANAGER) {
        let _ = window.show();
        let _ = window.set_focus();
        if let Some(id) = profile {
            let id = serde_json::to_string(id).expect("profile ID");
            let _ = window.eval(format!("window.zeroluxDesktopFocus?.({id})"));
        }
    }
}

fn render(app: &tauri::AppHandle, view: &View) {
    crate::tray::changed(app);
    // The windows' switchers list the workspaces as they are now.
    let _ = tauri::Emitter::emit(app, "zerolux-workspaces", ());
    if let Some(window) = app.get_webview_window(MANAGER)
        && window.url().ok().as_ref().is_some_and(local::boot_page)
    {
        let value = serde_json::to_string(view).expect("desktop view");
        let _ = window.eval(format!("window.zeroluxDesktopState?.({value})"));
    }
}

/// The kernel's files this app carries (web app, sign-in, runners, Bun, LiveKit server),
/// written out once into its data folder; its programs are found there first from then on.
fn carried(data: &Path) -> Result<PathBuf> {
    zerolux::carry::unpack(data)?
        .context("This build carries no kernel files: build the app with `bun run desktop:build`")
}

impl Host {
    fn resources(&self) -> Result<PathBuf> {
        carried(&self.root.root)
    }

    fn snapshot(&self, busy: bool, error: Option<String>) -> View {
        let kernel = self.running();
        let instance = self.catalog.instance.as_ref();
        View {
            revision: 0,
            profiles: self
                .catalog
                .profiles
                .iter()
                .map(|profile| {
                    let local = profile.source == Source::Local;
                    ProfileView {
                        profile: profile.clone(),
                        running: local && kernel.is_some(),
                        data_directory: instance
                            .filter(|_| local)
                            .map(|instance| instance.directory.clone()),
                        database: instance
                            .filter(|_| local)
                            .map(|instance| instance.database()),
                        local_url: kernel
                            .filter(|_| local)
                            .map(|kernel| kernel.url.to_string()),
                    }
                })
                .collect(),
            active: self.active.clone(),
            kernel: KernelView {
                running: kernel.is_some(),
            },
            computers: self.computers.views(),
            ready: true,
            busy,
            error,
        }
    }

    fn publish(&self, busy: bool, error: Option<String>) -> View {
        let mut snapshot = self.snapshot(busy, error);
        {
            let mut current = self.view.lock().expect("desktop view lock");
            snapshot.revision = current.revision + 1;
            *current = snapshot.clone();
        }
        render(&self.app, &snapshot);
        snapshot
    }

    fn save(&mut self, catalog: Catalog) -> Result<()> {
        if let Err(error) = catalog.save(&self.root.root) {
            // Atomic rename may have committed even if its following fsync failed.
            if let Ok(observed) = Catalog::load(&self.root.root) {
                self.catalog = observed;
            }
            return Err(error);
        }
        self.catalog = catalog;
        Ok(())
    }

    /// The app's kernel, when it runs.
    fn running(&self) -> Option<&Kernel> {
        self.kernel
            .as_ref()
            .filter(|kernel| !kernel.task.is_finished())
    }

    /// This computer's ZeroLux, started if need be, with the lease of its database when it was
    /// taken over: its address.
    async fn start(&mut self, lease: Option<zerolux::lease::Lease>) -> Result<tauri::Url> {
        if let Some(kernel) = self.running() {
            return Ok(kernel.url.clone());
        }
        if let Some(previous) = self.kernel.take() {
            let _ = previous.task.await;
        }
        let instance = self
            .catalog
            .instance
            .clone()
            .context("This computer has no ZeroLux of its own yet")?;
        let resources = self.resources()?;
        let network = instance
            .network
            .clone()
            .unwrap_or_else(|| crate::catalog::Network::local(0));
        let livekit = match &instance.services {
            Some(file) => serde_json::from_slice::<zerolux::livekit::LiveKitConfig>(
                &std::fs::read(self.root.root.join(file))
                    .context("Read the kernel's private service settings")?,
            )
            .context("Read the kernel's private service settings")?,
            None => zerolux::livekit::LiveKitConfig::from_env(instance.directory.clone()),
        };
        let options = ServerOptions {
            address: network.address(),
            expose: None,
            network: zerolux::network::Start {
                access: network.access,
                keeper: Some(Arc::new(NetworkKeeper(
                    self.app.state::<Commands>().send.clone(),
                ))),
            },
            public: network
                .public_origin
                .as_ref()
                .map(|origin| {
                    zerolux::api::PublicOrigin::new(origin, network.public_livekit_url.clone())
                })
                .transpose()?,
            data_dir: instance.directory.clone(),
            database: zerolux::db::Location::Sqlite(instance.database()),
            web_dir: resources.join("web"),
            livekit: Some(livekit),
            runner: Some(RunnerProgram::bundled(&resources)),
            auth: Some(zerolux::auth::AuthEntry {
                bun: executable("bun"),
                entry: resources.join("auth/server.js"),
            }),
        };
        #[cfg(target_os = "macos")]
        let activity = crate::activity::LocalKernel::new();
        let server = match lease {
            Some(lease) => Server::start_with_lease(options, lease).await,
            None => Server::start(options).await,
        }
        .context("Start this computer's ZeroLux")?;
        let network = crate::catalog::Network {
            port: server.address().port(),
            ..network
        };
        // The address stays the same across launches: the windows' storage is by origin.
        if instance.network.as_ref() != Some(&network) {
            let mut catalog = self.catalog.clone();
            if let Some(instance) = catalog.instance.as_mut() {
                instance.network = Some(network.clone());
            }
            if let Err(error) = self.save(catalog) {
                server.shutdown().await?;
                return Err(error);
            }
        }
        let url: tauri::Url = server.url().parse().expect("bound kernel URL");
        let (stop, mut stopped) = watch::channel(false);
        let task = tokio::spawn(async move {
            #[cfg(target_os = "macos")]
            let _activity = activity;
            server
                .run_until(async {
                    let _ = stopped.wait_for(|stopped| *stopped).await;
                })
                .await
        });
        self.kernel = Some(Kernel {
            url: url.clone(),
            network,
            stop,
            task,
        });
        Ok(url)
    }

    /// Stops the app's kernel and waits for it; whether it was running.
    async fn stop_kernel(&mut self) -> Result<bool> {
        let Some(kernel) = self.kernel.take() else {
            return Ok(false);
        };
        kernel.stop.send_replace(true);
        let running = !kernel.task.is_finished();
        kernel
            .task
            .await
            .context("Wait for the app's kernel to stop")??;
        Ok(running)
    }

    /// The ZeroLux a profile reaches, verified, this computer's started first.
    async fn verified(&mut self, profile: &Profile) -> Result<connection::VerifiedKernel> {
        let url = match &profile.source {
            Source::Existing { url } => connection::kernel_url(url)?,
            Source::Local => self.start(None).await?,
        };
        connection::verify(url.as_str(), profile.instance_id.as_deref()).await
    }

    /// Forgets the windows their person closed.
    fn prune(&mut self) {
        let open = self.app.webview_windows();
        for views in self.windows.values_mut() {
            views.retain(|view| open.contains_key(view.window.label()));
        }
        self.windows.retain(|_, views| !views.is_empty());
    }

    async fn open(&mut self, id: &str) -> Result<()> {
        self.open_on(id, None).await
    }

    /// A ZeroLux's window, a new one on `page` when it has none open.
    async fn open_on(&mut self, id: &str, page: Option<&str>) -> Result<()> {
        self.prune();
        let mut profile = self.catalog.profile(id)?.clone();
        let verified = self.verified(&profile).await?;
        profile.observe(&verified)?;
        ensure!(!*self.stopped.borrow(), "The desktop is closing");
        for view in self.windows.get(id).into_iter().flatten() {
            view.window.set_title(&profile.name)?;
        }
        // Its windows as they were: after an update with their drafts, else as the last session
        // left them. One that does not open is told, and the others open.
        let mut failed = None;
        if !self.windows.contains_key(id) {
            failed = self
                .restore_profile_views(&profile, &verified.url)
                .await
                .err();
            if self.windows.contains_key(id) {
                self.unopened.remove(id);
            } else if failed.is_none() {
                failed = self.reopen_views(&profile, &verified.url, page).await.err();
            }
        }
        if !self.windows.contains_key(id) {
            if let Some(error) = failed {
                return Err(error);
            }
            let saved = if profile.app_ui {
                page.map(|path| SavedView {
                    path: Some(path.to_owned()),
                    ..Default::default()
                })
            } else {
                Some(SavedView {
                    can_leave: Some(true),
                    reason: None,
                    drafts: Some(self.legacy_drafts(&profile, &verified.url).await?),
                    path: None,
                })
            };
            let window = self
                .build_view(&profile, &verified.url, saved.as_ref(), 1)
                .await?;
            self.windows.insert(id.to_owned(), vec![window]);
        }
        profile.app_ui = true;
        let mut catalog = self.catalog.clone();
        *catalog.profile_mut(id)? = profile;
        catalog.selected = Some(id.to_owned());
        self.save(catalog)?;
        self.activate(id)?;
        failed.map_or(Ok(()), Err)
    }

    /// A workspace's latest window comes forward; other workspaces' windows stay as they are,
    /// side by side as in VS Code.
    fn activate(&mut self, id: &str) -> Result<()> {
        self.active = Some(id.to_owned());
        if let Some(view) = self.windows.get(id).and_then(|views| views.last()) {
            view.window.show()?;
            view.window.unminimize()?;
            view.window.set_focus()?;
        }
        if let Some(manager) = self.app.get_webview_window(MANAGER) {
            manager.hide()?;
        }
        Ok(())
    }

    /// Another window of a workspace, a little below and to the right of the one before, as
    /// the system's own windows open; the first opens it.
    async fn new_window(&mut self, id: Option<String>, page: Option<String>) -> Result<()> {
        self.prune();
        let focused = self.app.webview_windows().into_values().find_map(|window| {
            window
                .is_focused()
                .unwrap_or(false)
                .then(|| profile_of(window.label()).map(str::to_owned))
                .flatten()
        });
        let Some(id) = id
            .or(focused)
            .or_else(|| self.active.clone())
            .or_else(|| self.catalog.selected.clone())
        else {
            show_manager(&self.app, None);
            return Ok(());
        };
        if !self.windows.contains_key(&id) {
            return self.open(&id).await;
        }
        let profile = self.catalog.profile(&id)?.clone();
        let verified = self.verified(&profile).await?;
        let saved = page.map(|path| SavedView {
            path: Some(path),
            ..Default::default()
        });
        let taken: Vec<_> = self.windows[&id].iter().map(WorkspaceView::place).collect();
        let place = (1..).find(|place| !taken.contains(place)).unwrap_or(1);
        let view = self
            .build_view(&profile, &verified.url, saved.as_ref(), place)
            .await?;
        if let Some(position) = self
            .windows
            .get(&id)
            .and_then(|views| views.last())
            .and_then(|last| last.window.outer_position().ok())
        {
            let step = (28.0 * view.window.scale_factor()?) as i32;
            view.window.set_position(tauri::PhysicalPosition::new(
                position.x + step,
                position.y + step,
            ))?;
        }
        self.windows.entry(id.clone()).or_default().push(view);
        self.activate(&id)
    }

    /// Back from the Dock with no window: the last session's windows when the app started without
    /// them, else the workspace last in front, else the one last opened, else the choice of
    /// workspaces.
    async fn reopen(&mut self) -> Result<()> {
        self.prune();
        if self.windows.is_empty() && !self.unopened.is_empty() {
            let reopened = self.reopen_windows().await;
            if self.windows.is_empty() {
                show_manager(&self.app, None);
            }
            return reopened;
        }
        if let Some(id) = self
            .active
            .clone()
            .filter(|id| self.windows.contains_key(id))
            .or_else(|| self.catalog.selected.clone())
        {
            return self.open(&id).await;
        }
        show_manager(&self.app, None);
        Ok(())
    }

    fn browser_store<'a>(
        &self,
        mut builder: WebviewWindowBuilder<'a, tauri::Wry, tauri::AppHandle>,
        profile: &Profile,
        legacy: bool,
    ) -> Result<WebviewWindowBuilder<'a, tauri::Wry, tauri::AppHandle>> {
        if legacy && profile.legacy_browser {
            return Ok(builder);
        }
        let id = uuid::Uuid::parse_str(&profile.id)?;
        #[cfg(target_os = "macos")]
        {
            builder = builder.data_store_identifier(*id.as_bytes());
        }
        #[cfg(not(target_os = "macos"))]
        {
            let directory = self.root.root.join("webviews").join(id.to_string());
            std::fs::create_dir_all(&directory)?;
            builder = builder.data_directory(directory);
        }
        Ok(builder)
    }

    async fn legacy_drafts(
        &mut self,
        profile: &Profile,
        url: &tauri::Url,
    ) -> Result<HashMap<String, String>> {
        self.generation += 1;
        let endpoint = url.join("api/health")?;
        let expected = endpoint.clone();
        let (loaded, ready) = oneshot::channel();
        let loaded = Mutex::new(Some(loaded));
        // A JSON endpoint, not the remote app: import only this origin's drafts, with no
        // remote native capability and without copying cookies or opening any database.
        let builder = WebviewWindowBuilder::new(
            &self.app,
            format!("draft-import-{}-{}", profile.id, self.generation),
            WebviewUrl::External(endpoint),
        )
        .visible(false)
        .disable_javascript()
        .on_navigation(move |next| next == &expected)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .on_page_load(move |_, page| {
            if page.event() == tauri::webview::PageLoadEvent::Finished
                && let Some(loaded) = loaded.lock().expect("draft import load lock").take()
            {
                let _ = loaded.send(());
            }
        });
        let window = self.browser_store(builder, profile, true)?.build()?;
        let result = async {
            tokio::time::timeout(Duration::from_secs(10), ready)
                .await
                .context("The previous draft store did not load")??;
            ensure!(window.url()? == url.join("api/health")?, "The previous draft origin did not load");
            let (send, receive) = oneshot::channel();
            let send = Mutex::new(Some(send));
            window.eval_with_callback("(() => { try { const drafts=localStorage.getItem('zerolux-drafts'); return {status:'ok',drafts}; } catch { return {status:'unavailable'}; } })()", move |value| {
                if let Some(send) = send.lock().expect("draft import lock").take() {
                    let _ = send.send(value);
                }
            })?;
            let json = tokio::time::timeout(Duration::from_secs(5), receive)
                .await
                .context("The previous draft store did not answer")??;
            let envelope: serde_json::Value = serde_json::from_str(&json)?;
            ensure!(envelope["status"] == "ok", "The previous drafts could not be read");
            let saved: Option<String> = serde_json::from_value(envelope.get("drafts").context("Missing previous draft snapshot")?.clone())?;
            saved
                .map(|text| serde_json::from_str(&text))
                .transpose()
                .context("Read previous drafts")
                .map(Option::unwrap_or_default)
        }
        .await;
        window.close().context("Close the draft import view")?;
        result
    }

    async fn build_view(
        &mut self,
        profile: &Profile,
        url: &tauri::Url,
        saved: Option<&SavedView>,
        place: usize,
    ) -> Result<WorkspaceView> {
        self.generation += 1;
        let label = view_label(&profile.id, place, self.generation);
        self.app
            .state::<crate::extension_ui::Kernels>()
            .set(&profile.id, url);
        let navigation = self.app.clone();
        let popup = self.app.clone();
        let profile_id = profile.id.clone();
        let popup_id = profile.id.clone();
        let context = serde_json::json!({"profileId":profile.id,"instanceId":profile.instance_id,"managed":profile.source == Source::Local,"kernelUrl":url.as_str(),"platform":std::env::consts::OS});
        // Once per window, not again on a reload: its drafts and the page it was on.
        let restore = match saved {
            Some(saved) => {
                let drafts = match &saved.drafts {
                    Some(drafts) => {
                        let json = serde_json::to_string(drafts)?;
                        let migration = !profile.app_ui;
                        format!(
                            "let drafts={json}; if ({migration}) {{ const existing=localStorage.getItem('zerolux-drafts'); if (existing!==null) drafts=JSON.parse(existing); }} if (drafts===null || typeof drafts!=='object' || Array.isArray(drafts) || Object.values(drafts).some(v=>typeof v!=='string')) throw new Error('Invalid saved drafts'); window.zeroluxRestoredDrafts=drafts; window.zeroluxDraftImportSaved=false; try {{ localStorage.setItem('zerolux-drafts',JSON.stringify(drafts)); window.zeroluxDraftImportSaved=true; }} catch {{}}"
                        )
                    }
                    None => String::new(),
                };
                let marker = uuid::Uuid::new_v4();
                let route =
                    serde_json::to_string(&saved.path.as_deref().and_then(local::app_route))?;
                format!(
                    "let restore=true; try {{ restore=sessionStorage.getItem('zerolux-restored')!=='{marker}'; }} catch {{}} if (restore) {{ {drafts} const route={route}; if (route) history.replaceState(null,'',route); try {{ sessionStorage.setItem('zerolux-restored','{marker}'); }} catch {{}} }}"
                )
            }
            None => String::new(),
        };
        let script = format!(
            "if ((location.protocol==='tauri:' && location.host==='localhost') || location.origin==='http://tauri.localhost') {{ Object.defineProperty(window,'zeroluxDesktop',{{value:Object.freeze({context})}}); if (location.pathname==='/index.html') history.replaceState(null,'','/'); {restore} }}"
        );
        let (loaded, ready) = oneshot::channel();
        let loaded = Mutex::new(Some(loaded));
        let mut builder =
            WebviewWindowBuilder::new(&self.app, label, WebviewUrl::App("index.html".into()))
                .title(&profile.name)
                .visible(false)
                // WebKit suspends a web view out of sight by default. This one is meant to
                // stay connected and to notify: it asks not to be.
                .background_throttling(BackgroundThrottlingPolicy::Disabled)
                .inner_size(1280.0, 820.0)
                .min_inner_size(800.0, 560.0)
                .initialization_script(script)
                // A file the page saves goes to Downloads, by the name it gives.
                .on_download(|_, _| true)
                // Files dropped on the page reach it, as in a browser.
                .disable_drag_drop_handler()
                .on_page_load(move |_, page| {
                    if page.event() == tauri::webview::PageLoadEvent::Finished
                        && local::app_page(page.url())
                        && let Some(loaded) = loaded.lock().expect("workspace load lock").take()
                    {
                        let _ = loaded.send(());
                    }
                })
                .on_navigation(move |next| {
                    if manager_request(next) {
                        show_manager(&navigation, Some(&profile_id));
                        return false;
                    }
                    // Its own pages, and the frames of extensions' pages.
                    let allowed = local::app_page(next) || crate::extension_ui::page(next);
                    if !allowed {
                        open_external(&navigation, next);
                    }
                    allowed
                })
                .on_new_window(move |next, _| {
                    if manager_request(&next) {
                        show_manager(&popup, Some(&popup_id));
                    } else {
                        open_external(&popup, &next);
                    }
                    tauri::webview::NewWindowResponse::Deny
                });
        #[cfg(target_os = "macos")]
        {
            // Centred in the page's 48px header, which keeps its first 92px for them.
            builder = builder
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(tauri::LogicalPosition::new(17.0, 26.0));
        }
        #[cfg(not(target_os = "macos"))]
        {
            builder = builder.decorations(false);
        }
        let window = self
            .browser_store(builder, profile, false)?
            .build()
            .context("Open the workspace view")?;
        // Closing a window closes it alone, as in VS Code. The app stays in the tray, its
        // kernels at work, until it is quit.
        let view = WorkspaceView { window };
        let result = async {
            tokio::time::timeout(Duration::from_secs(10), ready)
                .await
                .context("The workspace view did not load")??;
            if !profile.app_ui {
                let (send, receive) = oneshot::channel();
                let send = Mutex::new(Some(send));
                view.window.eval_with_callback(
                    "window.zeroluxDraftImportSaved === true",
                    move |value| {
                        if let Some(send) = send.lock().expect("draft persistence lock").take() {
                            let _ = send.send(value);
                        }
                    },
                )?;
                let value = tokio::time::timeout(Duration::from_secs(5), receive).await??;
                ensure!(value == "true", "Imported drafts could not be saved");
            }
            ensure!(!*self.stopped.borrow(), "The desktop is closing");
            Ok::<(), anyhow::Error>(())
        }
        .await;
        if let Err(error) = result {
            let _ = view.close();
            return Err(error);
        }
        Ok(view)
    }

    /// Each of a workspace's windows, with its drafts and place, once nothing waits to be sent in
    /// any; their input stays frozen meanwhile.
    async fn prepare_views(&self, id: &str) -> Result<Places> {
        let mut saved = Vec::new();
        for view in self.windows.get(id).into_iter().flatten() {
            saved.push((view.place(), Self::prepare_view(view).await?));
        }
        Ok(by_place(saved))
    }

    async fn prepare_view(view: &WorkspaceView) -> Result<SavedView> {
        let (send, receive) = oneshot::channel();
        let send = Mutex::new(Some(send));
        // Freeze user input in the same JS turn as the synchronous outbox check. Only
        // app-owned drafts move between addresses of this same verified workspace;
        // cookies and unrelated local storage are never copied.
        view.window.eval_with_callback(r#"(() => {
            const state = typeof window.zeroluxWorkspaceState === 'function' ? window.zeroluxWorkspaceState() : {canLeave:null};
            if (state.canLeave !== true) return {canLeave:state.canLeave, reason:state.reason};
            const saved = {...state, path: location.pathname + location.search + location.hash};
            document.body.inert = true;
            return saved;
        })()"#, move |value| {
            if let Some(send) = send.lock().expect("view snapshot lock").take() { let _ = send.send(value); }
        })?;
        let json = tokio::time::timeout(Duration::from_secs(5), receive)
            .await
            .context("The workspace did not answer")??;
        let saved: SavedView =
            serde_json::from_str(&json).context("Read the workspace's navigation state")?;
        ensure!(
            saved.can_leave.is_some(),
            "Update this kernel's web interface first"
        );
        ensure!(
            saved.can_leave == Some(true),
            "{}",
            saved
                .reason
                .as_deref()
                .unwrap_or("This workspace has messages waiting to be sent")
        );
        Ok(saved)
    }

    fn unfreeze(&self, id: &str) {
        for view in self.windows.get(id).into_iter().flatten() {
            let _ = view.window.eval("document.body.inert = false");
        }
    }

    async fn edit(&mut self, id: &str, url: &str) -> Result<()> {
        let mut profile = self.catalog.profile(id)?.clone();
        ensure!(
            matches!(profile.source, Source::Existing { .. }),
            "An app-managed workspace's address cannot be changed"
        );
        let verified = connection::verify(url, profile.instance_id.as_deref()).await?;
        if profile.existing_url() == Some(verified.url.as_str()) {
            profile.observe(&verified)?;
            let mut catalog = self.catalog.clone();
            *catalog.profile_mut(id)? = profile;
            return self.save(catalog);
        }
        ensure!(
            profile.app_ui,
            "Open this workspace once before changing its address"
        );
        self.prune();
        let prepared = self.prepare_views(id).await;
        let result: Result<()> = async {
            let saved = prepared?;
            profile.observe(&verified)?;
            // Each window again at the new address, where it was, with its drafts.
            let mut replacements = Vec::new();
            for (at, one) in saved.iter().enumerate() {
                let Some(one) = one else { continue };
                match self
                    .build_view(&profile, &verified.url, Some(one), at + 1)
                    .await
                {
                    Ok(view) => replacements.push(view),
                    Err(error) => {
                        for view in &replacements {
                            let _ = view.close();
                        }
                        return Err(error);
                    }
                }
            }
            let mut catalog = self.catalog.clone();
            *catalog.profile_mut(id)? = profile;
            if let Err(error) = self.save(catalog) {
                for view in &replacements {
                    let _ = view.close();
                }
                return Err(error);
            }
            if !replacements.is_empty() {
                for view in &replacements {
                    view.window.show()?;
                }
                for previous in self
                    .windows
                    .insert(id.to_owned(), replacements)
                    .into_iter()
                    .flatten()
                {
                    previous.close()?;
                }
                if self.active.as_deref() == Some(id) {
                    self.activate(id)?;
                }
            }
            Ok(())
        }
        .await;
        self.unfreeze(id);
        result
    }

    /// A workspace's saved windows, each in its place: those that open, still hidden, and the
    /// places of those that do not, with why.
    async fn restore_places(
        &mut self,
        profile: &Profile,
        url: &tauri::Url,
        places: &Places,
    ) -> (Vec<WorkspaceView>, Places, Result<()>) {
        let mut views = Vec::new();
        let mut failed = Vec::new();
        let mut error = None;
        for (at, state) in places.iter().enumerate() {
            let Some(state) = state else { continue };
            match self.build_view(profile, url, Some(state), at + 1).await {
                Ok(view) => views.push(view),
                Err(failure) => {
                    failed.push((at + 1, state.clone()));
                    error.get_or_insert(failure);
                }
            }
        }
        (views, by_place(failed), error.map_or(Ok(()), Err))
    }

    /// Windows that opened join their workspace's, shown.
    fn show_views(&mut self, id: &str, views: Vec<WorkspaceView>) -> Result<()> {
        if views.is_empty() {
            return Ok(());
        }
        let open = self.windows.entry(id.to_owned()).or_default();
        let from = open.len();
        open.extend(views);
        for view in &open[from..] {
            view.window.show()?;
        }
        Ok(())
    }

    /// A workspace's windows of the last session, the one in front on `page` when one is named.
    /// One that does not open stays in the session for the next time.
    async fn reopen_views(
        &mut self,
        profile: &Profile,
        url: &tauri::Url,
        page: Option<&str>,
    ) -> Result<()> {
        let Some(mut places) = self.unopened.remove(&profile.id) else {
            return Ok(());
        };
        if let Some(page) = page
            && let Some(front) = places.iter_mut().rev().find_map(Option::as_mut)
        {
            front.path = Some(page.to_owned());
        }
        let (views, failed, opened) = self.restore_places(profile, url, &places).await;
        if !failed.is_empty() {
            self.unopened.insert(profile.id.clone(), failed);
        }
        self.show_views(&profile.id, views)?;
        opened
    }

    async fn replacement_views(
        &mut self,
        profile: &Profile,
        url: &tauri::Url,
        saved: &[Option<SavedView>],
    ) -> Result<Vec<WorkspaceView>> {
        let mut views = Vec::new();
        for (at, state) in saved.iter().enumerate() {
            let Some(state) = state else { continue };
            match self.build_view(profile, url, Some(state), at + 1).await {
                Ok(view) => views.push(view),
                Err(error) => {
                    for view in views {
                        let _ = view.close();
                    }
                    return Err(error);
                }
            }
        }
        Ok(views)
    }

    fn replace_views(&mut self, id: &str, views: Vec<WorkspaceView>) -> Result<()> {
        let current = self.windows.entry(id.to_owned()).or_default();
        // Keep every window tracked even when the OS refuses a show or close. The caller
        // can then unfreeze all surviving views after a committed ownership change.
        replace_tracked(
            current,
            views,
            |view| view.window.show().map_err(Into::into),
            WorkspaceView::close,
        )
        .context("The workspace changed ownership, but some windows could not be replaced")
    }

    async fn adopt(&mut self, id: &str, directory: &Path) -> Result<()> {
        ensure!(
            Catalog::pending_adoptions(&self.root.root)?.is_empty() || self.running().is_none(),
            "An ownership transfer is still being reconciled; restart the app before another transfer"
        );
        self.catalog.recover_adoptions(&self.root.root).await?;
        // One ZeroLux of its own per computer: the CLI's becomes it, or this one stays.
        ensure!(
            self.catalog.instance.is_none(),
            "This computer already runs its own ZeroLux: connect to the CLI's address instead"
        );
        let previous = self.catalog.profile(id)?.clone();
        let info = adoption_info(&previous, directory).await?;
        self.resources()?;
        self.prune();
        let result = self.adopt_prepared(&previous, info).await;
        self.unfreeze(id);
        result
    }

    async fn adopt_prepared(
        &mut self,
        previous: &Profile,
        info: zerolux::handoff::Info,
    ) -> Result<()> {
        let saved = self.prepare_views(&previous.id).await?;
        let private_name = format!("runtime-{}.json", previous.id);
        let private_path = self.root.root.join(&private_name);
        let private_before = match std::fs::read(&private_path) {
            Ok(bytes) => Some(serde_json::from_slice::<serde_json::Value>(&bytes)?),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.into()),
        };
        let journal = AdoptionJournal {
            previous: previous.clone(),
            info: info.clone(),
            private_before,
        };
        journal.save(&self.root.root)?;
        let kernel_before = self.catalog.instance.clone();
        let view_kernel = self
            .app
            .state::<crate::extension_ui::Kernels>()
            .get(&previous.id);
        let transfer = zerolux::handoff::Transfer::begin(&info, &previous.id).await?;
        let result: Result<Vec<WorkspaceView>> = async {
            let lease = zerolux::lease::Lease::acquire(&zerolux::db::Location::Sqlite(
                info.database.clone(),
            ))?;
            info.validate(
                &info.directory,
                previous.instance_id.as_deref().unwrap_or_default(),
            )?;
            let backup = self
                .root
                .root
                .join("backups")
                .join(format!("adoption-{}", uuid::Uuid::new_v4()));
            zerolux::platform::private_dir(&backup)?;
            crate::updates::backup(&info.database, &backup.join("workspace.db")).await?;
            for (source, name) in [
                (info.directory.join("host-id"), "host-id"),
                (info.directory.join("extensions/vault.key"), "vault.key"),
            ] {
                if source.is_file() {
                    let target = backup.join(name);
                    std::fs::copy(source, &target)?;
                    std::fs::OpenOptions::new()
                        .write(true)
                        .open(target)?
                        .sync_all()?;
                }
            }
            crate::preferences::write_json(
                &backup,
                "adoption.json",
                &serde_json::json!({"previous": previous, "kernel": info}),
            )?;
            crate::preferences::write_json(
                &self.root.root,
                &private_name,
                &transfer.configuration.livekit,
            )?;
            // The CLI's kernel becomes this app's, with its address and its services.
            let mut catalog = self.catalog.clone();
            catalog.instance = Some(Instance::taken_over(&info, &previous.id));
            self.save(catalog)?;
            let mut profile = previous.adopted()?;
            let url = self.start(Some(lease)).await?;
            let verified = connection::verify(url.as_str(), profile.instance_id.as_deref()).await?;
            profile.observe(&verified)?;
            let views = self
                .replacement_views(&profile, &verified.url, &saved)
                .await?;
            let mut catalog = self.catalog.clone();
            *catalog.profile_mut(&previous.id)? = profile;
            if let Err(error) = self.save(catalog) {
                for view in views {
                    let _ = view.close();
                }
                return Err(error);
            }
            Ok(views)
        }
        .await;
        match result {
            Ok(views) => {
                // After ownership is persisted, a lost IPC acknowledgement is indeterminate,
                // never permission to stop this kernel and let the CLI race it.
                let acknowledgement = transfer.finish(true).await;
                let decision = match zerolux::handoff::Decision::read(&info, &previous.id).await {
                    Ok(decision) => decision,
                    Err(error) => {
                        self.replace_views(&previous.id, views)?;
                        return Err(error.context("Ownership is still being reconciled; the desktop keeps this workspace running"));
                    }
                };
                let committed = decision.committed;
                drop(decision);
                if committed {
                    let recovered = journal.recover(&self.root.root, &mut self.catalog).await;
                    let replaced = self.replace_views(&previous.id, views);
                    recovered?;
                    replaced?;
                    // The durable receipt resolves an ACK lost after the CLI committed.
                    Ok(())
                } else {
                    for view in views {
                        let _ = view.close();
                    }
                    self.stop_kernel().await?;
                    journal.recover(&self.root.root, &mut self.catalog).await?;
                    self.restore_kernel(kernel_before)?;
                    if let Some(url) = &view_kernel {
                        self.app
                            .state::<crate::extension_ui::Kernels>()
                            .set(&previous.id, url);
                    }
                    acknowledgement
                        .context("The transfer was not committed; the CLI retains this workspace")
                }
            }
            Err(error) => {
                let mut recovery = Vec::new();
                if let Err(stopped) = self.stop_kernel().await {
                    recovery.push(format!("Stop the attempted kernel: {stopped:#}"));
                }
                if let Err(restored) = self.restore_kernel(kernel_before) {
                    recovery.push(format!("Restore the kernel's address: {restored:#}"));
                }
                if let Some(url) = &view_kernel {
                    self.app
                        .state::<crate::extension_ui::Kernels>()
                        .set(&previous.id, url);
                }
                if let Err(cancelled) = transfer.finish(false).await {
                    recovery.push(format!("The CLI was asked to resume: {cancelled:#}"));
                }
                if let Err(restored) = journal.recover(&self.root.root, &mut self.catalog).await {
                    recovery.push(format!("Recover the previous connection: {restored:#}"));
                }
                if recovery.is_empty() {
                    Err(error)
                } else {
                    anyhow::bail!("{error:#}; {}", recovery.join("; "))
                }
            }
        }
    }

    /// The kernel's address as it was before a transfer that did not happen, when nothing
    /// else changed it since.
    fn restore_kernel(&mut self, before: Option<Instance>) -> Result<()> {
        if self.running().is_none() && self.catalog.instance != before {
            let mut catalog = self.catalog.clone();
            catalog.instance = before;
            self.save(catalog)?;
        }
        Ok(())
    }

    /// The app's kernel serves this computer's networks, or stopped serving them: kept, so it
    /// starts the same way the next time.
    fn keep_access(&mut self, access: bool) -> Result<()> {
        if let Some(kernel) = self.kernel.as_mut() {
            kernel.network.access = access;
        }
        let mut catalog = self.catalog.clone();
        let Some(network) = catalog
            .instance
            .as_mut()
            .and_then(|instance| instance.network.as_mut())
        else {
            return Ok(());
        };
        if network.access == access {
            return Ok(());
        }
        network.access = access;
        self.save(catalog)
    }

    /// The app's kernel at another address: its windows come back there, where they were, with
    /// their drafts. Nothing changes when it cannot.
    async fn change_network(&mut self, network: crate::catalog::Network) -> Result<()> {
        network.validate()?;
        ensure!(network.port != 0, "Choose a port from 1 to 65535");
        let before = self
            .catalog
            .instance
            .clone()
            .context("This computer has no ZeroLux of its own yet")?;
        if before.network.as_ref() == Some(&network)
            && self
                .running()
                .is_none_or(|kernel| kernel.network == network)
        {
            return Ok(());
        }
        let mut catalog = self.catalog.clone();
        if let Some(instance) = catalog.instance.as_mut() {
            instance.network = Some(network);
        }
        if self.running().is_none() {
            return self.save(catalog);
        }
        let profile = self
            .catalog
            .local()
            .cloned()
            .context("This computer's ZeroLux is not saved")?;
        self.prune();
        let result: Result<()> = async {
            let saved = self.prepare_views(&profile.id).await?;
            self.save(catalog)?;
            self.stop_kernel().await?;
            let reopened: Result<Vec<WorkspaceView>> = async {
                let verified = self.verified(&profile).await?;
                self.replacement_views(&profile, &verified.url, &saved)
                    .await
            }
            .await;
            match reopened {
                Ok(views) => self.replace_views(&profile.id, views),
                Err(error) => {
                    self.stop_kernel().await?;
                    let mut catalog = self.catalog.clone();
                    catalog.instance = Some(before);
                    self.save(catalog)?;
                    self.start(None)
                        .await
                        .context("The previous address could not start again")?;
                    Err(error)
                }
            }
        }
        .await;
        self.unfreeze(&profile.id);
        result
    }

    async fn perform(&mut self, action: Action) -> Result<()> {
        match action {
            Action::List => {}
            Action::Open { id, page: None } => self.open(&id).await?,
            Action::Open {
                id,
                page: Some(page),
            } => self.open_at(&id, &page).await?,
            Action::Add { url } => {
                let verified = connection::verify(&url, None).await?;
                if let Some(saved) = self
                    .catalog
                    .profiles
                    .iter()
                    .find(|profile| profile.instance_id.as_ref() == Some(&verified.id))
                {
                    let id = saved.id.clone();
                    return self.open(&id).await;
                }
                let mut catalog = self.catalog.clone();
                let id = catalog.add_existing(&verified)?;
                self.save(catalog)?;
                self.open(&id).await?;
            }
            Action::NewWorkspace => {
                let mut catalog = self.catalog.clone();
                let id = catalog.add_local(self.root.root.join("instance"));
                self.save(catalog)?;
                self.open_at(&id, NEW_WORKSPACE).await?;
            }
            Action::Edit { id, url } => self.edit(&id, &url).await?,
            Action::Adopt { id, directory } => self.adopt(&id, Path::new(&directory)).await?,
            Action::KeepAccess { access } => self.keep_access(access)?,
            Action::Restart {
                port,
                public_origin,
                public_livekit_url,
            } => {
                let network = self
                    .running()
                    .map(|kernel| kernel.network.clone())
                    .or_else(|| self.catalog.instance.as_ref()?.network.clone())
                    .context("This computer has no ZeroLux of its own yet")?;
                self.change_network(crate::catalog::Network {
                    port,
                    public_origin,
                    public_livekit_url,
                    ..network
                })
                .await?
            }
            Action::Startup { id, enabled } => {
                let mut catalog = self.catalog.clone();
                let profile = catalog.profile_mut(&id)?;
                ensure!(
                    profile.source == Source::Local,
                    "Only this computer's ZeroLux can start with the app"
                );
                profile.start_on_launch = enabled;
                self.save(catalog)?;
            }
            Action::Join { url, code, name } => {
                let program = RunnerProgram::bundled(&self.resources()?);
                self.computers.join(&url, &code, &name, program).await?;
            }
            Action::Leave { id } => self.computers.leave(&id).await?,
            Action::NewWindow { id } => self.new_window(id, None).await?,
            Action::Reopen => self.reopen().await?,
            Action::Switch {
                id,
                replacing,
                page,
            } => self.switch(&id, replacing.as_deref(), page).await?,
            Action::InstallUpdate(pending) => self.install_update(*pending).await?,
            Action::Forget { id } => {
                self.prune();
                if let Err(error) = self.prepare_views(&id).await {
                    self.unfreeze(&id);
                    return Err(error);
                }
                if self.catalog.profile(&id)?.source == Source::Local
                    && let Err(error) = self.stop_kernel().await
                {
                    self.unfreeze(&id);
                    return Err(error);
                }
                let mut catalog = self.catalog.clone();
                catalog.forget(&id)?;
                if let Err(error) = self.save(catalog) {
                    self.unfreeze(&id);
                    return Err(error);
                }
                crate::credentials::forget(&id);
                self.unopened.remove(&id);
                for view in self.windows.remove(&id).into_iter().flatten() {
                    view.close()?;
                }
                if self.active.as_deref() == Some(&id) {
                    self.active = None;
                }
                show_manager(&self.app, None);
                // Browser storage and the kernel's files are deliberately not deleted here.
            }
        }
        Ok(())
    }

    /// A ZeroLux's window on a page of its own, as New Workspace opens this computer's.
    async fn open_at(&mut self, id: &str, page: &str) -> Result<()> {
        let open = self.windows.contains_key(id);
        self.open_on(id, Some(page)).await?;
        // A window already open goes to the page itself.
        if open && let Some(view) = self.windows.get(id).and_then(|views| views.last()) {
            let _ =
                tauri::Emitter::emit_to(&view.window, view.window.label(), "zerolux-open", page);
        }
        Ok(())
    }

    /// Another ZeroLux from a window's switcher. In a window of its own; or instead of the
    /// window that asks, where it was, once that one's sends are done. One already open comes
    /// forward.
    async fn switch(
        &mut self,
        id: &str,
        replacing: Option<&str>,
        page: Option<String>,
    ) -> Result<()> {
        self.prune();
        let Some(label) = replacing else {
            return self.new_window(Some(id.to_owned()), page).await;
        };
        if self.windows.contains_key(id) {
            return self.activate(id);
        }
        let Some(current) = self
            .app
            .get_webview_window(label)
            .filter(|window| profile_of(window.label()).is_some_and(|from| from != id))
        else {
            return self.open(id).await;
        };
        let view = WorkspaceView {
            window: current.clone(),
        };
        Self::prepare_view(&view).await?;
        let frame = (
            current.outer_position()?,
            current.inner_size()?,
            current.is_maximized()?,
        );
        if let Err(error) = self.open(id).await {
            let _ = current.eval("document.body.inert = false");
            return Err(error);
        }
        if let Some(view) = self.windows.get(id).and_then(|views| views.last()) {
            let (position, size, maximized) = frame;
            if maximized {
                view.window.maximize()?;
            } else {
                view.window.set_position(position)?;
                view.window.set_size(size)?;
            }
        }
        current.close()?;
        Ok(())
    }

    async fn initial(&mut self, launch: LaunchOptions) -> Result<()> {
        // Network changes an earlier version left unfinished were read with its connections.
        for entry in std::fs::read_dir(&self.root.root)? {
            let name = entry?.file_name();
            let name = name.to_string_lossy();
            if name.starts_with("network-") && name.ends_with(".json") {
                std::fs::remove_file(self.root.root.join(name.as_ref()))?;
            }
        }
        let resumed = self.catalog.recover_adoptions(&self.root.root).await?;
        let mut startup_errors: Vec<_> = resumed.into_iter().map(|name| format!("{name}: the previous CLI kept ownership after an interrupted transfer; retry Run with this app")).collect();
        // The last session's windows, until each opens again with its workspace.
        match read_session(&self.root.root) {
            Ok(session) => {
                self.remembered = session.clone();
                self.unopened = session;
            }
            Err(error) => startup_errors.push(format!("{error:#}")),
        }
        let profiles: Vec<_> = self
            .catalog
            .profiles
            .iter()
            .filter(|profile| profile.start_on_launch)
            .cloned()
            .collect();
        for profile in profiles {
            if let Err(error) = self.start(None).await {
                self.startup_retry.insert(
                    profile.id.clone(),
                    (1, tokio::time::Instant::now() + Duration::from_secs(2)),
                );
                startup_errors.push(format!("{}: {error:#}", profile.name));
            }
        }
        let restored = self.restore_update_views().await;
        if launch.autostart {
            restored?;
            ensure!(
                startup_errors.is_empty(),
                "Workspace startup: {}",
                startup_errors.join("; ")
            );
            return Ok(());
        }
        let opened = self.initial_workspace(launch).await;
        opened?;
        restored?;
        ensure!(
            startup_errors.is_empty(),
            "Workspace startup: {}",
            startup_errors.join("; ")
        );
        Ok(())
    }

    async fn retry_startups(&mut self) {
        let due: Vec<_> = self
            .startup_retry
            .iter()
            .filter(|(_, (_, when))| *when <= tokio::time::Instant::now())
            .map(|(id, (attempt, _))| (id.clone(), *attempt))
            .collect();
        if due.is_empty() {
            return;
        }
        let mut errors = Vec::new();
        for (id, attempt) in due {
            self.startup_retry.remove(&id);
            let Ok(profile) = self.catalog.profile(&id).cloned() else {
                continue;
            };
            if !profile.start_on_launch {
                continue;
            }
            if let Err(error) = self.start(None).await {
                if attempt < 6 {
                    self.startup_retry.insert(
                        id,
                        (
                            attempt + 1,
                            tokio::time::Instant::now()
                                + Duration::from_secs(2u64.pow(attempt + 1).min(60)),
                        ),
                    );
                }
                errors.push(format!("{}: {error:#}", profile.name));
            }
        }
        let previous = self.view.lock().expect("desktop view lock").error.clone();
        let error = if errors.is_empty() {
            previous.filter(|error| !error.starts_with("Workspace startup:"))
        } else {
            Some(format!("Workspace startup: {}", errors.join("; ")))
        };
        self.publish(false, error);
    }

    async fn initial_workspace(&mut self, launch: LaunchOptions) -> Result<()> {
        if launch.choose_workspace {
            return Ok(());
        }
        // The last session's windows come back, whichever workspace the launch names besides.
        let session = !self.unopened.is_empty();
        let reopened = self.reopen_windows().await;
        if let Some(url) = launch.connect {
            let canonical = connection::kernel_url(&url)?;
            match self
                .catalog
                .profiles
                .iter()
                .find(|profile| profile.existing_url() == Some(canonical.as_str()))
            {
                Some(profile) => {
                    let id = profile.id.clone();
                    self.open(&id).await?;
                }
                None => self.perform(Action::Add { url }).await?,
            }
        } else if launch.local {
            match self
                .catalog
                .profiles
                .iter()
                .find(|profile| profile.source == Source::Local)
            {
                Some(profile) => {
                    let id = profile.id.clone();
                    self.open(&id).await?;
                }
                None => self.perform(Action::NewWorkspace).await?,
            }
        } else if !session && let Some(id) = self.catalog.selected.clone() {
            self.open(&id).await?;
        }
        reopened
    }

    /// Restore every window's drafts and route after an update, including background workspaces.
    async fn restore_update_views(&mut self) -> Result<()> {
        let file = self.root.root.join("update-views.json");
        let saved = match std::fs::read(&file) {
            Ok(bytes) => serde_json::from_slice::<UpdateViews>(&bytes)
                .context("Read the windows saved before the update")?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.into()),
        };
        // A failed installation must never restore an old snapshot over drafts edited later.
        if saved.version != zerolux::build::version() {
            std::fs::remove_file(file)?;
            return Ok(());
        }
        let selected = self.catalog.selected.clone();
        let mut deferred = Vec::new();
        for id in saved.views.keys() {
            if let Err(error) = self.open(id).await {
                deferred.push(format!("{id}: {error:#}"));
            }
        }
        let mut catalog = self.catalog.clone();
        catalog.selected = selected;
        self.save(catalog)?;
        ensure!(
            deferred.is_empty(),
            "Some windows could not reopen; their drafts are kept until you open them: {}",
            deferred.join("; ")
        );
        Ok(())
    }

    /// An offline workspace keeps its snapshots until its next successful open. A successful
    /// profile is removed atomically, so another unavailable profile cannot duplicate its views.
    async fn restore_profile_views(&mut self, profile: &Profile, url: &tauri::Url) -> Result<()> {
        let file = self.root.root.join("update-views.json");
        let mut saved: UpdateViews = match std::fs::read(&file) {
            Ok(bytes) => serde_json::from_slice(&bytes)?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.into()),
        };
        if saved.version != zerolux::build::version() {
            return Ok(());
        }
        let Some(states) = saved.views.remove(&profile.id) else {
            return Ok(());
        };
        if states.is_empty() {
            return UpdateViews::persist(&self.root.root, Some(&saved));
        }
        let (views, failed, opened) = self.restore_places(profile, url, &states).await;
        // A window that did not open keeps its drafts for the next time.
        if !failed.is_empty() {
            saved.views.insert(profile.id.clone(), failed);
        }
        if let Err(error) = UpdateViews::persist(&self.root.root, Some(&saved)) {
            for view in views {
                let _ = view.close();
            }
            return Err(error);
        }
        self.show_views(&profile.id, views)?;
        opened
    }

    async fn install_update(&mut self, pending: crate::updates::Pending) -> Result<()> {
        let databases: Vec<_> = self
            .catalog
            .profiles
            .iter()
            .filter(|profile| profile.source == Source::Local)
            .filter_map(|profile| {
                Some((
                    profile.id.clone(),
                    self.catalog.instance.as_ref()?.database(),
                ))
            })
            .collect();
        let databases: Vec<_> = databases
            .into_iter()
            .filter(|(_, path)| path.is_file())
            .collect();
        ensure!(
            databases.is_empty() || pending.schema == zerolux::build::schema(),
            "This update changes the workspace schema; this pre-release cannot install it automatically"
        );
        let previous_views: Option<UpdateViews> =
            match std::fs::read(self.root.root.join("update-views.json")) {
                Ok(bytes) => Some(serde_json::from_slice(&bytes)?),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                Err(error) => return Err(error.into()),
            };
        self.app
            .state::<Lifecycle>()
            .phase
            .compare_exchange(0, 3, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| anyhow::anyhow!("The desktop is already closing"))?;
        self.prune();
        let mut running = false;
        let mut leases = Vec::new();
        let mut stopped = false;
        let mut computers_stopped = false;
        let result: Result<()> = async {
            let mut saved = HashMap::new();
            for id in self.windows.keys() {
                saved.insert(id.clone(), self.prepare_views(id).await?);
            }
            // Where each window is, kept by the plugin before the app restarts.
            tauri_plugin_window_state::AppHandleExt::save_window_state(&self.app, window_state())?;
            let checkpoint = UpdateViews::merge(
                previous_views.as_ref(),
                pending.update.version.clone(),
                saved,
            );
            UpdateViews::persist(&self.root.root, Some(&checkpoint))?;
            // Freeze is only a browser-input guard. The snapshot is taken after the kernel
            // has stopped, while the database leases prevent another writer starting.
            stopped = true;
            running = self
                .stop_kernel()
                .await
                .context("Stop the app's kernel before updating")?;
            for (_, database) in &databases {
                leases.push(zerolux::lease::Lease::acquire(
                    &zerolux::db::Location::Sqlite(database.clone()),
                )?);
            }
            let directory = self
                .root
                .root
                .join("backups")
                .join(format!("update-{}", uuid::Uuid::new_v4()));
            if !databases.is_empty() {
                std::fs::create_dir_all(&directory)?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    std::fs::set_permissions(&directory, std::fs::Permissions::from_mode(0o700))?;
                }
                for (id, database) in &databases {
                    crate::updates::backup(database, &directory.join(format!("{id}.db"))).await?;
                }
                crate::preferences::write_json(
                    &directory,
                    "update.json",
                    &serde_json::json!({
                        "from": zerolux::build::info(), "to": pending.update.version,
                        "databases": databases, "schema": pending.schema,
                    }),
                )?;
            }
            // Joined computers stop their links cooperatively, never the remote kernel or
            // native agents. Their carried resources are kept in versioned directories.
            let empty = Links::new(self.root.root.join("computer"));
            std::mem::replace(&mut self.computers, empty)
                .shutdown()
                .await;
            computers_stopped = true;
            let install = pending.clone();
            tauri::async_runtime::spawn_blocking(move || {
                install.update.install(install.bytes.as_slice())
            })
            .await??;
            #[cfg(not(windows))]
            crate::restart::restart(&self.app)?;
            self.app
                .state::<Lifecycle>()
                .phase
                .store(2, Ordering::Release);
            #[cfg(not(windows))]
            {
                self.app.exit(0);
                Ok(())
            }
            #[cfg(windows)]
            self.app.restart()
        }
        .await;
        if result.is_ok() {
            return Ok(());
        }
        // An installer or backup failure leaves the old installation usable. No database
        // restore is attempted: the original database has never been replaced.
        drop(leases);
        let mut recovery = Vec::new();
        if let Err(error) = UpdateViews::persist(&self.root.root, previous_views.as_ref()) {
            recovery.push(format!(
                "The saved update windows could not be recovered: {error}"
            ));
        }
        if stopped {
            if running && let Err(error) = self.start(None).await {
                recovery.push(format!("This computer's ZeroLux: {error:#}"));
            }
            if computers_stopped && let Ok(resources) = self.resources() {
                self.computers = Links::start(
                    self.root.root.join("computer"),
                    &RunnerProgram::bundled(&resources),
                );
            }
        }
        for id in self.windows.keys() {
            self.unfreeze(id);
        }
        self.app
            .state::<Lifecycle>()
            .phase
            .store(0, Ordering::Release);
        if recovery.is_empty() {
            result
        } else {
            Err(anyhow::anyhow!(
                "{}; some local kernels could not restart: {}",
                result.unwrap_err(),
                recovery.join("; ")
            ))
        }
    }

    /// The session, kept as it changes, as a browser keeps its own: after a quit, a crash or a
    /// forced exit, every window opens again where it was.
    fn remember_windows(&mut self) {
        self.prune();
        let open = self.windows.iter().flat_map(|(id, views)| {
            views.iter().map(|view| {
                let path = view
                    .window
                    .url()
                    .ok()
                    .filter(local::app_page)
                    .map(|url| local::route(&url));
                (id.clone(), view.place(), path)
            })
        });
        let session = session_of(&self.unopened, open);
        if session == self.remembered {
            return;
        }
        let kept = if session.is_empty() {
            match std::fs::remove_file(self.root.root.join(WINDOWS)) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.into()),
                _ => Ok(()),
            }
        } else {
            crate::preferences::write_json(&self.root.root, WINDOWS, &session)
        };
        match kept {
            Ok(()) => self.remembered = session,
            Err(error) => eprintln!("The open windows could not be kept: {error:#}"),
        }
    }

    /// The session kept again, unless the app is closing or updating, as its windows go with it.
    fn keep_session(&mut self) {
        if self
            .app
            .try_state::<Lifecycle>()
            .is_none_or(|state| state.phase.load(Ordering::Acquire) == 0)
        {
            self.remember_windows();
        }
    }

    /// The last session's windows, again in their places on their pages; the workspace that was
    /// in front comes in front.
    async fn reopen_windows(&mut self) -> Result<()> {
        if self.unopened.is_empty() {
            return Ok(());
        }
        let selected = self.catalog.selected.clone();
        let mut errors = Vec::new();
        for id in self.unopened.keys().cloned().collect::<Vec<_>>() {
            let Ok(name) = self
                .catalog
                .profile(&id)
                .map(|profile| profile.name.clone())
            else {
                // Its workspace is no longer saved.
                self.unopened.remove(&id);
                continue;
            };
            if let Err(error) = self.open(&id).await {
                errors.push(format!("{name}: {error:#}"));
            }
        }
        let mut catalog = self.catalog.clone();
        catalog.selected = selected.clone();
        self.save(catalog)?;
        if let Some(id) = selected.filter(|id| self.windows.contains_key(id)) {
            self.activate(&id)?;
        }
        ensure!(
            errors.is_empty(),
            "Some windows could not reopen: {}",
            errors.join("; ")
        );
        Ok(())
    }

    async fn shutdown(mut self) {
        self.remember_windows();
        std::mem::replace(&mut self.computers, Links::new(PathBuf::new()))
            .shutdown()
            .await;
        if let Err(error) = self.stop_kernel().await {
            eprintln!("The app's kernel did not stop cleanly: {error:#}");
        }
    }
}

fn supported_platform() -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        // Wry otherwise silently falls back to a shared data store. The bundle declares
        // the same minimum; this also covers development/unbundled executables.
        let output = zerolux::platform::std_command("/usr/bin/sw_vers")
            .arg("-productVersion")
            .output()?;
        let version = String::from_utf8(output.stdout)?;
        let major = version
            .trim()
            .split('.')
            .next()
            .and_then(|part| part.parse::<u32>().ok());
        ensure!(
            output.status.success() && major.is_some_and(|major| major >= 14),
            "ZeroLux desktop requires macOS 14 or later to isolate workspace data"
        );
    }
    Ok(())
}

/// Where the desktop keeps its data: the system's place for the app, or a test's own.
pub(crate) fn data_root(app: &tauri::AppHandle) -> tauri::Result<PathBuf> {
    std::env::var_os("ZEROLUX_DESKTOP_DATA_DIR")
        .map(PathBuf::from)
        .map(Ok)
        .unwrap_or_else(|| app.path().app_data_dir())
}

pub fn run(launch: LaunchOptions) -> Result<()> {
    supported_platform()?;
    let mut context = tauri::generate_context!();
    context.package_info_mut().version = zerolux::build::version().parse()?;
    let wait_for_parent = launch.wait_for_parent;
    let mut builder = tauri::Builder::default().plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("previous-instance")
            .setup(move |app, _| {
                if wait_for_parent {
                    local::wait_for_previous(&data_root(app)?, Duration::from_secs(30))?;
                }
                Ok(())
            })
            .build(),
    );
    // A test's data-root override must never forward to the personal installation.
    if std::env::var_os("ZEROLUX_DESKTOP_DATA_DIR").is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if !args.iter().any(|arg| arg == "--autostart") && app.try_state::<Commands>().is_some()
            {
                reopen(app);
            }
        }));
    }
    // Each workspace window opens again where the one in its place was, as large, maximized or
    // full screen, by the window-state plugin. A test's own data root keeps its own.
    let mut window_state = tauri_plugin_window_state::Builder::new()
        .with_state_flags(window_state())
        .map_label(state_key)
        // It sees the key: workspace windows only, never the manager, the tray or a draft import.
        .with_filter(|key| key.starts_with("workspace-"));
    if let Some(root) = std::env::var_os("ZEROLUX_DESKTOP_DATA_DIR") {
        window_state = window_state.with_filename(
            PathBuf::from(root)
                .join("window-state.json")
                .to_string_lossy(),
        );
    }
    builder = builder.plugin(window_state.build());
    // The tray's panel is a panel of macOS's own: over full-screen apps, without activating.
    #[cfg(target_os = "macos")]
    {
        builder = builder.plugin(tauri_nspanel::init());
    }
    let app = builder
        .plugin(crate::autostart::plugin())
        // The voice line's key, held in any app.
        .plugin(crate::voice::plugin())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        // The page's own `Notification` reaches the system's notifications.
        .plugin(tauri_plugin_notification::init())
        // Only `choose_folder` opens it: pages are given no dialog of their own.
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(crate::extension_ui::Kernels::default())
        .manage(crate::notices::Rooms::new(std::env::current_exe()?))
        .on_page_load(|webview, page| {
            if page.event() == tauri::webview::PageLoadEvent::Started {
                webview
                    .state::<crate::notices::Rooms>()
                    .detach(webview.label(), None);
            }
        })
        .register_asynchronous_uri_scheme_protocol(
            crate::extension_ui::SCHEME,
            crate::extension_ui::serve,
        )
        .invoke_handler(tauri::generate_handler![
            workspace_action,
            workspace_adoption_preview,
            network_kernels,
            crate::notices::notice_subscribe,
            crate::notices::notice_unsubscribe,
            open_link,
            open_microphone_settings,
            choose_folder,
            crate::chrome::window_control,
            crate::credentials::read_workspace_credential,
            crate::credentials::write_workspace_credential,
            crate::tray::tray_workspaces,
            crate::tray::tray_credential,
            crate::tray::tray_report,
            crate::tray::tray_resize,
            crate::tray::tray_hide,
            crate::tray::tray_open,
            crate::tray::tray_new_window,
            crate::tray::tray_notify,
            crate::updates::update_status,
            crate::updates::update_check,
            crate::updates::update_channel,
            crate::updates::update_download,
            crate::updates::update_install,
            crate::autostart::autostart_status,
            crate::autostart::autostart_set,
            desktop_workspaces,
            desktop_switch,
            desktop_page,
            reveal_file,
            open_image,
            crate::menu::menu_commands,
            crate::menu::menu_sections,
            crate::menu::menu_run,
            crate::menu::menu_popup,
            crate::voice::voice_line,
            crate::voice::voice_pill
        ])
        .on_menu_event(|app, event| crate::menu::run(app, event.id().as_ref()))
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::Focused(focused) => {
                if *focused {
                    crate::menu::focused(window);
                }
                crate::voice::focus_changed(window.app_handle());
            }
            tauri::WindowEvent::Destroyed => {
                window
                    .state::<crate::notices::Rooms>()
                    .detach(window.label(), None);
                crate::menu::closed(window);
                crate::voice::closed(window.app_handle(), window.label());
                session_changed(window.app_handle());
            }
            _ => {}
        })
        .setup(move |app| {
            crate::autostart::refresh(app.handle());
            let view = Arc::new(Mutex::new(View::default()));
            let page_view = view.clone();
            let (send, mut commands) = mpsc::channel(4);
            let session = Arc::new(Notify::new());
            app.manage(Commands {
                send,
                view: view.clone(),
                session: session.clone(),
            });
            let navigation = app.handle().clone();
            let popup = app.handle().clone();
            let manager =
                WebviewWindowBuilder::new(app, MANAGER, WebviewUrl::App("desktop.html".into()))
                    .visible(!launch.autostart)
                    .title("ZeroLux")
                    .inner_size(860.0, 580.0)
                    .min_inner_size(640.0, 460.0)
                    .on_navigation(move |url| {
                        let allowed = local::boot_page(url);
                        if !allowed {
                            open_external(&navigation, url);
                        }
                        allowed
                    })
                    .on_new_window(move |url, _| {
                        open_external(&popup, &url);
                        tauri::webview::NewWindowResponse::Deny
                    })
                    .on_page_load(move |window, _| {
                        let snapshot = page_view.lock().expect("desktop view lock").clone();
                        render(window.app_handle(), &snapshot);
                    })
                    .build()?;
            let handle = app.handle().clone();
            manager.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let active = handle
                        .state::<Commands>()
                        .view
                        .lock()
                        .expect("desktop view lock")
                        .active
                        .clone();
                    // The active workspace's latest window comes back, else any one's; with
                    // none the app stays in the tray.
                    let back = handle
                        .webview_windows()
                        .into_values()
                        .filter_map(|window| {
                            let profile = profile_of(window.label())?;
                            Some((
                                active.as_deref() == Some(profile),
                                generation_of(window.label()),
                                window,
                            ))
                        })
                        .max_by_key(|(front, generation, _)| (*front, *generation));
                    if let Some((_, _, window)) = back {
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                    if let Some(manager) = handle.get_webview_window(MANAGER) {
                        let _ = manager.hide();
                    }
                }
            });
            crate::menu::install(app.handle())?;
            crate::notify::install(app.handle());
            crate::tray::install(app.handle())?;
            crate::voice::install(app.handle())?;
            let data = data_root(app.handle()).context("Locate desktop data directory");
            let (stop, mut stopped) = watch::channel(false);
            let task_handle = app.handle().clone();
            let task = tauri::async_runtime::spawn(async move {
                let root = data.and_then(LocalWorkspace::open).map(Arc::new);
                let loaded = root.and_then(|root| {
                    let catalog = Catalog::load(&root.root)?;
                    catalog.save(&root.root)?;
                    Ok((root, catalog))
                });
                let (root, catalog) = match loaded {
                    Ok(loaded) => loaded,
                    Err(error) => {
                        let snapshot = View {
                            revision: 1,
                            error: Some(format!("{error:#}")),
                            ..Default::default()
                        };
                        *view.lock().expect("desktop view lock") = snapshot.clone();
                        render(&task_handle, &snapshot);
                        return;
                    }
                };
                crate::updates::initialize(&task_handle, root.root.clone());
                // The workspaces this computer joined connect again with the app.
                let computers = carried(&root.root).map(|resources| {
                    Links::start(
                        root.root.join("computer"),
                        &RunnerProgram::bundled(&resources),
                    )
                });
                let computers = match computers {
                    Ok(computers) => computers,
                    // Without the app's runners, its sessions could not start: they wait.
                    Err(error) => {
                        eprintln!("Joined workspaces are not connected: {error:#}");
                        Links::new(root.root.join("computer"))
                    }
                };
                let mut host = Host {
                    app: task_handle,
                    root,
                    catalog,
                    kernel: None,
                    windows: HashMap::new(),
                    unopened: HashMap::new(),
                    remembered: HashMap::new(),
                    active: None,
                    generation: 0,
                    view,
                    stopped: stopped.clone(),
                    computers,
                    startup_retry: HashMap::new(),
                };
                host.publish(true, None);
                let background = launch.autostart;
                let error = host
                    .initial(launch)
                    .await
                    .err()
                    .map(|error| format!("{error:#}"));
                host.publish(false, error.clone());
                host.keep_session();
                if error.is_some() && !background {
                    show_manager(&host.app, None);
                }
                let mut startup_tick = tokio::time::interval(Duration::from_secs(2));
                loop {
                    if *stopped.borrow() {
                        break;
                    }
                    let command = tokio::select! {
                        _=async { let _ = stopped.wait_for(|stop| *stop).await; }=>break,
                        _=startup_tick.tick()=>{ host.retry_startups().await; continue; },
                        // A joined workspace connected, broke or stopped: shown as it is,
                        // keeping what the last action said.
                        _=host.computers.changed()=>{
                            let error = host.view.lock().expect("desktop view lock").error.clone();
                            host.publish(false, error);
                            continue;
                        }
                        _=session.notified()=>{ host.keep_session(); continue; },
                        command=commands.recv()=>command,
                    };
                    let Some((action, reply)) = command else {
                        break;
                    };
                    if *stopped.borrow() {
                        break;
                    }
                    if !matches!(action, Action::List) {
                        host.publish(true, None);
                    }
                    let result = host.perform(action).await;
                    host.keep_session();
                    let error = result.as_ref().err().map(|error| format!("{error:#}"));
                    let snapshot = host.publish(false, error.clone());
                    let _ = reply.send(match error {
                        Some(error) => Err(error),
                        None => Ok(snapshot),
                    });
                }
                host.shutdown().await;
            });
            app.manage(Lifecycle {
                stop,
                task: Mutex::new(Some(task)),
                phase: AtomicU8::new(0),
                again: AtomicBool::new(false),
            });
            let signal_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                zerolux::server::shutdown_signal().await;
                signal_handle.exit(0);
            });
            Ok(())
        })
        .build(context)?;
    app.run(|handle, event| {
        // A quit from the Dock, AppleScript, a logout or a shutdown takes the app's own way out,
        // below, as its menu's Quit does: the kernel stops before the app ends.
        #[cfg(target_os = "macos")]
        if let RunEvent::Ready = event {
            crate::quit::install(handle);
            return;
        }
        // The Dock's icon pressed, or `open`, with no window open: a workspace comes back. While
        // the app closes, also with its windows still there: it opens again once closed.
        #[cfg(target_os = "macos")]
        if let RunEvent::Reopen {
            has_visible_windows,
            ..
        } = event
        {
            if !has_visible_windows
                || handle
                    .try_state::<Lifecycle>()
                    .is_some_and(|state| state.closing())
            {
                reopen(handle);
            }
            return;
        }
        if let RunEvent::ExitRequested { api, .. } = event {
            let Some(state) = handle.try_state::<Lifecycle>() else {
                return;
            };
            if state.phase.load(Ordering::Acquire) == 2 {
                return;
            }
            api.prevent_exit();
            if state
                .phase
                .compare_exchange(0, 1, Ordering::AcqRel, Ordering::Acquire)
                .is_err()
            {
                return;
            }
            state.stop.send_replace(true);
            let task = state.task.lock().expect("lifecycle lock").take();
            let handle = handle.clone();
            tauri::async_runtime::spawn(async move {
                if let Some(task) = task {
                    let _ = task.await;
                }
                let state = handle.state::<Lifecycle>();
                state.phase.store(2, Ordering::Release);
                // Asked to open while it closed: the next app waits for this one to be gone.
                if state.again.load(Ordering::Acquire) {
                    #[cfg(not(windows))]
                    if let Err(error) = crate::restart::restart(&handle) {
                        eprintln!("The app could not open again: {error:#}");
                    }
                    #[cfg(windows)]
                    return handle.request_restart();
                }
                handle.exit(0);
            });
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_request_to_open_while_the_app_closes_is_kept_for_the_app_after_it() {
        let lifecycle = Lifecycle {
            stop: watch::channel(false).0,
            task: Mutex::new(None),
            phase: AtomicU8::new(0),
            again: AtomicBool::new(false),
        };
        // Running, or updating, which opens the next app itself: it shows itself.
        for phase in [0, 3] {
            lifecycle.phase.store(phase, Ordering::Release);
            assert!(!lifecycle.keep_for_next());
        }
        assert!(!lifecycle.again.load(Ordering::Acquire));
        // While its kernel stops, and as it ends: the next app opens once it has closed.
        for phase in [1, 2] {
            lifecycle.again.store(false, Ordering::Release);
            lifecycle.phase.store(phase, Ordering::Release);
            assert!(lifecycle.keep_for_next());
            assert!(lifecycle.again.load(Ordering::Acquire));
        }
    }

    #[test]
    fn a_zerolux_opens_on_the_page_the_manager_names_or_where_it_was() {
        let open = |json| serde_json::from_str::<Action>(json).unwrap();
        assert!(matches!(
            open(r#"{"action":"open","id":"aspen","page":"/settings"}"#),
            Action::Open { id, page: Some(page) } if id == "aspen" && page == "/settings"
        ));
        assert!(matches!(
            open(r#"{"action":"open","id":"aspen"}"#),
            Action::Open { page: None, .. }
        ));
    }

    #[test]
    fn failed_window_replacement_keeps_every_survivor_tracked_for_unfreeze() {
        let mut current = vec![1, 2];
        assert!(
            replace_tracked(
                &mut current,
                vec![3, 4],
                |id| {
                    ensure!(*id != 4, "fixture show failure");
                    Ok(())
                },
                |_| Ok(())
            )
            .is_err()
        );
        assert_eq!(current, vec![3, 4, 1, 2]);
        let mut current = vec![1, 2];
        assert!(
            replace_tracked(
                &mut current,
                vec![3],
                |_| Ok(()),
                |id| {
                    ensure!(*id != 2, "fixture close failure");
                    Ok(())
                }
            )
            .is_err()
        );
        assert_eq!(current, vec![3, 2]);
        replace_tracked(&mut current, vec![4], |_| Ok(()), |_| Ok(())).unwrap();
        assert_eq!(current, vec![4]);
    }

    fn draft(text: &str) -> Places {
        vec![Some(SavedView {
            can_leave: Some(true),
            reason: None,
            drafts: Some(HashMap::from([("chat".into(), text.into())])),
            path: Some("/chats".into()),
        })]
    }

    #[test]
    fn another_update_keeps_offline_drafts_and_a_failed_install_restores_its_previous_checkpoint() {
        let root = tempfile::tempdir().unwrap();
        let previous = UpdateViews {
            version: "0.0.1-beta.1".into(),
            views: HashMap::from([
                ("offline".into(), draft("deferred")),
                ("open".into(), draft("old")),
            ]),
        };
        UpdateViews::persist(root.path(), Some(&previous)).unwrap();
        let next = UpdateViews::merge(
            Some(&previous),
            "0.0.1-rc.1".into(),
            HashMap::from([("open".into(), draft("new"))]),
        );
        UpdateViews::persist(root.path(), Some(&next)).unwrap();
        let read = || {
            serde_json::from_slice::<UpdateViews>(
                &std::fs::read(root.path().join("update-views.json")).unwrap(),
            )
            .unwrap()
        };
        let saved = read();
        assert_eq!(
            saved.views["offline"][0]
                .as_ref()
                .unwrap()
                .drafts
                .as_ref()
                .unwrap()["chat"],
            "deferred"
        );
        assert_eq!(
            saved.views["open"][0]
                .as_ref()
                .unwrap()
                .drafts
                .as_ref()
                .unwrap()["chat"],
            "new"
        );
        // Installation fails: restore only the pre-existing deferred checkpoint.
        UpdateViews::persist(root.path(), Some(&previous)).unwrap();
        assert_eq!(read().version, "0.0.1-beta.1");
        // A successful profile does not repeat because another profile stays offline.
        let mut remaining = read();
        remaining.views.remove("open");
        UpdateViews::persist(root.path(), Some(&remaining)).unwrap();
        assert_eq!(read().views.len(), 1);
        assert!(read().views.contains_key("offline"));
        UpdateViews::persist(root.path(), None).unwrap();
        assert!(!root.path().join("update-views.json").exists());
    }

    #[test]
    fn a_window_names_its_workspace_and_its_place() {
        let label = view_label("6f0c1d2e-aaaa-bbbb-cccc-0123456789ab", 2, 7);
        assert_eq!(
            view_of(&label),
            Some(("6f0c1d2e-aaaa-bbbb-cccc-0123456789ab", 2))
        );
        assert_eq!(profile_of("manager"), None);
        assert_eq!(profile_of("draft-import-x-1"), None);
    }

    #[test]
    fn a_window_keeps_the_frame_of_its_place_whichever_window_is_there() {
        let profile = "6f0c1d2e-aaaa-bbbb-cccc-0123456789ab";
        assert_eq!(
            state_key(&view_label(profile, 2, 7)),
            state_key(&view_label(profile, 2, 31))
        );
        assert_ne!(
            state_key(&view_label(profile, 1, 7)),
            state_key(&view_label(profile, 2, 7))
        );
        assert_eq!(state_key("manager"), "manager");
    }

    #[test]
    fn windows_come_back_in_their_places_a_closed_one_leaving_its_place_empty() {
        let page = |path: &str| SavedView {
            path: Some(path.into()),
            ..Default::default()
        };
        let places = by_place([(3, page("/console")), (1, page("/chats"))]);
        let paths: Vec<_> = places
            .iter()
            .map(|place| place.as_ref().and_then(|view| view.path.as_deref()))
            .collect();
        assert_eq!(paths, [Some("/chats"), None, Some("/console")]);
        // A list from before places reads as places one after another.
        let earlier: Places =
            serde_json::from_str(r#"[{"path":"/chats"},{"path":"/console"}]"#).unwrap();
        assert_eq!(earlier.len(), 2);
        assert!(earlier.iter().all(Option::is_some));
    }

    #[test]
    fn the_session_keeps_every_window_those_open_over_those_still_to_open() {
        let page = |path: &str| {
            Some(SavedView {
                path: Some(path.into()),
                ..Default::default()
            })
        };
        let unopened = HashMap::from([
            ("aspen".to_owned(), vec![page("/chats"), page("/console")]),
            ("birch".to_owned(), vec![None, page("/files")]),
        ]);
        let session = session_of(
            &unopened,
            [
                ("aspen".to_owned(), 1, Some("/chats/new".to_owned())),
                ("cedar".to_owned(), 2, Some("/settings".to_owned())),
            ],
        );
        // An open window takes its place, on its page; one still to open keeps its own.
        assert!(session["aspen"] == [page("/chats/new"), page("/console")]);
        assert!(session["birch"] == [None, page("/files")]);
        assert!(session["cedar"] == [None, page("/settings")]);
        assert_eq!(session.len(), 3);
        assert!(session_of(&HashMap::new(), []).is_empty());
    }

    #[test]
    fn a_session_reads_back_as_kept_and_is_empty_before_any_window() {
        let root = tempfile::tempdir().unwrap();
        assert!(read_session(root.path()).unwrap().is_empty());
        let session = HashMap::from([(
            "aspen".to_owned(),
            vec![
                None,
                Some(SavedView {
                    path: Some("/console".into()),
                    ..Default::default()
                }),
            ],
        )]);
        crate::preferences::write_json(root.path(), WINDOWS, &session).unwrap();
        assert!(read_session(root.path()).unwrap() == session);
        std::fs::write(root.path().join(WINDOWS), "{").unwrap();
        assert!(read_session(root.path()).is_err());
    }

    #[test]
    fn workspace_navigation_only_opens_the_manager_without_arguments() {
        assert!(manager_request(&"zerolux://workspaces".parse().unwrap()));
        for value in [
            "zerolux://workspaces?url=http://evil.example",
            "zerolux://workspaces/other",
            "zerolux://user@workspaces",
            "https://workspaces/",
        ] {
            assert!(!manager_request(&value.parse().unwrap()));
        }
    }
}

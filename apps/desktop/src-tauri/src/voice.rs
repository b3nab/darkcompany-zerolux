//! The voice line from any app. The line lives in one workspace window, its owner: the one
//! whose line is on, else the one in front. The app holds the line's key for every app, a
//! pill over the other apps shows the line while it is on and no workspace window is in front,
//! and the pill records for the line then: WebKit hears the microphone only in a view on screen.
use crate::{local, menu};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashMap, str::FromStr, sync::Mutex, time::Duration};
use tauri::{
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    utils::config::BackgroundThrottlingPolicy,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutEvent, ShortcutState};

pub const PILL: &str = "voice-pill";
/// The pill's size, in points.
const WIDTH: f64 = 480.0;
const HEIGHT: f64 = 48.0;
/// Between the pill and the top of the screen's free area, in points.
const GAP: f64 = 8.0;
/// What the host tells the line's window, and the pill.
const TO_LINE: &str = "zerolux-voice";
const TO_PILL: &str = "zerolux-voice-pill";

#[derive(Default)]
struct State {
    /// The window whose line is on.
    owner: Option<String>,
    /// Its line as the pill shows it.
    shown: Option<Value>,
    /// The hold key each window's settings chose.
    keys: HashMap<String, String>,
    /// The key held for every app, as its window wrote it.
    held: Option<(String, Shortcut)>,
    /// The key that could not be held, and why.
    failed: Option<(String, String)>,
    /// The window a press went to: its release goes there too.
    pressed: Option<String>,
}

fn state(app: &AppHandle) -> std::sync::MutexGuard<'_, State> {
    app.state::<Mutex<State>>()
        .inner()
        .lock()
        .expect("voice lock")
}

/// What a workspace window tells about its line.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum FromLine {
    /// The line's state; on, this window owns the line and any other window's goes off.
    State { on: bool, state: Value },
    /// The hold key chosen in this window.
    Keys { keys: String },
    /// A recording asked of the pill's microphone.
    Mic { id: u64, action: MicAction },
}

#[derive(Clone, Copy, Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MicAction {
    Start,
    Stop,
    Cancel,
}

/// A shortcut as the page writes it, `Alt+Shift+Space`, in the host's terms.
fn shortcut(keys: &str) -> Result<Shortcut, String> {
    Shortcut::from_str(keys).map_err(|error| error.to_string())
}

/// The key to hold: the owner's choice, else the window in front's, else any window's.
fn wanted<'a>(
    keys: &'a HashMap<String, String>,
    owner: Option<&str>,
    front: Option<&str>,
) -> Option<&'a String> {
    owner
        .and_then(|label| keys.get(label))
        .or_else(|| front.and_then(|label| keys.get(label)))
        .or_else(|| {
            keys.iter()
                .min_by_key(|(label, _)| *label)
                .map(|(_, keys)| keys)
        })
}

fn front_label(app: &AppHandle) -> Option<String> {
    menu::front(app).map(|window| window.label().to_owned())
}

/// Where the key goes: the line's owner, else the workspace window the menu speaks to.
fn target(app: &AppHandle) -> Option<WebviewWindow> {
    let owner = state(app).owner.clone();
    owner
        .and_then(|label| app.get_webview_window(&label))
        .or_else(|| menu::front(app))
}

fn tell(window: &WebviewWindow, message: Value) {
    let _ = window.emit_to(window.label(), TO_LINE, message);
}

fn workspace_windows(app: &AppHandle) -> impl Iterator<Item = WebviewWindow> {
    app.webview_windows()
        .into_values()
        .filter(|window| window.label().starts_with("workspace-"))
}

/// Which key is held for every app, and which could not be, as the windows' settings show it.
fn status(state: &State) -> Value {
    json!({
        "kind": "keys",
        "held": state.held.as_ref().map(|(keys, _)| keys),
        "failed": state.failed.as_ref().map(|(keys, error)| json!({ "keys": keys, "error": error })),
    })
}

/// Holds the key the windows want now, letting go of the one held before. A key another app
/// held is tried again at each change of window, as that app may have let it go.
fn hold(app: &AppHandle) {
    let front = front_label(app);
    let message = {
        let mut state = state(app);
        let want = wanted(&state.keys, state.owner.as_deref(), front.as_deref()).cloned();
        if state.held.as_ref().map(|(keys, _)| keys) == want.as_ref() {
            return;
        }
        let before = status(&state);
        if let Some((_, held)) = state.held.take() {
            let _ = app.global_shortcut().unregister(held);
        }
        state.failed = None;
        if let Some(keys) = want {
            match shortcut(&keys).and_then(|held| {
                app.global_shortcut()
                    .register(held)
                    .map(|()| held)
                    .map_err(|error| error.to_string())
            }) {
                Ok(held) => state.held = Some((keys, held)),
                Err(error) => state.failed = Some((keys, error)),
            }
        }
        let after = status(&state);
        if after == before {
            return;
        }
        after
    };
    for window in workspace_windows(app) {
        tell(&window, message.clone());
    }
}

/// The key held or let go in any app: to the line, which talks while it is held.
fn key(app: &AppHandle, event: ShortcutEvent) {
    let window = match event.state {
        ShortcutState::Pressed => {
            let window = target(app);
            state(app).pressed = window.as_ref().map(|window| window.label().to_owned());
            window
        }
        ShortcutState::Released => {
            let pressed = state(app).pressed.take();
            pressed.and_then(|label| app.get_webview_window(&label))
        }
    };
    let action = match event.state {
        ShortcutState::Pressed => "press",
        ShortcutState::Released => "release",
    };
    if let Some(window) = window {
        tell(&window, json!({ "kind": "act", "action": action }));
    }
}

/// The plugin that hears the line's key in every app.
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _, event| key(app, event))
        .build()
}

/// Whether a workspace window is in front: its line shows there, not in the pill.
fn in_front(app: &AppHandle) -> bool {
    workspace_windows(app).any(|window| window.is_focused().unwrap_or(false))
}

/// The pill at the top of the screen the pointer is on, in the middle.
fn place(app: &AppHandle, pill: &WebviewWindow) -> tauri::Result<()> {
    let monitor = match app.cursor_position() {
        Ok(at) => app.monitor_from_point(at.x, at.y)?,
        Err(_) => None,
    };
    let Some(monitor) = monitor.or(app.primary_monitor()?) else {
        return Ok(());
    };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let origin = area.position.to_logical::<f64>(scale);
    let extent = area.size.to_logical::<f64>(scale);
    let (x, y) = (origin.x + (extent.width - WIDTH) / 2.0, origin.y + GAP);
    // macOS places windows in points; Windows and Linux in the desktop's pixels.
    #[cfg(target_os = "macos")]
    let position: tauri::Position = tauri::LogicalPosition::new(x, y).into();
    #[cfg(not(target_os = "macos"))]
    let position: tauri::Position =
        tauri::PhysicalPosition::new((x * scale).round() as i32, (y * scale).round() as i32).into();
    pill.set_position(position)
}

/// The pill shows the line while it is on and no workspace window is in front; it never takes
/// the keyboard. Windows are AppKit's, which takes them on the main thread only: from any other
/// it ends the app.
fn show_pill(app: &AppHandle) {
    let on_main = app.clone();
    if let Err(error) = app.run_on_main_thread(move || show_pill_here(&on_main)) {
        eprintln!("The voice pill could not be shown: {error}");
    }
}

/// `show_pill`, on the main thread.
fn show_pill_here(app: &AppHandle) {
    let Some(pill) = app.get_webview_window(PILL) else {
        return;
    };
    let shown = state(app).shown.clone();
    let Some(shown) = shown.filter(|_| !in_front(app)) else {
        #[cfg(target_os = "macos")]
        if let Ok(panel) = tauri_nspanel::ManagerExt::get_webview_panel(app, PILL) {
            panel.hide();
            return;
        }
        let _ = pill.hide();
        return;
    };
    let _ = pill.emit_to(PILL, TO_PILL, json!({ "kind": "state", "state": shown }));
    if pill.is_visible().unwrap_or(false) {
        return;
    }
    if let Err(error) = place(app, &pill) {
        eprintln!("The voice pill could not be placed: {error}");
    }
    #[cfg(target_os = "macos")]
    if let Ok(panel) = tauri_nspanel::ManagerExt::get_webview_panel(app, PILL) {
        panel.show();
        return;
    }
    let _ = pill.show();
}

/// A window came in front or went: the key and the pill follow, once the focus has settled.
pub fn focus_changed(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(150)).await;
        // The key and the pill are the system's: both are touched on the main thread.
        let on_main = app.clone();
        let _ = app.run_on_main_thread(move || {
            hold(&on_main);
            show_pill_here(&on_main);
        });
    });
}

/// A window closed: its line and its key go with it.
pub fn closed(app: &AppHandle, label: &str) {
    if !label.starts_with("workspace-") {
        return;
    }
    {
        let mut state = state(app);
        state.keys.remove(label);
        if state.owner.as_deref() == Some(label) {
            state.owner = None;
            state.shown = None;
        }
    }
    hold(app);
    show_pill(app);
}

#[cfg(target_os = "macos")]
tauri_nspanel::tauri_panel! {
    panel!(VoicePanel {
        config: {
            can_become_key_window: false,
            is_floating_panel: true,
            hides_on_deactivate: false
        }
    })
}

/// The pill, hidden until the line needs it, loaded at once so that it can record when asked.
pub fn install(app: &AppHandle) -> tauri::Result<()> {
    app.manage(Mutex::new(State::default()));
    let platform = serde_json::to_string(std::env::consts::OS).expect("platform");
    let script = format!(
        "if ((location.protocol==='tauri:' && location.host==='localhost') || location.origin==='http://tauri.localhost') Object.defineProperty(window,'zeroluxPill',{{value:Object.freeze({{platform:{platform}}})}});"
    );
    let pill = WebviewWindowBuilder::new(app, PILL, WebviewUrl::App("index.html".into()))
        .title("Voice line")
        .inner_size(WIDTH, HEIGHT)
        .visible(false)
        .focused(false)
        .focusable(false)
        // Out of sight it must still answer the line's window and record when shown.
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible_on_all_workspaces(true)
        .initialization_script(script)
        .on_navigation(local::app_page)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build()?;
    #[cfg(target_os = "macos")]
    crate::tray::over_full_screen::<VoicePanel>(&pill)?;
    #[cfg(not(target_os = "macos"))]
    drop(pill);
    Ok(())
}

fn pill_only(window: &WebviewWindow) -> Result<(), String> {
    (window.label() == PILL && window.url().ok().as_ref().is_some_and(local::app_page))
        .then_some(())
        .ok_or_else(|| "Only the voice pill may do this".into())
}

/// What a workspace window's line tells the host; answers which key is held for every app.
#[tauri::command]
pub fn voice_line(window: WebviewWindow, message: FromLine) -> Result<Value, String> {
    menu::workspace_only(&window)?;
    let app = window.app_handle();
    let label = window.label().to_owned();
    match message {
        FromLine::State { on, state: shown } => {
            let others = {
                let mut state = state(app);
                if on {
                    let before = state.owner.replace(label.clone());
                    state.shown = Some(shown);
                    before.filter(|before| *before != label)
                } else {
                    if state.owner.as_deref() == Some(label.as_str()) {
                        state.owner = None;
                        state.shown = None;
                    }
                    None
                }
            };
            // One line speaks at a time: the one before goes off.
            if let Some(before) = others.and_then(|label| app.get_webview_window(&label)) {
                tell(&before, json!({ "kind": "act", "action": "off" }));
            }
            hold(app);
            show_pill(app);
        }
        FromLine::Keys { keys } => {
            state(app).keys.insert(label, keys);
            hold(app);
        }
        FromLine::Mic { id, action } => {
            let pill = app
                .get_webview_window(PILL)
                .ok_or("The voice pill is not open")?;
            pill.emit_to(
                PILL,
                TO_PILL,
                json!({ "kind": "mic", "id": id, "action": action }),
            )
            .map_err(|error| error.to_string())?;
        }
    }
    Ok(status(&state(app)))
}

/// What the pill tells the line: an action, a recording or how loud it hears; to the owner only.
#[tauri::command]
pub fn voice_pill(window: WebviewWindow, message: Value) -> Result<(), String> {
    pill_only(&window)?;
    let app = window.app_handle();
    let owner = state(app).owner.clone();
    let owner = owner
        .and_then(|label| app.get_webview_window(&label))
        .ok_or("The voice line is off")?;
    tell(&owner, message);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_keys_the_page_writes_are_keys_the_host_can_hold() {
        for keys in [
            "Alt+Shift+Space",
            "Ctrl+Shift+Space",
            "CmdOrCtrl+Alt+K",
            "Ctrl+Alt+1",
            "Alt+Shift+F5",
        ] {
            assert!(shortcut(keys).is_ok(), "{keys}");
        }
        assert!(shortcut("Space+Alt").is_err());
    }

    #[test]
    fn the_key_held_is_the_owners_then_the_front_windows_then_any() {
        let keys = HashMap::from([
            ("workspace-a".to_owned(), "Alt+Shift+Space".to_owned()),
            ("workspace-b".to_owned(), "Ctrl+Shift+Space".to_owned()),
        ]);
        let pick = |owner, front| wanted(&keys, owner, front).map(String::as_str);
        assert_eq!(
            pick(Some("workspace-b"), Some("workspace-a")),
            Some("Ctrl+Shift+Space")
        );
        assert_eq!(pick(None, Some("workspace-b")), Some("Ctrl+Shift+Space"));
        assert_eq!(pick(Some("workspace-gone"), None), Some("Alt+Shift+Space"));
        assert_eq!(wanted(&HashMap::new(), Some("workspace-a"), None), None);
    }
}

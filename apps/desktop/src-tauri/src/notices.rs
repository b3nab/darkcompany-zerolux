mod rooms;
pub use rooms::Rooms;
use rooms::{Scope, Sink};
use tauri::{Manager, WebviewWindow};

// As for the extension UI, the host knows which kernels this packaged page may reach.
// Only the fixed ticket route may receive its bearer, with no redirects.
fn endpoint(kernel: &tauri::Url, bases: impl Iterator<Item = tauri::Url>) -> Option<tauri::Url> {
    if !bases
        .map(|base| base.origin())
        .any(|origin| origin == kernel.origin())
        || !kernel.username().is_empty()
        || kernel.password().is_some()
        || kernel.query().is_some()
        || kernel.fragment().is_some()
    {
        return None;
    }
    let prefix = kernel.path().trim_end_matches('/');
    if !prefix.is_empty()
        && !prefix
            .strip_prefix("/w/")
            .is_some_and(|id| !id.is_empty() && !id.contains('/'))
    {
        return None;
    }
    let mut url = kernel.clone();
    url.set_path(&format!("{prefix}/api/livekit/token"));
    Some(url)
}

#[tauri::command]
pub fn notice_subscribe(
    window: WebviewWindow,
    kernel: tauri::Url,
    credential: Option<String>,
    id: uuid::Uuid,
    sink: Sink,
    rooms: tauri::State<'_, Rooms>,
) -> Result<(), String> {
    let page = window.url().map_err(|e| e.to_string())?;
    let kernels = window.state::<crate::extension_ui::Kernels>();
    let url = if window.label() == crate::tray::PANEL && crate::local::app_page(&page) {
        endpoint(&kernel, kernels.all().into_values())
    } else {
        let base =
            crate::chrome::workspace_profile(window.label(), &page).and_then(|p| kernels.get(p));
        endpoint(&kernel, base.into_iter())
    }
    .ok_or_else(|| "This workspace is not open in this view".to_owned())?;
    rooms.attach(
        Scope {
            endpoint: url,
            credential,
        },
        (window.label().to_owned(), id),
        sink,
    );
    Ok(())
}
#[tauri::command]
pub fn notice_unsubscribe(window: WebviewWindow, id: uuid::Uuid, rooms: tauri::State<'_, Rooms>) {
    rooms.detach(window.label(), Some(id));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ticket_routes_stay_on_the_registered_kernel() {
        let base = tauri::Url::parse("http://127.0.0.1:4310").unwrap();
        let route = |url: &str| endpoint(&url.parse().unwrap(), std::iter::once(base.clone()));
        assert_eq!(
            route("http://127.0.0.1:4310/w/a").unwrap().path(),
            "/w/a/api/livekit/token"
        );
        for url in [
            "http://elsewhere.invalid/w/a",
            "http://127.0.0.1:4311/w/a",
            "http://127.0.0.1:4310/api/other",
            "http://127.0.0.1:4310/w/a?other=1",
        ] {
            assert!(route(url).is_none());
        }
    }
}

//! Real `livekit-server`, no model. Skipped when the binary is not installed.
use std::{sync::Arc, time::Duration};

use tokio::sync::{mpsc, watch};
use zerolux::livekit::{LiveKit, LiveKitConfig};

use crate::livekit_support as support;
use support::{installed, subscriber};

async fn quiet(invalidations: &mut mpsc::Receiver<()>) -> bool {
    tokio::time::timeout(Duration::from_secs(2), invalidations.recv())
        .await
        .is_err()
}

#[tokio::test(flavor = "multi_thread")]
async fn managed_server_delivers_only_to_the_addressed_actor() {
    if !installed() {
        eprintln!("livekit-server not installed: skipped");
        return;
    }
    let dir = std::env::temp_dir().join(format!("zerolux-livekit-{}", std::process::id()));
    let livekit = Arc::new(
        LiveKit::start(LiveKitConfig {
            url: None,
            api_key: None,
            api_secret: None,
            data_dir: dir.clone(),
        })
        .await
        .unwrap(),
    );
    let event = serde_json::json!({"event_id": "e1", "type": "message.created"});

    // Nobody connected yet: the room does not exist, and that is not a failure.
    livekit.notify(&event, &["aspen".into()]).await.unwrap();

    let (mut aspen, stop_aspen, aspen_link) = subscriber(&livekit, "aspen").await;
    let (mut aspen_second, stop_second, second_link) = subscriber(&livekit, "aspen").await;
    let (mut birch, stop_birch, birch_link) = subscriber(&livekit, "birch").await;

    livekit.notify(&event, &["aspen".into()]).await.unwrap();
    tokio::time::timeout(Duration::from_secs(60), aspen.recv())
        .await
        .expect("aspen notified")
        .unwrap();
    tokio::time::timeout(Duration::from_secs(60), aspen_second.recv())
        .await
        .expect("second connection notified")
        .unwrap();
    assert!(
        quiet(&mut birch).await,
        "birch shares the harness but was not addressed"
    );

    // An actor that is not connected must not turn into a broadcast.
    livekit.notify(&event, &["codex".into()]).await.unwrap();
    assert!(quiet(&mut aspen).await && quiet(&mut birch).await);

    // Stop returns only after the room was closed explicitly, even while idle in the room.
    for (stopper, link) in [
        (stop_aspen, aspen_link),
        (stop_second, second_link),
        (stop_birch, birch_link),
    ] {
        stopper.send(true).unwrap();
        tokio::time::timeout(Duration::from_secs(60), link)
            .await
            .expect("link stops")
            .unwrap()
            .unwrap();
    }
    livekit.shutdown().await.unwrap();
    let log = std::fs::read_to_string(dir.join("livekit.log")).unwrap();
    assert!(!log.is_empty());
    let _ = std::fs::remove_dir_all(dir);
}

/// What the managed server writes is of this run of the kernel, with the run before kept
/// beside it; and the notices the kernel sends, however many, are not what fills it.
#[tokio::test(flavor = "multi_thread")]
async fn the_managed_servers_log_is_of_this_run_and_notices_do_not_fill_it() {
    if !installed() {
        eprintln!("livekit-server not installed: skipped");
        return;
    }
    let dir = std::env::temp_dir().join(format!("zerolux-livekit-log-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let before = "what the run before wrote\n";
    std::fs::write(dir.join("livekit.log"), before).unwrap();
    let livekit = Arc::new(
        LiveKit::start(LiveKitConfig {
            url: None,
            api_key: None,
            api_secret: None,
            data_dir: dir.clone(),
        })
        .await
        .unwrap(),
    );
    assert_eq!(
        std::fs::read_to_string(dir.join("livekit.previous.log")).unwrap(),
        before
    );
    let lines = || {
        std::fs::read_to_string(dir.join("livekit.log"))
            .unwrap()
            .lines()
            .count()
    };
    let (mut aspen, stop, link) = subscriber(&livekit, "aspen").await;
    let event = serde_json::json!({"event_id": "e1", "type": "message.created"});
    let notified = async |aspen: &mut mpsc::Receiver<()>| {
        livekit.notify(&event, &["aspen".into()]).await.unwrap();
        tokio::time::timeout(Duration::from_secs(60), aspen.recv())
            .await
            .expect("aspen notified")
            .unwrap();
    };
    notified(&mut aspen).await;
    let joined = lines();
    assert!(joined > 0, "this run wrote nothing");
    const NOTICES: usize = 30;
    for _ in 0..NOTICES {
        notified(&mut aspen).await;
    }
    // A line for each request of the API would be two for every notice.
    assert!(
        lines() - joined < NOTICES,
        "the log grew by {} lines over {NOTICES} notices",
        lines() - joined
    );
    stop.send(true).unwrap();
    tokio::time::timeout(Duration::from_secs(60), link)
        .await
        .expect("link stops")
        .unwrap()
        .unwrap();
    livekit.shutdown().await.unwrap();
    let _ = std::fs::remove_dir_all(dir);
}

/// A person who signs out is disconnected at once: the device then asks the kernel for a
/// new token, which only a live sign-in gets. Signed in, the connection stays.
#[tokio::test(flavor = "multi_thread")]
async fn a_person_signed_out_is_disconnected_and_asks_for_a_new_token() {
    if !installed() {
        eprintln!("livekit-server not installed: skipped");
        return;
    }
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    let dir = std::env::temp_dir().join(format!("zerolux-livekit-human-{}", std::process::id()));
    let livekit = Arc::new(
        LiveKit::start(LiveKitConfig {
            url: None,
            api_key: None,
            api_secret: None,
            data_dir: dir.clone(),
        })
        .await
        .unwrap(),
    );
    let event = serde_json::json!({"event_id": "e1", "type": "message.created"});
    let signed_in = Arc::new(AtomicBool::new(true));
    let requests = Arc::new(AtomicUsize::new(0));
    let (invalidate, mut heard) = mpsc::channel(1);
    let (stopper, stop) = watch::channel(false);
    let link = {
        let (livekit, signed_in, requests) = (livekit.clone(), signed_in.clone(), requests.clone());
        tokio::spawn(zerolux::agent_link::run(
            move || {
                requests.fetch_add(1, Ordering::SeqCst);
                let ticket = if signed_in.load(Ordering::SeqCst) {
                    livekit.client_token("owner").map(|t| (t.url, t.token))
                } else {
                    Err(anyhow::anyhow!("not signed in"))
                };
                async move { ticket }
            },
            invalidate,
            stop,
        ))
    };
    tokio::time::timeout(Duration::from_secs(15), heard.recv())
        .await
        .expect("joined")
        .unwrap();
    // Signed in, nothing takes the connection away: it joined once and hears every notice.
    let joined = requests.load(Ordering::SeqCst);
    for _ in 0..2 {
        livekit.notify(&event, &["owner".into()]).await.unwrap();
        tokio::time::timeout(Duration::from_secs(60), heard.recv())
            .await
            .expect("notified while signed in")
            .unwrap();
    }
    assert_eq!(requests.load(Ordering::SeqCst), joined);
    // Signed out: disconnected at once; the device asks for a token and gets none.
    signed_in.store(false, Ordering::SeqCst);
    livekit.disconnect_clients("owner").await.unwrap();
    tokio::time::timeout(Duration::from_secs(15), async {
        while requests.load(Ordering::SeqCst) == joined {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    })
    .await
    .expect("the device was disconnected and asked for a new token");
    livekit.notify(&event, &["owner".into()]).await.unwrap();
    assert!(quiet(&mut heard).await, "a signed-out device hears nothing");
    stopper.send(true).unwrap();
    tokio::time::timeout(Duration::from_secs(10), link)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    livekit.shutdown().await.unwrap();
    let _ = std::fs::remove_dir_all(dir);
}

/// Whether something accepts connections at `ip`, at the port of the server's own address.
fn listens(url: &str, ip: std::net::IpAddr) -> bool {
    let port = reqwest::Url::parse(url).unwrap().port().unwrap();
    std::net::TcpStream::connect_timeout(&(ip, port).into(), Duration::from_secs(2)).is_ok()
}

#[tokio::test(flavor = "multi_thread")]
async fn managed_server_follows_the_addresses_it_is_given_and_its_clients_come_back() {
    if !installed() {
        eprintln!("livekit-server not installed: skipped");
        return;
    }
    // Listening on a network makes a person's system ask them about a program it does not
    // know: only where nobody is asked.
    if std::env::var_os("CI").is_none() {
        eprintln!("on a computer of someone's: skipped outside CI");
        return;
    }
    let interfaces = zerolux::network::list().unwrap();
    let Some(address) = zerolux::network::addresses(&interfaces)
        .into_iter()
        .find(|ip| ip.is_ipv4())
    else {
        eprintln!("this computer is on no network: skipped");
        return;
    };
    let dir = std::env::temp_dir().join(format!("zerolux-livekit-serve-{}", std::process::id()));
    let livekit = Arc::new(
        LiveKit::start(LiveKitConfig {
            url: None,
            api_key: None,
            api_secret: None,
            data_dir: dir.clone(),
        })
        .await
        .unwrap(),
    );
    let url = livekit.client_token("aspen").unwrap().url;
    assert!(!listens(&url, address), "started for this computer alone");
    let (mut aspen, stop, link) = subscriber(&livekit, "aspen").await;

    // Served on the network: the same address and key, and whoever was connected comes back.
    livekit.serve(&[address]).await.unwrap();
    assert_eq!(livekit.client_token("aspen").unwrap().url, url);
    assert!(listens(&url, address));
    let event = serde_json::json!({"event_id": "e1", "type": "message.created"});
    let mut heard = false;
    for _ in 0..60 {
        livekit.notify(&event, &["aspen".into()]).await.ok();
        if tokio::time::timeout(Duration::from_secs(1), aspen.recv())
            .await
            .is_ok_and(|notice| notice.is_some())
        {
            heard = true;
            break;
        }
    }
    assert!(
        heard,
        "the client did not come back after the server started again"
    );

    // And for this computer alone again.
    livekit.serve(&[]).await.unwrap();
    assert!(!listens(&url, address));
    assert!(listens(&url, [127, 0, 0, 1].into()));

    stop.send_replace(true);
    link.await.unwrap().unwrap();
    livekit.shutdown().await.unwrap();
    let _ = std::fs::remove_dir_all(dir);
}

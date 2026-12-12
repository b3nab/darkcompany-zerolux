#[path = "../src/notices/rooms.rs"]
mod rooms;
use rooms::{Rooms, Scope, Sink};
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use tauri::ipc::Channel;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::mpsc,
    time::timeout,
};
use zerolux::livekit::{LiveKit, LiveKitConfig};

// This integration test owns its process. Count only UDP descriptors, never file paths.
#[cfg(unix)]
fn udp() -> usize {
    let list = zerolux::platform::std_command("lsof")
        .args(["-nP", "-p", &std::process::id().to_string(), "-FP"])
        .output()
        .unwrap();
    assert!(list.status.success());
    list.stdout
        .split(|b| *b == b'\n')
        .filter(|field| *field == b"PUDP")
        .count()
}

fn sink() -> (Sink, mpsc::UnboundedReceiver<Value>) {
    let (tx, rx) = mpsc::unbounded_channel();
    (
        Channel::new(move |body| {
            let _ = tx.send(body.deserialize().unwrap());
            Ok(())
        }),
        rx,
    )
}

#[tokio::test(flavor = "multi_thread")]
async fn windows_and_tray_share_the_real_room_but_not_another_accounts_notices() {
    if zerolux::platform::std_command("livekit-server")
        .arg("--version")
        .output()
        .is_err()
    {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let lk = Arc::new(
        LiveKit::start(LiveKitConfig {
            api_key: None,
            api_secret: None,
            url: None,
            data_dir: dir.path().into(),
        })
        .await
        .unwrap(),
    );
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let scope = |actor: &str| Scope {
        endpoint: format!(
            "http://{}/api/livekit/token",
            listener.local_addr().unwrap()
        )
        .parse()
        .unwrap(),
        credential: Some(actor.into()),
    };
    let (alice, bob) = (scope("alice"), scope("bob"));
    let count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let (server, n) = (lk.clone(), count.clone());
    let tickets = tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let mut buf = Vec::new();
            while !buf.windows(4).any(|end| end == b"\r\n\r\n") {
                if socket.read_buf(&mut buf).await.unwrap() == 0 {
                    break;
                }
            }
            let h = String::from_utf8_lossy(&buf).to_lowercase();
            let actor = if h.contains("authorization: bearer alice\r\n") {
                "alice"
            } else {
                assert!(h.contains("authorization: bearer bob\r\n"));
                "bob"
            };
            n.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let body = serde_json::to_string(&server.client_token(actor).unwrap()).unwrap();
            socket
                .write_all(
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    )
                    .as_bytes(),
                )
                .await
                .unwrap();
        }
    });
    #[cfg(unix)]
    let baseline = udp();
    let rooms = Rooms::new(env!("CARGO_BIN_EXE_zerolux-desktop").into());
    let (a, mut av) = sink();
    let (b, mut bv) = sink();
    let (t, mut tv) = sink();
    for (scope, view, sink) in [
        (alice.clone(), "window", a),
        (alice.clone(), "tray", t),
        (bob, "other", b),
    ] {
        rooms.attach(scope, (view.into(), uuid::Uuid::new_v4()), sink);
    }
    timeout(Duration::from_secs(45), async {
        for rx in [&mut av, &mut bv, &mut tv] {
            assert_eq!(rx.recv().await.unwrap()["type"], "live");
        }
        assert_eq!(count.load(std::sync::atomic::Ordering::Relaxed), 2);
        #[cfg(unix)]
        assert_eq!(udp(), baseline);
        // The atomic file replacement used by preferences must still have a descriptor
        // while all views are live. This fixture also runs under a constrained FD limit.
        tempfile::NamedTempFile::new_in(dir.path())
            .unwrap()
            .persist(dir.path().join("preference.json"))
            .unwrap();
        let event = json!({"type":"session.changed","event_id":"fixture"});
        lk.notify(&event, &["alice".into()]).await.unwrap();
        for rx in [&mut av, &mut tv] {
            let message = rx.recv().await.unwrap();
            assert_eq!(
                serde_json::from_str::<Value>(message["data"].as_str().unwrap()).unwrap(),
                event
            );
        }
        // Drop the actual participant, not a JS mock: both views rejoin together,
        // with one fresh ticket, without duplicating the other workspace's reads.
        lk.disconnect_clients("alice").await.unwrap();
        for rx in [&mut av, &mut tv] {
            let mut down = false;
            loop {
                let msg = rx.recv().await.unwrap();
                if msg["type"] == "live" {
                    assert!(down);
                    break;
                }
                down |= msg["type"] == "offline" || msg["type"] == "reconnecting";
            }
        }
        assert_eq!(count.load(std::sync::atomic::Ordering::Relaxed), 3);
        #[cfg(unix)]
        assert_eq!(udp(), baseline);
        rooms.detach("window", None);
        lk.notify(&event, &["alice".into()]).await.unwrap();
        assert_eq!(tv.recv().await.unwrap()["type"], "packet");
        assert!(bv.try_recv().is_err());
        assert!(av.recv().await.is_none());
        rooms.detach("other", None);
        rooms.detach("tray", None);
        while !rooms.is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    tickets.abort();
    lk.shutdown().await.unwrap();
}

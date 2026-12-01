//! A desktop notice peer owns its ICE sockets in a disposable process, never in the
//! process that hosts all the kernels, their sessions, preferences and the updater.
use super::{Notice, Ticket};
use std::{
    io::{BufRead, Write},
    path::Path,
    process::Stdio,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    sync::watch,
};

/// One joined room, or one failed join. The caller waits for this process to exit before
/// requesting the next ticket. Neither a workspace credential nor a ticket travels in argv.
pub async fn receive(
    program: &Path,
    url: String,
    token: String,
    notify: impl Fn(Notice),
    mut stop: watch::Receiver<bool>,
) -> anyhow::Result<()> {
    if *stop.borrow() {
        return Ok(());
    }
    let mut child = crate::platform::command(program)
        .args(["agent-link", "--notice-peer"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()?;
    let mut input = child.stdin.take().expect("piped stdin");
    let mut lines = BufReader::new(child.stdout.take().expect("piped stdout")).lines();
    let pipe = async {
        let mut init = serde_json::to_vec(&Ticket { url, token })?;
        init.push(b'\n');
        input.write_all(&init).await?;
        while let Some(line) = lines.next_line().await? {
            match serde_json::from_str::<Notice>(&line)? {
                Notice::Offline => break,
                notice => notify(notice),
            }
        }
        anyhow::Ok(())
    };
    let result = tokio::select! { result = pipe => result, _ = stop.wait_for(|s| *s) => Ok(()) };
    drop(input);
    drop(lines);
    // Give the peer time to leave its room. Even a wedged join cannot keep its ports or
    // delay the next connection indefinitely. No session or harness runs in this child.
    if tokio::time::timeout(std::time::Duration::from_secs(3), child.wait())
        .await
        .is_err()
    {
        let _ = child.start_kill();
        child.wait().await?;
    }
    result
}

/// The child end. EOF means the desktop quit, including a forced quit. A thread dedicated
/// to this pipe does not keep the async runtime waiting for stdin after a network failure.
pub async fn peer() -> anyhow::Result<()> {
    let mut stdin = std::io::BufReader::new(std::io::stdin());
    let mut line = String::new();
    stdin.read_line(&mut line)?;
    let ticket: Ticket = serde_json::from_str(&line)?;
    let (end, stopped) = watch::channel(false);
    let parent = end.clone();
    std::thread::spawn(move || {
        let _ = stdin.read_line(&mut String::new());
        parent.send_replace(true);
        // Also bounded when the parent died and is no longer there to reap us.
        std::thread::sleep(std::time::Duration::from_secs(3));
        std::process::exit(0);
    });
    super::listen(
        || async { Ok((ticket.url.clone(), ticket.token.clone())) },
        |notice| {
            let done = matches!(notice, Notice::Offline);
            let mut out = std::io::stdout().lock();
            if serde_json::to_writer(&mut out, &notice).is_err()
                || out.write_all(b"\n").is_err()
                || out.flush().is_err()
                || done
            {
                end.send_replace(true);
            }
        },
        stopped,
    )
    .await;
    Ok(())
}

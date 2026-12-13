//! The processes a test starts itself, each in a tree of its own as the kernel starts its
//! own (`zerolux::owned`). Dropped, its tree is asked to end, given a few seconds, then
//! forced. Should the test end before dropping it, killed or stopped at its timeout, the
//! tree's watcher ends it: nothing a test starts outlives the test.

use std::time::{Duration, Instant};

use nix::{
    sys::signal::{Signal, killpg},
    unistd::Pid,
};
use zerolux::owned::Owned;

pub struct Fixture(pub Owned);

impl Fixture {
    pub fn spawn(command: impl Into<tokio::process::Command>) -> Self {
        Self(Owned::spawn(command.into()).unwrap())
    }

    /// Its first process, which leads its tree.
    pub fn id(&self) -> u32 {
        self.0.id().unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = killpg(Pid::from_raw(self.id() as i32), Signal::SIGTERM);
        let until = Instant::now() + Duration::from_secs(8);
        while Instant::now() < until && matches!(self.0.try_wait(), Ok(None)) {
            std::thread::sleep(Duration::from_millis(25));
        }
        // What is left of the tree ends as `Owned` drops.
    }
}

/// Where `held` says which process its fixture is.
const HELD: &str = "ZEROLUX_TEST_FIXTURE_PID";

/// A test that starts a fixture, says which process it is, and waits to be killed.
#[tokio::test]
#[ignore = "started by a_fixture_ends_with_its_test_however_the_test_ends"]
async fn held() {
    let Some(file) = std::env::var_os(HELD) else {
        return;
    };
    let mut command = std::process::Command::new("sleep");
    command.arg("600");
    let fixture = Fixture::spawn(command);
    // Whole or not at all: a number read in part would be another process's.
    let written = std::path::Path::new(&file).with_extension("tmp");
    std::fs::write(&written, fixture.id().to_string()).unwrap();
    std::fs::rename(written, file).unwrap();
    tokio::time::sleep(Duration::from_secs(60)).await;
}

#[test]
fn a_fixture_ends_with_its_test_however_the_test_ends() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("pid");
    let mut test = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "fixture::held", "--ignored"])
        .env(HELD, &file)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .unwrap();
    let until = Instant::now() + Duration::from_secs(30);
    let pid = loop {
        if let Ok(pid) = std::fs::read_to_string(&file).unwrap_or_default().parse() {
            break Pid::from_raw(pid);
        }
        assert!(Instant::now() < until, "the test started no fixture");
        std::thread::sleep(Duration::from_millis(20));
    };
    // The test is killed: nothing of it runs any more, no drop, no cleanup.
    test.kill().unwrap();
    test.wait().unwrap();
    let until = Instant::now() + Duration::from_secs(10);
    let alive = || nix::sys::signal::kill(pid, None).is_ok();
    while alive() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(20));
    }
    let outlived = alive();
    if outlived {
        let _ = nix::sys::signal::kill(pid, Signal::SIGKILL);
    }
    assert!(!outlived, "the fixture outlived its test");
}

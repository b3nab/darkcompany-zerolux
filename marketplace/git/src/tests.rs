use super::*;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicU64, Ordering},
};
use zerolux_extension::Ran;

static NEXT: AtomicU64 = AtomicU64::new(0);

// Names git must take as they are written: a pattern's characters, a tab, a line's end.
// Windows allows no `*`, tab or line end in a name: there they keep what it does allow.
pub(super) const PATTERN_NAME: &str = if cfg!(windows) {
    "test[ab].md"
} else {
    "test*[ab].md"
};
pub(super) const LINED_NAME: &str = if cfg!(windows) {
    "new [a] file"
} else {
    "new [a]\nfile"
};
pub(super) const TABBED_NAME: &str = if cfg!(windows) {
    "a new name"
} else {
    "a\tnew name\n"
};

pub(super) struct Repo {
    pub(super) dir: PathBuf,
    temp: PathBuf,
}

impl Repo {
    pub(super) fn new() -> Self {
        let temp = std::env::temp_dir().join(format!(
            "zerolux-git-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let dir = temp.join("work");
        fs::create_dir_all(&dir).unwrap();
        let repo = Self { temp, dir };
        repo.git(&["init", "-q", "-b", "main"]);
        repo.git(&["config", "user.name", "Fixture"]);
        repo.git(&["config", "user.email", "fixture@example.test"]);
        repo
    }

    // In place of the kernel, which starts it through its `platform`.
    #[allow(clippy::disallowed_methods)]
    fn execute(&self, folder: &Path, program: Program<'_>) -> Result<Ran, String> {
        assert_eq!(program.program, "git");
        let mut child = Command::new(program.program)
            .args(program.args)
            .current_dir(folder)
            .env_clear()
            .env("PATH", std::env::var_os("PATH").unwrap())
            .env("HOME", &self.temp)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", self.temp.join("gitconfig"))
            .envs(program.env.iter().copied())
            .stdin(if program.input.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        let output = std::thread::scope(|scope| {
            if let Some((mut stdin, input)) = child.stdin.take().zip(program.input) {
                scope.spawn(move || {
                    let _ = stdin.write_all(input.as_bytes());
                });
            }
            child.wait_with_output()
        })
        .map_err(|e| e.to_string())?;
        Ok(Ran {
            code: output.status.code().map(i64::from),
            stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
        })
    }

    pub(super) fn try_git(&self, args: &[&str]) -> Result<String, String> {
        let ran = self.execute(
            &self.dir,
            Program {
                program: "git",
                args,
                ..Program::default()
            },
        )?;
        if ran.code == Some(0) {
            Ok(ran.stdout)
        } else {
            Err(ran.stderr)
        }
    }

    pub(super) fn git(&self, args: &[&str]) -> String {
        self.try_git(args).unwrap()
    }

    pub(super) fn action_at(
        &self,
        folder: &Path,
        name: &str,
        input: Value,
    ) -> Result<Value, String> {
        Git.run(
            &Beside::discover(&|program| self.execute(folder, program))?,
            name,
            &input,
        )
    }

    pub(super) fn action(&self, name: &str, input: Value) -> Result<Value, String> {
        self.action_at(&self.dir, name, input)
    }
}

impl Drop for Repo {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.temp).unwrap();
    }
}

#[test]
fn actions_use_the_session_repository_and_report_discovery_failures() {
    let repo = Repo::new();
    let subdir = repo.dir.join("sub");
    fs::create_dir(&subdir).unwrap();
    fs::write(repo.dir.join("outside sub"), b"new\n").unwrap();
    repo.action_at(&subdir, "stage", json!({"paths":["outside sub"]}))
        .unwrap();
    assert_eq!(repo.git(&["ls-files"]), "outside sub\n");
    assert_eq!(
        repo.action_at(&repo.temp, "status", json!({})).unwrap()["repo"],
        false
    );
    assert_eq!(
        repo.action_at(&repo.temp, "count", json!({})).unwrap()["count"],
        0
    );
    let broken = repo.temp.join("broken");
    fs::create_dir(&broken).unwrap();
    fs::write(broken.join(".git"), "gitdir: missing\n").unwrap();
    assert!(repo.action_at(&broken, "count", json!({})).is_err());
    fs::write(repo.dir.join(".git/index"), b"corrupt").unwrap();
    assert!(repo.action("count", json!({})).is_err());
}

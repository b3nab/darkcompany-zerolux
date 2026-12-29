//! What differs between Unix and Windows, in one place: the user's home, whether a process is
//! alive, starting one that outlives the kernel, private files and folders, programs on the
//! PATH and the local endpoints of the hosts that run sessions (Unix sockets, Windows named
//! pipes).

use std::{
    fs::{Metadata, OpenOptions},
    io,
    path::{Path, PathBuf},
    pin::Pin,
    task::{Context, Poll},
};

use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};

/// Every process ZeroLux starts is made here: it inherits none of the kernel's descriptors but
/// its own stdio and, on Windows, opens no console window. The desktop app has no console, so
/// Windows would give each console program it starts a window of its own, and closing that
/// window would end the program.
#[allow(clippy::disallowed_methods)]
pub fn std_command(program: impl AsRef<std::ffi::OsStr>) -> std::process::Command {
    let mut command = std::process::Command::new(program);
    isolate_descriptors(&mut command);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
    }
    command
}

pub fn command(program: impl AsRef<std::ffi::OsStr>) -> tokio::process::Command {
    std_command(program).into()
}

pub(crate) fn isolate_descriptors(command: &mut std::process::Command) {
    // What the kernel opens is not always closed on exec: macOS has no atomic
    // socket(SOCK_CLOEXEC), so another thread may spawn between socket() and
    // fcntl(FD_CLOEXEC), and Rust's posix_spawn omits CLOEXEC_DEFAULT; on every Unix a
    // library may open a pipe or a socket without the flag, and a child that keeps it open
    // keeps whoever waits for its end waiting. Mark the child's own descriptors after fork,
    // keeping stdio and Rust's exec-error pipe until exec.
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: close_fds uses async-signal-safe operations; nothing is allocated here.
        unsafe {
            command.pre_exec(|| {
                close_fds::set_fds_cloexec(3, &[]);
                Ok(())
            });
        }
    }
    #[cfg(not(unix))]
    let _ = command;
}

/// A path's real form, without links or `..`. On Windows it is the form people write
/// (`C:\work`), not the extended one (`\\?\C:\work`) that processes and people do not expect.
///
/// Paths that harnesses and people write are compared here: on Windows one folder is written
/// in any case, with either slash, and with or without the extended prefix.
pub trait Canonical {
    fn canonical(&self) -> io::Result<PathBuf>;
    /// Whether both name the same file or folder: as the file system resolves them when they
    /// are there, as written when they are gone.
    fn same_as(&self, other: impl AsRef<Path>) -> bool;
    /// Whether this is `folder` or inside it, told as `same_as` tells.
    fn within(&self, folder: impl AsRef<Path>) -> bool;
}

impl<P: AsRef<Path> + ?Sized> Canonical for P {
    fn canonical(&self) -> io::Result<PathBuf> {
        dunce::canonicalize(self)
    }

    fn same_as(&self, other: impl AsRef<Path>) -> bool {
        resolved(self.as_ref()) == resolved(other.as_ref())
    }

    fn within(&self, folder: impl AsRef<Path>) -> bool {
        resolved(self.as_ref()).starts_with(resolved(folder.as_ref()))
    }
}

/// Its real form when it is there; as written on a share (`\\server\share`,
/// `\\wsl.localhost\…`), where asking the file system can wait on the network, or start a
/// stopped WSL distribution.
fn resolved(path: &Path) -> PathBuf {
    let written = path_key(path);
    if cfg!(windows) && written.to_string_lossy().starts_with(r"\\") {
        return written;
    }
    path_key(&path.canonical().unwrap_or_else(|_| path.to_path_buf()))
}

/// How a path is told apart from others as written, without asking the file system: without
/// `.`, and on Windows without the extended prefix (`\\?\C:\`, `\\?\UNC\`), with `\` and in one
/// case, as Windows names one file or folder in any of them.
pub fn path_key(path: &Path) -> PathBuf {
    let path = if cfg!(windows) {
        let text = path.to_string_lossy().replace('/', r"\").to_lowercase();
        let text = match text.strip_prefix(r"\\?\") {
            Some(rest) if rest.starts_with(r"unc\") => format!(r"\\{}", &rest[4..]),
            Some(rest) if rest.as_bytes().get(1) == Some(&b':') => rest.to_owned(),
            _ => text.clone(),
        };
        PathBuf::from(text)
    } else {
        path.to_path_buf()
    };
    path.components()
        .filter(|part| !matches!(part, std::path::Component::CurDir))
        .collect()
}

/// The user's home folder as the harnesses find theirs: `HOME` on Unix and `USERPROFILE` on
/// Windows, as Node's `os.homedir()` reads them, else the system's own record of the user.
pub fn home() -> Option<PathBuf> {
    std::env::home_dir().filter(|home| home.is_absolute())
}

/// Whether a process with this ID exists. One that exists but cannot be asked about, such as
/// another user's, is alive: only its absence is evidence.
pub fn alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    #[cfg(unix)]
    {
        let Ok(pid) = i32::try_from(pid) else {
            return false;
        };
        nix::sys::signal::kill(nix::unistd::Pid::from_raw(pid), None)
            != Err(nix::errno::Errno::ESRCH)
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::{
            Foundation::{CloseHandle, ERROR_ACCESS_DENIED, GetLastError, STILL_ACTIVE},
            System::Threading::{
                GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
            },
        };
        // SAFETY: plain Win32 calls on a handle this function opens and closes.
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() {
                return GetLastError() == ERROR_ACCESS_DENIED;
            }
            let mut code = 0u32;
            let asked = GetExitCodeProcess(process, &mut code);
            CloseHandle(process);
            asked == 0 || code == STILL_ACTIVE as u32
        }
    }
}

/// What a program started with a cleared environment still needs from the kernel's: where
/// programs are and the user's folders, and on Windows what its system needs to start one,
/// open a socket and find temporary files.
pub fn essential_env() -> Vec<(&'static str, std::ffi::OsString)> {
    let names: &[&str] = if cfg!(windows) {
        &[
            "PATH",
            "PATHEXT",
            "SystemRoot",
            "SystemDrive",
            "windir",
            "ComSpec",
            "TEMP",
            "TMP",
            "USERPROFILE",
            "APPDATA",
            "LOCALAPPDATA",
            "HOMEDRIVE",
            "HOMEPATH",
        ]
    } else {
        &["PATH", "HOME", "TMPDIR", "LANG", "USER"]
    };
    names
        .iter()
        .filter_map(|name| std::env::var_os(name).map(|value| (*name, value)))
        .collect()
}

/// Starts `command` on its own: it outlives the kernel and has no terminal.
pub fn detach(command: &mut tokio::process::Command) {
    isolate_descriptors(command.as_std_mut());
    #[cfg(unix)]
    // SAFETY: setsid is async-signal-safe; nothing else runs between fork and exec.
    unsafe {
        command.pre_exec(|| nix::unistd::setsid().map(|_| ()).map_err(io::Error::from));
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Threading::{CREATE_NEW_PROCESS_GROUP, CREATE_NO_WINDOW};
        command.creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW);
    }
}

/// Opens files only for their owner, never through a link planted at the path.
pub fn private(options: &mut OpenOptions) -> &mut OpenOptions {
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600).custom_flags(nix::libc::O_NOFOLLOW);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_FLAG_OPEN_REPARSE_POINT: a link is opened itself, and then refused as not a
        // regular file. A user's profile is private to them by its permissions.
        options.custom_flags(0x0020_0000);
    }
    options
}

/// Whether a file or folder is its owner's alone. On Windows the user's profile, where the
/// kernel keeps its data, is private by its permissions.
pub fn is_private(metadata: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o077 == 0
    }
    #[cfg(windows)]
    {
        let _ = metadata;
        true
    }
}

/// Makes it private to its owner.
pub fn make_private(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = if std::fs::symlink_metadata(path)?.is_dir() {
            0o700
        } else {
            0o600
        };
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
    }
    #[cfg(windows)]
    {
        let _ = path;
        Ok(())
    }
}

/// Creates a private folder, with its parents, and checks it is one: not a link, not open
/// to others.
pub fn private_dir(path: &Path) -> io::Result<()> {
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)?;
    let metadata = std::fs::symlink_metadata(path)?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() || !is_private(&metadata) {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            format!("{} must be a private folder", path.display()),
        ));
    }
    Ok(())
}

/// Whether a file has other names: a hard link would let one file pass for two.
pub fn linked_elsewhere(metadata: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        metadata.nlink() > 1
    }
    #[cfg(windows)]
    {
        let _ = metadata;
        false
    }
}

/// Whether two readings of a path are of the same file, not one put in its place.
pub fn same_file(a: &Metadata, b: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        (a.dev(), a.ino()) == (b.dev(), b.ino())
    }
    #[cfg(windows)]
    {
        a.created().ok() == b.created().ok()
    }
}

static CARRIED: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// The folder of the programs a release carries with the kernel, such as `bun` and
/// `livekit-server`: set once, by the release's kernel or the desktop app, before they run.
pub fn carry(folder: PathBuf) {
    let _ = CARRIED.set(folder);
}

/// The folder of what a release carries, once set.
pub fn carried() -> Option<&'static Path> {
    CARRIED.get().map(PathBuf::as_path)
}

/// Old runners accept only the installed names. Give those still attached a private
/// alias in this release's runtime, which survives subscriber restarts and is swept
/// with the release. Never rename a download or write beside it.
pub(crate) fn subscriber(
    program: &Path,
    description: &serde_json::Value,
    runtime: Option<&Path>,
) -> io::Result<PathBuf> {
    let Some(runtime) = runtime else {
        return Ok(program.to_owned());
    };
    if description["capabilities"]
        .as_array()
        .is_some_and(|caps| caps.iter().any(|cap| cap == "subscriber-path-v1"))
        || matches!(
            program.file_name().and_then(|s| s.to_str()),
            Some("zerolux" | "zerolux.exe" | "zerolux-desktop" | "zerolux-desktop.exe")
        )
    {
        return Ok(program.to_owned());
    }
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut key = DefaultHasher::new();
    program.hash(&mut key);
    #[cfg(windows)]
    program.metadata()?.modified()?.hash(&mut key);
    let dir = runtime.join(format!("subscriber-{:016x}", key.finish()));
    private_dir(&dir)?;
    let path = dir
        .canonical()?
        .join(format!("zerolux{}", std::env::consts::EXE_SUFFIX));
    #[cfg(unix)]
    if let Err(error) = std::os::unix::fs::symlink(program, &path)
        && std::fs::read_link(&path).as_deref().ok() != Some(program)
    {
        return Err(error);
    }
    #[cfg(windows)]
    if !path.is_file() && std::fs::hard_link(program, &path).is_err() && !path.is_file() {
        // The download can be on another volume. Publish only a complete copy.
        let stage = dir.join(uuid::Uuid::new_v4().to_string());
        let copied = std::fs::copy(program, &stage).and_then(|_| std::fs::rename(&stage, &path));
        if let Err(error) = copied {
            let _ = std::fs::remove_file(stage);
            if !path.is_file() {
                return Err(error);
            }
        }
    }
    Ok(path)
}

/// A program: the one a release carries, or else the one the PATH finds (with the extensions
/// of `PATHEXT` on Windows); its name alone when there is neither.
pub fn executable(name: &str) -> PathBuf {
    let path = executable_path(name);
    path.canonical().unwrap_or(path)
}

/// Keep an installer's symlink so a long-running host sees its next installed version.
pub(crate) fn executable_path(name: &str) -> PathBuf {
    let names: Vec<String> = if cfg!(windows) && Path::new(name).extension().is_none() {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into())
            .split(';')
            .filter(|extension| !extension.is_empty())
            .map(|extension| format!("{name}{}", extension.to_ascii_lowercase()))
            .collect()
    } else {
        vec![name.to_owned()]
    };
    CARRIED
        .get()
        .cloned()
        .into_iter()
        .chain(
            std::env::var_os("PATH")
                .as_deref()
                .map(std::env::split_paths)
                .into_iter()
                .flatten(),
        )
        .flat_map(|directory| names.iter().map(move |name| directory.join(name)))
        .find(|path| path.is_file())
        .unwrap_or_else(|| PathBuf::from(name))
}

/// A connection to a local endpoint: a Unix socket's path, or a Windows named pipe
/// (`\\.\pipe\…`).
pub enum Local {
    #[cfg(unix)]
    Socket(tokio::net::UnixStream),
    #[cfg(windows)]
    Pipe(tokio::net::windows::named_pipe::NamedPipeClient),
}

/// Whether an endpoint is a Windows named pipe.
pub fn is_pipe(endpoint: &str) -> bool {
    endpoint.starts_with(r"\\.\pipe\") || endpoint.starts_with(r"\\?\pipe\")
}

impl Local {
    pub async fn connect(endpoint: &str) -> io::Result<Self> {
        #[cfg(unix)]
        {
            Ok(Self::Socket(
                tokio::net::UnixStream::connect(endpoint).await?,
            ))
        }
        #[cfg(windows)]
        {
            use tokio::net::windows::named_pipe::ClientOptions;
            if !is_pipe(endpoint) {
                return Err(io::Error::new(
                    io::ErrorKind::Unsupported,
                    "On Windows a local endpoint is a named pipe",
                ));
            }
            // Every instance busy: another one is created as soon as one is taken.
            for _ in 0..100 {
                match ClientOptions::new().open(endpoint) {
                    Ok(pipe) => return Ok(Self::Pipe(pipe)),
                    Err(error)
                        if error.raw_os_error()
                            == Some(windows_sys::Win32::Foundation::ERROR_PIPE_BUSY as i32) =>
                    {
                        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                    }
                    Err(error) => return Err(error),
                }
            }
            Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "The named pipe stayed busy",
            ))
        }
    }
}

impl AsyncRead for Local {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        match self.get_mut() {
            #[cfg(unix)]
            Self::Socket(stream) => Pin::new(stream).poll_read(cx, buf),
            #[cfg(windows)]
            Self::Pipe(pipe) => Pin::new(pipe).poll_read(cx, buf),
        }
    }
}

impl AsyncWrite for Local {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        match self.get_mut() {
            #[cfg(unix)]
            Self::Socket(stream) => Pin::new(stream).poll_write(cx, buf),
            #[cfg(windows)]
            Self::Pipe(pipe) => Pin::new(pipe).poll_write(cx, buf),
        }
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        match self.get_mut() {
            #[cfg(unix)]
            Self::Socket(stream) => Pin::new(stream).poll_flush(cx),
            #[cfg(windows)]
            Self::Pipe(pipe) => Pin::new(pipe).poll_flush(cx),
        }
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        match self.get_mut() {
            #[cfg(unix)]
            Self::Socket(stream) => Pin::new(stream).poll_shutdown(cx),
            #[cfg(windows)]
            Self::Pipe(pipe) => Pin::new(pipe).poll_shutdown(cx),
        }
    }
}

#[cfg(test)]
pub(crate) async fn rebind_after_close(address: std::net::SocketAddr) -> tokio::net::TcpListener {
    use std::time::Duration;

    // Even after its owner closes a CLOEXEC descriptor, a concurrent fork may retain it
    // until exec or exit. Allow this OS handoff. In the inheritance regressions the child
    // stays alive throughout, so a leak past exec still fails.
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            match tokio::net::TcpListener::bind(address).await {
                Ok(listener) => return listener,
                Err(error) if error.kind() == io::ErrorKind::AddrInUse => {
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
                Err(error) => panic!("{address}: {error}"),
            }
        }
    })
    .await
    .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[tokio::test]
    async fn children_preserve_stdio_without_inheriting_listeners() {
        use std::{net::TcpListener, os::fd::AsRawFd, process::Stdio};
        use tokio::io::AsyncWriteExt;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        // A descriptor without the flag, as in the interval between socket() and
        // fcntl(FD_CLOEXEC) on macOS, or as a library opens one anywhere.
        // SAFETY: the descriptor belongs to this listener and is still open.
        assert_eq!(
            unsafe { nix::libc::fcntl(listener.as_raw_fd(), nix::libc::F_SETFD, 0) },
            0
        );
        let mut child = command("/bin/cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        drop(listener);
        let _released = rebind_after_close(address).await;
        assert!(child.try_wait().unwrap().is_none());
        let mut input = child.stdin.take().unwrap();
        input.write_all(b"fixture\n").await.unwrap();
        drop(input);
        let output = child.wait_with_output().await.unwrap();
        assert!(output.status.success());
        assert_eq!(output.stdout, b"fixture\n");
        assert!(output.stderr.is_empty());
    }

    #[test]
    fn a_downloaded_release_can_rejoin_a_runner_with_the_old_filename_check() {
        let root = tempfile::tempdir().unwrap();
        let program = root.path().join(format!(
            "zerolux-v0.0.1-alpha.20261229.6-aarch64{}",
            std::env::consts::EXE_SUFFIX
        ));
        std::fs::write(&program, b"release").unwrap();
        let folder = root.path().join("runtime");
        let path = |desc| subscriber(&program, &desc, Some(&folder)).unwrap();
        assert_eq!(
            path(serde_json::json!({"capabilities":["subscriber-path-v1"]})),
            program
        );
        assert!(!folder.exists());
        let legacy = path(serde_json::json!({}));
        assert!(legacy.is_absolute());
        assert_eq!(legacy.file_stem().unwrap(), "zerolux");
        assert_eq!(std::fs::read(&legacy).unwrap(), b"release");
        assert_eq!(path(serde_json::json!({"capabilities":[]})), legacy);
    }

    #[cfg(unix)]
    #[test]
    fn a_missing_program_is_reported_as_a_spawn_error() {
        let directory = tempfile::tempdir().unwrap();
        assert_eq!(
            std_command(directory.path().join("missing"))
                .spawn()
                .unwrap_err()
                .kind(),
            io::ErrorKind::NotFound
        );
    }

    /// A console program started as the desktop app starts it, from a process with no console
    /// of its own: by `std_command`, and as a service the kernel keeps in a tree of its own, it
    /// has no console window, where a plain `Command` opens one. The test runs again as that
    /// process (`middle`), which runs it again as the program (`probe`) each way.
    #[cfg(windows)]
    #[test]
    fn a_program_started_here_opens_no_console_window() {
        use std::{os::windows::process::CommandExt, process::Stdio};
        const NAME: &str = "platform::tests::a_program_started_here_opens_no_console_window";
        const ROLE: &str = "ZEROLUX_CONSOLE_ROLE";
        const WINDOW: i32 = 10;
        const NO_WINDOW: i32 = 20;
        let exe = std::env::current_exe().unwrap();
        let prepare = |command: &mut std::process::Command, role: &str| {
            command
                .args([NAME, "--exact"])
                .env(ROLE, role)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
        };
        let run = |command: &mut std::process::Command, role: &str| {
            prepare(command, role);
            command.status().unwrap().code()
        };
        match std::env::var(ROLE).as_deref() {
            Ok("probe") => {
                // SAFETY: a plain Win32 call.
                let window = unsafe { windows_sys::Win32::System::Console::GetConsoleWindow() };
                std::process::exit(if window.is_null() { NO_WINDOW } else { WINDOW });
            }
            Ok("middle") => {
                // As every process was started before.
                #[allow(clippy::disallowed_methods)]
                let before = run(&mut std::process::Command::new(&exe), "probe");
                let now = run(&mut std_command(&exe), "probe");
                // As the kernel keeps the sign-in service, LiveKit and the extensions.
                let mut probe = std_command(&exe);
                prepare(&mut probe, "probe");
                let kept = tokio::runtime::Runtime::new()
                    .unwrap()
                    .block_on(async move {
                        let mut tree = crate::owned::Owned::spawn(probe.into()).unwrap();
                        tree.wait().await.unwrap().code()
                    });
                std::process::exit(match (before, now, kept) {
                    (Some(WINDOW), Some(NO_WINDOW), Some(NO_WINDOW)) => 0,
                    (_, Some(WINDOW), _) | (_, _, Some(WINDOW)) => 1,
                    _ => 2,
                });
            }
            _ => {
                // No console at all, as the desktop app.
                let middle = run(
                    std_command(&exe)
                        .creation_flags(windows_sys::Win32::System::Threading::DETACHED_PROCESS),
                    "middle",
                );
                assert_ne!(middle, Some(1), "the program has a console window");
                assert_eq!(
                    middle,
                    Some(0),
                    "a program started as before has no console window either: nothing told"
                );
            }
        }
    }

    /// One folder, written as the harnesses, git and the system write it, is one folder, and
    /// what is in it is in it; another folder, or one whose name only begins the same, is not.
    /// On Windows the plain comparison of the text tells the spellings apart: the control.
    #[test]
    fn a_folder_is_one_folder_however_it_is_written() {
        let dir = tempfile::tempdir().unwrap();
        // Its long form: on Windows the temporary folder can be named by its short one.
        let root = dir.path().canonical().unwrap();
        let work = root.join("Work");
        std::fs::create_dir_all(work.join("src")).unwrap();
        let real = work.canonical().unwrap().to_string_lossy().into_owned();
        let mut spellings = vec![
            format!("{real}{}", std::path::MAIN_SEPARATOR),
            format!("{real}{}.", std::path::MAIN_SEPARATOR),
        ];
        if cfg!(windows) {
            // As `std::fs::canonicalize` and runtimes built on it give it.
            let extended = std::fs::canonicalize(&work)
                .unwrap()
                .to_string_lossy()
                .into_owned();
            assert!(extended.starts_with(r"\\?\") && extended != real);
            spellings.extend([
                extended,
                real.to_lowercase(),
                real.replace('\\', "/"),
                format!(r"\\?\{}", real.to_uppercase()),
            ]);
        }
        for spelling in &spellings {
            assert!(spelling.same_as(&real), "{spelling}");
            assert!(real.same_as(spelling), "{spelling}");
            assert!(work.join("src").within(spelling), "{spelling}");
            assert!(spelling.within(&real), "{spelling}");
        }
        // Gone, as a removed worktree: compared as written.
        let gone = work.join("gone").to_string_lossy().into_owned();
        assert!(gone.same_as(&gone) && gone.within(&real));
        if cfg!(windows) {
            assert!(format!(r"\\?\{}", gone.to_uppercase()).same_as(&gone));
            assert!(gone.replace('\\', "/").to_lowercase().within(&real));
            assert_eq!(
                path_key(Path::new(r"\\?\UNC\server\share\Work")),
                path_key(Path::new(r"\\server\share\work"))
            );
        }
        let other = root.join("Other");
        std::fs::create_dir(&other).unwrap();
        assert!(!other.same_as(&work) && !other.within(&work));
        assert!(!root.join("Workshop").within(&work));
        assert!(!work.within(work.join("src")));
    }

    #[test]
    fn this_process_is_alive_and_an_unused_id_is_not() {
        assert!(alive(std::process::id()));
        assert!(!alive(0));
        assert!(!alive(u32::MAX - 7));
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_named_pipe_is_reached_as_a_local_endpoint() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::windows::named_pipe::ServerOptions;
        let name = format!(r"\\.\pipe\zerolux-test-{}", std::process::id());
        let server = ServerOptions::new()
            .first_pipe_instance(true)
            .create(&name)
            .unwrap();
        let answer = tokio::spawn(async move {
            server.connect().await.unwrap();
            let mut server = server;
            let mut line = [0u8; 5];
            server.read_exact(&mut line).await.unwrap();
            server.write_all(&line).await.unwrap();
        });
        let mut client = Local::connect(&name).await.unwrap();
        client.write_all(b"hello").await.unwrap();
        let mut echoed = [0u8; 5];
        client.read_exact(&mut echoed).await.unwrap();
        assert_eq!(&echoed, b"hello");
        answer.await.unwrap();
        assert!(Local::connect("/not/a/pipe").await.is_err());
    }

    #[test]
    fn a_private_folder_is_created_and_checked() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("a/b");
        private_dir(&folder).unwrap();
        assert!(is_private(&std::fs::metadata(&folder).unwrap()));
        let file = folder.join("f");
        private(OpenOptions::new().write(true).create(true))
            .open(&file)
            .unwrap();
        let metadata = std::fs::metadata(&file).unwrap();
        assert!(is_private(&metadata) && !linked_elsewhere(&metadata));
        assert!(same_file(&metadata, &std::fs::metadata(&file).unwrap()));
    }
}

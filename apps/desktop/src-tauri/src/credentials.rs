//! A ZeroLux's sign-in, one for all its workspaces, kept across restarts in the system's
//! credential store: Keychain on macOS, Credential Manager on Windows, Secret Service on Linux.
//! One entry per saved connection, read and written only by that connection's packaged pages,
//! and given back only for the identity it was saved for: the instance, or an older kernel's
//! one workspace. Where the store is missing or refuses, the page signs in again, as with no
//! saved sign-in.
//!
//! On macOS the Keychain trusts the program that made an entry: an entry the app makes asks its
//! person again at every new build. The app keeps its sign-ins through Apple's own `security`
//! tool instead, which every build runs and which reads what it made without asking, as the
//! credential stores of Windows and Linux do for any program of their person.
use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;

const SERVICE: &str = "os.darkcompany.zerolux";

/// Where sign-ins are kept: the system's credential store, or another in tests.
trait Vault {
    fn get(&self, account: &str) -> keyring::Result<String>;
    fn set(&self, account: &str, secret: &str) -> keyring::Result<()>;
    fn delete(&self, account: &str) -> keyring::Result<()>;
}

/// The store as the app itself reaches it.
struct Native;

impl Vault for Native {
    fn get(&self, account: &str) -> keyring::Result<String> {
        keyring::Entry::new(SERVICE, account)?.get_password()
    }
    fn set(&self, account: &str, secret: &str) -> keyring::Result<()> {
        keyring::Entry::new(SERVICE, account)?.set_password(secret)
    }
    fn delete(&self, account: &str) -> keyring::Result<()> {
        keyring::Entry::new(SERVICE, account)?.delete_credential()
    }
}

#[cfg(not(target_os = "macos"))]
use Native as System;
#[cfg(target_os = "macos")]
type System = Moving<tool::Tool, tool::Earlier>;
#[cfg(target_os = "macos")]
#[allow(non_upper_case_globals)]
const System: System = Moving(tool::Tool::KEPT, tool::Earlier);

/// Sign-ins kept in `.0`, taking over those an earlier build kept in `.1`: one is read there
/// once more, kept here, and removed there.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
struct Moving<Here, There>(Here, There);

impl<Here: Vault, There: Vault> Vault for Moving<Here, There> {
    fn get(&self, account: &str) -> keyring::Result<String> {
        let refused = match self.0.get(account) {
            Err(keyring::Error::NoEntry) => None,
            Err(error) => Some(error),
            found => return found,
        };
        let secret = match (self.1.get(account), refused) {
            (Ok(secret), _) => secret,
            (Err(keyring::Error::NoEntry), Some(error)) => return Err(error),
            (Err(error), _) => return Err(error),
        };
        // Removed there only once it is kept here.
        if let Err(error) = self.0.set(account, &secret) {
            eprintln!("The sign-in could not be kept the new way: {error}");
            return Ok(secret);
        }
        if let Err(error) = forget_in(&self.1, account) {
            eprintln!("The sign-in kept the earlier way could not be removed: {error}");
        }
        Ok(secret)
    }
    fn set(&self, account: &str, secret: &str) -> keyring::Result<()> {
        self.0.set(account, secret)?;
        let _ = forget_in(&self.1, account);
        Ok(())
    }
    fn delete(&self, account: &str) -> keyring::Result<()> {
        let here = forget_in(&self.0, account);
        forget_in(&self.1, account)?;
        here
    }
}

#[cfg(target_os = "macos")]
mod tool {
    use super::Vault;
    use std::{
        io::Write,
        path::PathBuf,
        process::{Command, Stdio},
    };

    /// What builds before this way kept: read as they kept it, the last time a new build asks
    /// for it, and removed by the tool, which asks nothing for that.
    pub struct Earlier;

    impl Vault for Earlier {
        fn get(&self, account: &str) -> keyring::Result<String> {
            super::Native.get(account)
        }
        fn set(&self, account: &str, secret: &str) -> keyring::Result<()> {
            super::Native.set(account, secret)
        }
        fn delete(&self, account: &str) -> keyring::Result<()> {
            Tool {
                service: super::SERVICE,
                keychain: None,
            }
            .delete(account)
        }
    }

    /// Entries of one service, kept by `/usr/bin/security` in a keychain: the person's default
    /// one, or another in tests.
    pub struct Tool {
        pub service: &'static str,
        pub keychain: Option<PathBuf>,
    }

    impl Tool {
        /// Not the service an earlier build kept its entries in, which the tool would find and
        /// ask its person for.
        pub const KEPT: Tool = Tool {
            service: "os.darkcompany.zerolux.sign-in",
            keychain: None,
        };

        fn command(&self) -> Command {
            let mut command = zerolux::platform::std_command("/usr/bin/security");
            command.stdin(Stdio::null()).stderr(Stdio::piped());
            command
        }

        fn keychain(&self) -> Vec<String> {
            self.keychain
                .iter()
                .map(|path| path.to_string_lossy().into_owned())
                .collect()
        }

        fn account(account: &str) -> keyring::Result<&str> {
            // A line of the tool's own input: words without quoting.
            if !account.is_empty()
                && account
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
            {
                Ok(account)
            } else {
                Err(keyring::Error::Invalid(
                    "account".into(),
                    "only letters, digits, '-', '_' and '.'".into(),
                ))
            }
        }
    }

    fn failed(what: &str, output: &std::process::Output) -> keyring::Error {
        keyring::Error::PlatformFailure(
            format!(
                "security {what}: {} {}",
                output.status,
                String::from_utf8_lossy(&output.stderr).trim()
            )
            .into(),
        )
    }

    /// The tool's code for an entry that is not there.
    const NOT_FOUND: i32 = 44;

    pub(super) fn hex(text: &str) -> String {
        text.bytes().map(|byte| format!("{byte:02x}")).collect()
    }

    pub(super) fn unhex(text: &str) -> Option<Vec<u8>> {
        if !text.len().is_multiple_of(2) || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        (0..text.len())
            .step_by(2)
            .map(|at| u8::from_str_radix(text.get(at..at + 2)?, 16).ok())
            .collect()
    }

    impl Vault for Tool {
        fn get(&self, account: &str) -> keyring::Result<String> {
            let output = self
                .command()
                .args(["find-generic-password", "-s", self.service, "-a"])
                .arg(Self::account(account)?)
                .arg("-w")
                .args(self.keychain())
                .stdout(Stdio::piped())
                .output()
                .map_err(|error| keyring::Error::NoStorageAccess(error.into()))?;
            match output.status.code() {
                Some(0) => {}
                Some(NOT_FOUND) => return Err(keyring::Error::NoEntry),
                _ => return Err(failed("find-generic-password", &output)),
            }
            // Kept as hexadecimal text, which the tool prints as it is.
            let text = String::from_utf8_lossy(&output.stdout);
            let bytes = unhex(text.trim_end_matches(['\r', '\n']))
                .ok_or_else(|| keyring::Error::BadEncoding(output.stdout.clone()))?;
            String::from_utf8(bytes)
                .map_err(|error| keyring::Error::BadEncoding(error.into_bytes()))
        }

        fn set(&self, account: &str, secret: &str) -> keyring::Result<()> {
            // On the tool's input, never on its command line, which any program can list.
            let mut line = format!(
                "add-generic-password -U -s {} -a {} -w {}",
                self.service,
                Self::account(account)?,
                hex(secret)
            );
            for keychain in self.keychain() {
                line.push(' ');
                line.push_str(&keychain);
            }
            line.push('\n');
            let mut child = self
                .command()
                .arg("-i")
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .spawn()
                .map_err(|error| keyring::Error::NoStorageAccess(error.into()))?;
            let written = child
                .stdin
                .take()
                .expect("piped")
                .write_all(line.as_bytes());
            let output = child
                .wait_with_output()
                .map_err(|error| keyring::Error::NoStorageAccess(error.into()))?;
            written.map_err(|error| keyring::Error::NoStorageAccess(error.into()))?;
            if !output.status.success() {
                return Err(failed("add-generic-password", &output));
            }
            Ok(())
        }

        fn delete(&self, account: &str) -> keyring::Result<()> {
            let output = self
                .command()
                .args(["delete-generic-password", "-s", self.service, "-a"])
                .arg(Self::account(account)?)
                .args(self.keychain())
                .stdout(Stdio::null())
                .output()
                .map_err(|error| keyring::Error::NoStorageAccess(error.into()))?;
            match output.status.code() {
                Some(0) => Ok(()),
                Some(NOT_FOUND) => Err(keyring::Error::NoEntry),
                _ => Err(failed("delete-generic-password", &output)),
            }
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Saved {
    workspace_id: String,
    token: String,
}

fn read(vault: &impl Vault, profile: &str, workspace_id: &str) -> Option<String> {
    match vault.get(profile) {
        Ok(secret) => serde_json::from_str::<Saved>(&secret)
            .ok()
            .filter(|saved| saved.workspace_id == workspace_id)
            .map(|saved| saved.token),
        Err(keyring::Error::NoEntry) => None,
        Err(error) => {
            eprintln!("The saved sign-in could not be read: {error}");
            None
        }
    }
}

fn write(vault: &impl Vault, profile: &str, workspace_id: &str, token: Option<&str>) {
    let result = match token {
        Some(token) => vault.set(
            profile,
            &serde_json::json!({ "workspace_id": workspace_id, "token": token }).to_string(),
        ),
        None => forget_in(vault, profile),
    };
    if let Err(error) = result {
        eprintln!("The sign-in could not be saved: {error}");
    }
}

fn forget_in(vault: &impl Vault, profile: &str) -> keyring::Result<()> {
    match vault.delete(profile) {
        Err(keyring::Error::NoEntry) => Ok(()),
        other => other,
    }
}

/// Forgets a removed connection's sign-in.
pub fn forget(profile: &str) {
    if let Err(error) = forget_in(&System, profile) {
        eprintln!("The saved sign-in could not be removed: {error}");
    }
}

fn caller(window: &WebviewWindow) -> Result<String, String> {
    window
        .url()
        .ok()
        .and_then(|url| crate::chrome::workspace_profile(window.label(), &url).map(str::to_owned))
        .ok_or_else(|| "A sign-in belongs to its packaged workspace view only".to_owned())
}

/// The store may wait for its person's answer, as the Keychain does when it asks: never on the
/// main thread, which draws every window, nor on a worker the app's kernel needs.
async fn off_thread<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())
}

/// A saved connection's sign-in, for the tray's panel, which hears every open workspace.
pub async fn read_saved(profile: String, workspace_id: String) -> Result<Option<String>, String> {
    off_thread(move || read(&System, &profile, &workspace_id)).await
}

#[tauri::command]
pub async fn read_workspace_credential(
    window: WebviewWindow,
    workspace_id: String,
) -> Result<Option<String>, String> {
    read_saved(caller(&window)?, workspace_id).await
}

#[tauri::command]
pub async fn write_workspace_credential(
    window: WebviewWindow,
    workspace_id: String,
    token: Option<String>,
) -> Result<(), String> {
    let profile = caller(&window)?;
    off_thread(move || write(&System, &profile, &workspace_id, token.as_deref())).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, collections::HashMap};

    #[derive(Default)]
    struct Memory {
        entries: RefCell<HashMap<String, String>>,
        refuses: bool,
    }

    impl Vault for Memory {
        fn get(&self, account: &str) -> keyring::Result<String> {
            if self.refuses {
                return Err(keyring::Error::NoDefaultStore);
            }
            self.entries
                .borrow()
                .get(account)
                .cloned()
                .ok_or(keyring::Error::NoEntry)
        }
        fn set(&self, account: &str, secret: &str) -> keyring::Result<()> {
            if self.refuses {
                return Err(keyring::Error::NoDefaultStore);
            }
            self.entries
                .borrow_mut()
                .insert(account.to_owned(), secret.to_owned());
            Ok(())
        }
        fn delete(&self, account: &str) -> keyring::Result<()> {
            self.entries
                .borrow_mut()
                .remove(account)
                .map(|_| ())
                .ok_or(keyring::Error::NoEntry)
        }
    }

    #[test]
    fn a_sign_in_is_kept_for_its_connection_and_workspace_only() {
        let vault = Memory::default();
        assert_eq!(read(&vault, "aspen", "workspace"), None);
        write(&vault, "aspen", "workspace", Some("token"));
        assert_eq!(read(&vault, "aspen", "workspace").as_deref(), Some("token"));
        assert_eq!(read(&vault, "aspen", "another"), None);
        assert_eq!(read(&vault, "birch", "workspace"), None);
        write(&vault, "aspen", "workspace", None);
        assert_eq!(read(&vault, "aspen", "workspace"), None);
        assert!(forget_in(&vault, "aspen").is_ok());
    }

    #[test]
    fn a_sign_in_an_earlier_build_kept_is_taken_over_once() {
        let earlier = Memory::default();
        write(&earlier, "aspen", "workspace", Some("token"));
        let vault = Moving(Memory::default(), earlier);
        assert_eq!(read(&vault, "aspen", "workspace").as_deref(), Some("token"));
        assert!(vault.1.entries.borrow().is_empty());
        assert_eq!(
            read(&vault.0, "aspen", "workspace").as_deref(),
            Some("token")
        );
        assert_eq!(read(&vault, "aspen", "workspace").as_deref(), Some("token"));
        assert_eq!(read(&vault, "birch", "workspace"), None);
    }

    #[test]
    fn a_sign_in_that_cannot_be_kept_the_new_way_is_read_and_stays_where_it_was() {
        let earlier = Memory::default();
        write(&earlier, "aspen", "workspace", Some("token"));
        let vault = Moving(
            Memory {
                refuses: true,
                ..Default::default()
            },
            earlier,
        );
        assert_eq!(read(&vault, "aspen", "workspace").as_deref(), Some("token"));
        assert_eq!(
            read(&vault.1, "aspen", "workspace").as_deref(),
            Some("token")
        );
    }

    #[test]
    fn a_new_sign_in_replaces_the_earlier_one_and_signing_out_removes_both() {
        let earlier = Memory::default();
        write(&earlier, "aspen", "workspace", Some("old"));
        write(&earlier, "birch", "workspace", Some("other"));
        let vault = Moving(Memory::default(), earlier);
        write(&vault, "aspen", "workspace", Some("new"));
        assert_eq!(read(&vault, "aspen", "workspace").as_deref(), Some("new"));
        assert!(!vault.1.entries.borrow().contains_key("aspen"));
        assert_eq!(read(&vault, "birch", "workspace").as_deref(), Some("other"));
        write(&vault, "birch", "workspace", None);
        assert_eq!(read(&vault, "birch", "workspace"), None);
        assert!(vault.0.entries.borrow().get("birch").is_none());
        assert!(vault.1.entries.borrow().is_empty());
        assert!(forget_in(&vault, "birch").is_ok());
    }

    #[test]
    fn where_neither_store_answers_the_page_signs_in_again() {
        let refusing = || Memory {
            refuses: true,
            ..Default::default()
        };
        let vault = Moving(refusing(), refusing());
        write(&vault, "aspen", "workspace", Some("token"));
        assert_eq!(read(&vault, "aspen", "workspace"), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn hexadecimal_text_reads_back_as_written_and_nothing_else_is_read() {
        let secret = r#"{"workspace_id":"w","token":"a b\"c ü"}"#;
        assert_eq!(
            tool::unhex(&tool::hex(secret)).map(String::from_utf8),
            Some(Ok(secret.to_owned()))
        );
        for text in ["0", "zz", "+1", "0g"] {
            assert_eq!(tool::unhex(text), None);
        }
    }

    /// Apple's tool on a keychain of its own: only on a throwaway machine (CI), never on a
    /// person's computer, whose keychains it would touch.
    #[cfg(target_os = "macos")]
    #[test]
    fn the_tool_keeps_reads_replaces_and_removes_a_sign_in_without_asking() {
        if std::env::var_os("CI").is_none() {
            return;
        }
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("proof.keychain-db");
        let security = |args: &[&str]| {
            let status = zerolux::platform::std_command("/usr/bin/security")
                .args(args)
                .arg(&path)
                .status()
                .unwrap();
            assert!(status.success(), "security {args:?}");
        };
        security(&["create-keychain", "-p", "proof"]);
        struct Gone(std::path::PathBuf);
        impl Drop for Gone {
            fn drop(&mut self) {
                let _ = zerolux::platform::std_command("/usr/bin/security")
                    .arg("delete-keychain")
                    .arg(&self.0)
                    .status();
            }
        }
        let _gone = Gone(path.clone());
        security(&["unlock-keychain", "-p", "proof"]);
        let vault = tool::Tool {
            service: "os.darkcompany.zerolux.proof",
            keychain: Some(path.clone()),
        };
        assert!(matches!(vault.get("aspen"), Err(keyring::Error::NoEntry)));
        write(&vault, "aspen", "workspace", Some("token \"one\""));
        assert_eq!(
            read(&vault, "aspen", "workspace").as_deref(),
            Some("token \"one\"")
        );
        write(&vault, "aspen", "workspace", Some("two"));
        assert_eq!(read(&vault, "aspen", "workspace").as_deref(), Some("two"));
        assert_eq!(read(&vault, "birch", "workspace"), None);
        write(&vault, "aspen", "workspace", None);
        assert!(matches!(vault.get("aspen"), Err(keyring::Error::NoEntry)));
        assert!(vault.get("not one word").is_err());
    }

    #[test]
    fn without_a_store_the_page_signs_in_again() {
        let vault = Memory {
            refuses: true,
            ..Default::default()
        };
        write(&vault, "aspen", "workspace", Some("token"));
        assert_eq!(read(&vault, "aspen", "workspace"), None);
    }
}

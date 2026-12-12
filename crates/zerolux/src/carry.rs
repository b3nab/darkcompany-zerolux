//! What a release's kernel carries inside itself, so that one file runs it all: the web app,
//! sign-in, the runners of the sessions it starts, `bun`, `uv` and `livekit-server`. They are
//! written out once per release into the data folder, checked, and run from there.
// A checkout's kernel carries nothing: what writes it out runs only in its tests.
#![cfg_attr(not(zerolux_carry), allow(dead_code))]

use std::{
    io::Read,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, ensure};

#[cfg(zerolux_carry)]
static ARCHIVE: &[u8] = include_bytes!(env!("ZEROLUX_CARRY_ARCHIVE"));
#[cfg(zerolux_carry)]
const DIGEST: &str = env!("ZEROLUX_CARRY_SHA256");

/// The folder of what this kernel carries, written out under `data_dir` if it is not there
/// yet, with its programs found first from now on. `None` for a kernel built without, as in
/// a checkout.
pub fn unpack(data_dir: &Path) -> Result<Option<PathBuf>> {
    #[cfg(zerolux_carry)]
    {
        let runtime = data_dir.join("runtime");
        let folder = unpack_into(ARCHIVE, DIGEST, &runtime)?;
        crate::platform::carry(folder.clone());
        // What earlier releases wrote out goes, away from the start: there may be much.
        let kept = folder.clone();
        std::thread::spawn(move || sweep(&runtime, &kept, &running()));
        Ok(Some(folder))
    }
    #[cfg(not(zerolux_carry))]
    {
        let _ = data_dir;
        Ok(None)
    }
}

/// Marks a folder written out in full.
const COMPLETE: &str = ".complete";
/// Ends the name of a folder being removed.
const LEAVING: &str = "-leaving";

/// Writes the archive out as `runtime/<digest>`, once: a folder there in full is used as it
/// is. A partial one, left by an interrupted start, is written again.
fn unpack_into(archive: &[u8], digest: &str, runtime: &Path) -> Result<PathBuf> {
    let folder = runtime.join(&digest[..16]);
    if folder.join(COMPLETE).is_file() {
        return Ok(folder);
    }
    crate::platform::private_dir(runtime)?;
    let staging = runtime.join(format!(".{}-{}", &digest[..16], std::process::id()));
    let _ = std::fs::remove_dir_all(&staging);
    let written = write(archive, digest, &staging);
    if let Err(error) = written {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(error);
    }
    std::fs::write(staging.join(COMPLETE), digest)?;
    match std::fs::rename(&staging, &folder) {
        Ok(()) => {}
        // Another start wrote it meanwhile.
        Err(_) if folder.join(COMPLETE).is_file() => {
            let _ = std::fs::remove_dir_all(&staging);
        }
        Err(_) => {
            let _ = std::fs::remove_dir_all(&folder);
            std::fs::rename(&staging, &folder)
                .with_context(|| format!("Cannot write {}", folder.display()))?;
        }
    }
    Ok(folder)
}

/// What every running program was started as, for telling whose folder is still in use;
/// `None` where that cannot be asked, and then nothing is removed.
fn running() -> Option<String> {
    #[cfg(unix)]
    {
        let listed = crate::platform::std_command("ps")
            .args(["-axww", "-o", "command="])
            .output()
            .ok()
            .filter(|listed| listed.status.success())?;
        Some(String::from_utf8_lossy(&listed.stdout).into_owned())
    }
    // Windows keeps a folder whose programs run by itself: it cannot be renamed.
    #[cfg(not(unix))]
    Some(String::new())
}

/// Removes the folders other releases wrote out beside `current`, each as big as a release:
/// all but those a program still runs from, as the host of a session that an earlier
/// release started and that has not moved yet. A release started again writes its own out
/// again.
fn sweep(runtime: &Path, current: &Path, running: &Option<String>) {
    let (Some(running), Ok(folders)) = (running, std::fs::read_dir(runtime)) else {
        return;
    };
    for folder in folders.flatten() {
        let path = folder.path();
        let Some(name) = folder.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        // One on its way out since an earlier start, when a file of it could not go yet.
        if name.starts_with('.') && name.ends_with(LEAVING) {
            let _ = std::fs::remove_dir_all(&path);
            continue;
        }
        // A release's folder is named by its digest; what else is here is not ours to remove.
        if path == current
            || name.len() != 16
            || !name.bytes().all(|byte| byte.is_ascii_hexdigit())
            || !folder.file_type().is_ok_and(|kind| kind.is_dir())
        {
            continue;
        }
        if ["/", "\\"]
            .iter()
            .any(|slash| running.contains(&format!("{slash}{name}{slash}")))
        {
            continue;
        }
        // Renamed first: a folder half removed is never taken for one written out in full,
        // and one whose programs run cannot be renamed where it cannot be removed.
        let leaving = runtime.join(format!(".{name}{LEAVING}"));
        if std::fs::rename(&path, &leaving).is_ok() {
            let _ = std::fs::remove_dir_all(&leaving);
        }
    }
}

/// One field of an entry's header, up to its NUL; `None` where the archive ends.
fn field(input: &mut impl Read, hash: &mut sha2::Sha256) -> Result<Option<String>> {
    use sha2::Digest;
    let mut bytes = Vec::new();
    let mut byte = [0u8];
    loop {
        if input.read(&mut byte)? == 0 {
            ensure!(bytes.is_empty(), "The carried archive ends in an entry");
            return Ok(None);
        }
        hash.update(byte);
        if byte[0] == 0 {
            return Ok(Some(String::from_utf8(bytes)?));
        }
        ensure!(bytes.len() < 4096, "The carried archive has no entry here");
        bytes.push(byte[0]);
    }
}

/// The archive's entries, one after another: name, mode, length, bytes; its digest checked.
fn write(archive: &[u8], digest: &str, into: &Path) -> Result<()> {
    use sha2::{Digest, Sha256};
    let mut input = std::io::BufReader::new(flate2::read::GzDecoder::new(archive));
    let mut hash = Sha256::new();
    while let Some(name) = field(&mut input, &mut hash)? {
        let mode = u32::from_str_radix(&field(&mut input, &mut hash)?.context("No mode")?, 8)?;
        let length: usize = field(&mut input, &mut hash)?
            .context("No length")?
            .parse()?;
        ensure!(
            !name.is_empty()
                && name
                    .split('/')
                    .all(|part| !part.is_empty() && part != "." && part != ".."),
            "The carried archive names a file outside its folder"
        );
        let path = into.join(&name);
        std::fs::create_dir_all(path.parent().context("A file has a folder")?)?;
        let mut bytes = vec![0; length];
        input.read_exact(&mut bytes)?;
        hash.update(&bytes);
        std::fs::write(&path, &bytes)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode & 0o755))?;
        }
        #[cfg(not(unix))]
        let _ = mode;
    }
    let actual = hash
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    ensure!(
        actual == digest,
        "The carried archive is damaged; download the kernel again"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use super::*;

    fn archive(entries: &[(&str, u32, &[u8])]) -> (Vec<u8>, String) {
        use sha2::{Digest, Sha256};
        let mut packed = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        let mut hash = Sha256::new();
        for (name, mode, bytes) in entries {
            let header = format!("{name}\0{mode:o}\0{}\0", bytes.len());
            for part in [header.as_bytes(), bytes] {
                packed.write_all(part).unwrap();
                hash.update(part);
            }
        }
        let digest = hash
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        (packed.finish().unwrap(), digest)
    }

    #[test]
    fn what_a_release_carries_is_written_out_once_and_checked() {
        let dir = tempfile::tempdir().unwrap();
        let runtime = dir.path().join("runtime");
        let (packed, digest) = archive(&[
            ("bun", 0o755, b"#!/bin/sh\n"),
            ("web/index.html", 0o644, b"<html></html>"),
        ]);
        let folder = unpack_into(&packed, &digest, &runtime).unwrap();
        assert_eq!(
            std::fs::read(folder.join("web/index.html")).unwrap(),
            b"<html></html>"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(folder.join("bun"))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o755);
        }
        // Once there in full, it is used as it is.
        std::fs::write(folder.join("web/index.html"), b"changed").unwrap();
        assert_eq!(unpack_into(&packed, &digest, &runtime).unwrap(), folder);
        assert_eq!(
            std::fs::read(folder.join("web/index.html")).unwrap(),
            b"changed"
        );

        // The folders of other releases go, but for one a program still runs from; what is
        // not a release's folder stays, and so does everything when nobody can say what runs.
        let (other, digest_other) = archive(&[("bun", 0o755, b"#!/bin/sh\n# another\n")]);
        let (used, digest_used) = archive(&[("bun", 0o755, b"#!/bin/sh\n# in use\n")]);
        let other = unpack_into(&other, &digest_other, &runtime).unwrap();
        let used = unpack_into(&used, &digest_used, &runtime).unwrap();
        std::fs::create_dir_all(runtime.join("kept-by-someone")).unwrap();
        // One that an earlier start could not remove whole goes with the others.
        let half = runtime.join(format!(".{}{LEAVING}", "0".repeat(16)));
        std::fs::create_dir_all(half.join("web")).unwrap();
        sweep(&runtime, &folder, &None);
        assert!(half.is_dir());
        assert!(other.is_dir() && used.is_dir());
        let programs = format!("/usr/bin/true\n{} run\n", used.join("bun").display());
        sweep(&runtime, &folder, &Some(programs));
        assert!(folder.join("bun").is_file());
        assert!(used.join("bun").is_file());
        assert!(!other.exists());
        assert!(!half.exists());
        assert!(runtime.join("kept-by-someone").is_dir());
        assert_eq!(std::fs::read_dir(&runtime).unwrap().count(), 3);

        // A damaged archive, or one naming a file outside, is refused and leaves nothing.
        let (packed, _) = archive(&[("bun", 0o755, b"x")]);
        let wrong = "0".repeat(64);
        assert!(unpack_into(&packed, &wrong, &runtime).is_err());
        assert!(!runtime.join(&wrong[..16]).exists());
        let (packed, digest) = archive(&[("../escape", 0o644, b"x")]);
        assert!(unpack_into(&packed, &digest, &runtime).is_err());
        assert!(!dir.path().join("escape").exists());
    }
}

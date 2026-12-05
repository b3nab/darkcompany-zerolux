//! What the kernel itself reads of a session's folder: a file's text, and for the triggers
//! on its checks the commit and branch checked out, through `git` and GitHub's `gh`. What
//! changed in it, its commits and pull requests are the Git extension's.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result};

use crate::store::Error;

/// `git` in `folder`, bounded; its own message on failure.
async fn git(folder: &Path, args: &[&str]) -> Result<Vec<u8>> {
    let output = tokio::time::timeout(
        std::time::Duration::from_secs(60),
        crate::platform::command("git")
            .arg("-C")
            .arg(folder)
            .args(args)
            .env("GIT_TERMINAL_PROMPT", "0")
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .context("git timed out")?
    .context("Cannot run git")?;
    // `git diff --no-index` exits 1 when the files differ.
    if !output.status.success()
        && !(output.status.code() == Some(1) && args.contains(&"--no-index"))
    {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        return Err(Error::Invalid(if message.is_empty() {
            "git failed".into()
        } else {
            message
        })
        .into());
    }
    Ok(output.stdout)
}

/// The commit checked out.
pub async fn head(folder: &Path) -> Result<String> {
    Ok(
        String::from_utf8_lossy(&git(folder, &["rev-parse", "HEAD"]).await?)
            .trim()
            .to_owned(),
    )
}

/// The branch checked out, or `HEAD` when it is detached.
pub async fn branch(folder: &Path) -> Result<String> {
    Ok(
        String::from_utf8_lossy(&git(folder, &["rev-parse", "--abbrev-ref", "HEAD"]).await?)
            .trim()
            .to_owned(),
    )
}

/// A path the owner names, inside the folder.
fn inside(folder: &Path, path: &str) -> Result<PathBuf> {
    let relative = Path::new(path);
    if path.is_empty()
        || relative.is_absolute()
        || relative
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err(Error::Invalid("Name a path inside the session's folder".into()).into());
    }
    Ok(folder.join(relative))
}

/// A file's text, as it is in the folder now: all of it. One that is not text is said so
/// from its first bytes, without reading the rest.
pub async fn file(folder: &Path, path: &str) -> Result<String> {
    use tokio::io::AsyncReadExt;
    let full = inside(folder, path)?;
    let canonical = dunce::canonicalize(&full).map_err(|_| Error::NotFound)?;
    if !canonical.starts_with(dunce::canonicalize(folder)?) {
        return Err(Error::Invalid("Name a path inside the session's folder".into()).into());
    }
    let mut file = tokio::fs::File::open(&canonical)
        .await
        .map_err(|_| Error::NotFound)?;
    let mut bytes = vec![0; 8192];
    let read = file.read(&mut bytes).await.map_err(|_| Error::NotFound)?;
    bytes.truncate(read);
    // As git tells a binary file: a zero among its first bytes.
    let text = || Error::Invalid("The file is not text".into());
    if bytes.contains(&0) {
        return Err(text().into());
    }
    file.read_to_end(&mut bytes)
        .await
        .map_err(|_| Error::NotFound)?;
    String::from_utf8(bytes).map_err(|_| text().into())
}

/// `gh` in `folder`, bounded; its output, or its own message on failure.
pub(crate) async fn gh(folder: &Path, args: &[&str]) -> Result<std::process::Output> {
    tokio::time::timeout(
        std::time::Duration::from_secs(60),
        crate::platform::command("gh")
            .args(args)
            .current_dir(folder)
            .env("GH_PROMPT_DISABLED", "1")
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .context("gh timed out")?
    .map_err(|_| {
        Error::Invalid("Install GitHub's gh and sign in to it for pull requests".into()).into()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_file_is_read_whole_inside_the_folder_only_and_only_as_text() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path();
        std::fs::write(folder.join("a.txt"), "one\ntwo\n").unwrap();
        assert_eq!(file(folder, "a.txt").await.unwrap(), "one\ntwo\n");
        // However large: nothing is cut.
        let large = "line of a large file\n".repeat(200_000);
        std::fs::write(folder.join("large.txt"), &large).unwrap();
        assert_eq!(file(folder, "large.txt").await.unwrap().len(), large.len());
        std::fs::write(folder.join("image.bin"), [0x89, b'P', b'N', b'G', 0, 1, 2]).unwrap();
        assert!(file(folder, "image.bin").await.is_err());
        assert!(file(folder, "missing.txt").await.is_err());
        assert!(file(folder, "../outside").await.is_err());
        #[cfg(unix)]
        assert!(file(folder, "/etc/hosts").await.is_err());
    }
}

//! Where extensions are found: indexes on HTTPS, each listing its publishers' keys and their
//! extensions' versions with a package for each computer (`macos-aarch64`, …) or for any. Anyone
//! may host one. A kernel reads those `ZEROLUX_EXTENSION_INDEXES` names; otherwise it keeps an
//! existing local marketplace, `marketplace/index.json` in its data folder, across app updates.
//! A checkout expects that local index, written by `bun run marketplace`; a release without
//! one reads none yet. Development never reaches a marketplace in production.

use std::collections::BTreeMap;

use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};

/// The largest package a kernel downloads.

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Index {
    pub name: String,
    /// Each publisher's public key, in base64, which signs its packages.
    pub publishers: BTreeMap<String, Publisher>,
    pub extensions: Vec<Listing>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Publisher {
    pub key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Listing {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub publisher: String,
    pub versions: Vec<Release>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Release {
    pub version: String,
    /// The kernel versions it works with, as a semver range.
    pub kernel: Option<String>,
    /// What its package runs: `kernel`, `process`; a package that runs anything else is refused.
    #[serde(default)]
    pub parts: Vec<String>,
    /// What it asks of the kernel, as its manifest says: shown before it is installed, and a
    /// package that says otherwise is refused.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub uses: Vec<String>,
    /// What other extensions this release needs. Older indexes did not record it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dependencies: Option<BTreeMap<String, String>>,
    /// A package for each computer, or `any`.
    pub packages: BTreeMap<String, Package>,
    /// What a marketplace shows of it: its icon, images, video, README and CHANGELOG, each
    /// with its address and digest.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card: Option<super::card::Card>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Package {
    /// Where to download it, absolute or relative to the index.
    pub url: String,
    pub sha256: String,
}

/// The indexes this kernel reads.
pub fn indexes(data_dir: &std::path::Path) -> Vec<String> {
    indexes_for(
        data_dir,
        std::env::var("ZEROLUX_EXTENSION_INDEXES").ok().as_deref(),
        crate::platform::carried().is_some(),
    )
}

/// Where what is made on this computer is shared with every workspace of its kernel: apart from
/// the local marketplace, which is written whole each time it is made.
pub fn shared(data_dir: &std::path::Path) -> std::path::PathBuf {
    let index = data_dir.join("shared-extensions/index.json");
    std::path::absolute(&index).unwrap_or(index)
}

/// A local index's `file:` address.
pub fn address(index: &std::path::Path) -> Option<String> {
    reqwest::Url::from_file_path(index)
        .ok()
        .map(|url| url.to_string())
}

fn indexes_for(data_dir: &std::path::Path, listed: Option<&str>, carried: bool) -> Vec<String> {
    let shared = shared(data_dir);
    let shared = shared.is_file().then(|| address(&shared)).flatten();
    let mut indexes = listed_for(data_dir, listed, carried);
    indexes.extend(shared.filter(|url| !indexes.contains(url)));
    indexes
}

fn listed_for(data_dir: &std::path::Path, listed: Option<&str>, carried: bool) -> Vec<String> {
    match listed {
        Some(listed) if !listed.trim().is_empty() => listed
            .split(',')
            .map(|url| url.trim().to_owned())
            .filter(|url| !url.is_empty())
            .collect(),
        _ if !carried || data_dir.join("marketplace/index.json").is_file() => {
            let local = std::path::absolute(data_dir.join("marketplace/index.json"))
                .unwrap_or_else(|_| data_dir.join("marketplace/index.json"));
            address(&local).into_iter().collect()
        }
        _ => Vec::new(),
    }
}

/// A local marketplace's file, from its `file:` address.
pub(super) fn local_file(url: &reqwest::Url) -> Option<std::path::PathBuf> {
    (url.scheme() == "file")
        .then(|| url.to_file_path().ok())
        .flatten()
}

fn client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .connect_timeout(std::time::Duration::from_secs(10))
        .build()?)
}

pub async fn read(url: &str) -> Result<Index> {
    if let Some(path) = reqwest::Url::parse(url).ok().as_ref().and_then(local_file) {
        let text = tokio::fs::read_to_string(&path).await.with_context(|| {
            format!(
                "No local marketplace at {}: run `bun run marketplace`",
                path.display()
            )
        })?;
        return serde_json::from_str(&text)
            .with_context(|| format!("{url} is not an extension index"));
    }
    let response = client()?
        .get(url)
        .send()
        .await
        .with_context(|| format!("Cannot reach {url}"))?;
    let status = response.status();
    anyhow::ensure!(
        status.is_success(),
        "{url} did not give its index ({status})"
    );
    response
        .json()
        .await
        .with_context(|| format!("{url} is not an extension index"))
}

impl Release {
    /// Whether it works with this kernel, and its package for this computer.
    pub fn package(&self) -> Option<&Package> {
        let fits = self.kernel.as_deref().is_none_or(|range| {
            semver::VersionReq::parse(range)
                .is_ok_and(|range| range.matches(&super::manifest::kernel_version()))
        });
        if !fits {
            return None;
        }
        self.packages
            .get(&super::library::platform())
            .or_else(|| self.packages.get("any"))
    }
}

impl Listing {
    /// Its newest version that runs here.
    pub fn newest(&self) -> Option<&Release> {
        self.versions
            .iter()
            .filter(|release| release.package().is_some())
            .filter_map(|release| {
                semver::Version::parse(&release.version)
                    .ok()
                    .map(|version| (version, release))
            })
            .max_by(|(a, _), (b, _)| a.cmp(b))
            .map(|(_, release)| release)
    }
}

/// Downloads a package, as big as allowed, checked against its digest.
pub async fn download(index: &str, package: &Package) -> Result<Vec<u8>> {
    let url = reqwest::Url::parse(index)?.join(&package.url)?;
    if let Some(path) = local_file(&url) {
        let bytes = tokio::fs::read(&path)
            .await
            .with_context(|| format!("Cannot read {}", path.display()))?;
        ensure!(
            super::package::sha256(&bytes) == package.sha256.to_lowercase(),
            "The package is not the one its index lists"
        );
        return Ok(bytes);
    }
    let mut response = client()?
        .get(url.clone())
        .send()
        .await
        .with_context(|| format!("Cannot download {url}"))?
        .error_for_status()?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        bytes.extend_from_slice(&chunk);
    }
    ensure!(
        super::package::sha256(&bytes) == package.sha256.to_lowercase(),
        "The package is not the one its index lists"
    );
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_workspace_keeps_its_local_marketplace_in_a_release() {
        let dir = tempfile::tempdir().unwrap();
        let indexes = indexes_for(dir.path(), None, false);
        assert_eq!(indexes.len(), 1);
        assert!(indexes[0].starts_with("file://"), "{indexes:?}");
        assert!(read(&indexes[0]).await.is_err());
        let folder = dir.path().join("marketplace");
        std::fs::create_dir_all(folder.join("packages")).unwrap();
        std::fs::write(folder.join("packages/a.zlx"), b"package").unwrap();
        std::fs::write(
            folder.join("index.json"),
            serde_json::json!({"name": "Local", "publishers": {}, "extensions": []}).to_string(),
        )
        .unwrap();
        assert_eq!(indexes_for(dir.path(), None, true), indexes);
        assert_eq!(read(&indexes[0]).await.unwrap().name, "Local");
        let package = Package {
            url: "packages/a.zlx".into(),
            sha256: super::super::package::sha256(b"package"),
        };
        assert_eq!(download(&indexes[0], &package).await.unwrap(), b"package");
        let wrong = Package {
            sha256: "0".repeat(64),
            ..package
        };
        assert!(download(&indexes[0], &wrong).await.is_err());
    }

    #[test]
    fn explicit_indexes_override_an_existing_local_marketplace() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("marketplace");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("index.json"), "{}").unwrap();
        for carried in [false, true] {
            assert_eq!(
                indexes_for(
                    dir.path(),
                    Some(" https://example.test/one.json, ,https://example.test/two.json "),
                    carried,
                ),
                vec![
                    "https://example.test/one.json",
                    "https://example.test/two.json"
                ]
            );
        }
    }

    #[test]
    fn a_new_release_workspace_has_no_implicit_index() {
        let dir = tempfile::tempdir().unwrap();
        assert!(indexes_for(dir.path(), None, true).is_empty());
        assert!(indexes_for(dir.path(), Some(" "), true).is_empty());
    }
}

//! Sharing an extension made here: packed as it is now, signed by its publisher, and listed in
//! an index kept in a file, this computer's own or one a team keeps in a shared folder. An
//! index on the web is written by whoever hosts it.

use std::{
    io::ErrorKind,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, ensure};

use super::{
    card::Card,
    library,
    marketplace::{Index, Listing, Package, Publisher, Release},
    package::{self, Key},
};

/// A publisher's key on this computer, made the first time it signs something.
pub fn key(folder: &Path, publisher: &str) -> Result<Key> {
    crate::platform::private_dir(folder)?;
    let _turn = turn(&folder.join(".keys.lock"))?;
    let path = folder.join(format!("{publisher}.json"));
    if !path.exists() {
        Key::new(publisher)?.write(&path)?;
    }
    Key::read(&path)
}

/// A folder for what is being made, gone with it.
struct Scratch(PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Packs the extension in `folder` and lists it in `index`, which is made if there is none,
/// in place of the same version of it: the version listed.
pub fn publish(folder: &Path, key: &Key, index: &Path, name: &str) -> Result<String> {
    let place = index.parent().context("An index needs a folder")?;
    package::build_interface(folder)?;
    let packages = place.join("packages");
    // Made beside the ones there and moved in whole: whoever reads the index meanwhile finds
    // each as it says.
    let made = Scratch(packages.join(format!(".making-{}", uuid::Uuid::new_v4())));
    std::fs::create_dir_all(&made.0)?;
    let packed = package::pack(folder, key, &made.0)?;
    let bytes = std::fs::read(&packed)?;
    let sha256 = package::sha256(&bytes);
    // What is listed is what the package holds: the folder may have been written meanwhile.
    let whole = made.0.join("whole");
    let manifest = package::unpack(&bytes, &key.public, &whole)
        .context("The folder changed while it was packed: share it again")?;
    let about = &manifest.extension;
    let (id, version) = (about.id.clone(), about.version.clone());
    // A kernel module is built for this computer; anything else runs on any.
    let target = match &manifest.kernel {
        Some(kernel) => {
            let target = library::platform();
            let library = library::file_name(&kernel.library);
            ensure!(
                whole.join("kernel").join(&target).join(&library).is_file(),
                "No {library} in kernel/{target}/: run `zerolux ext build` first"
            );
            target
        }
        None => "any".to_owned(),
    };
    let build = &sha256[..12];
    let file = format!("{id}-{version}-{target}-{build}.zlx");
    std::fs::rename(&packed, packages.join(&file))?;
    let card = card(&whole, &made.0, place, &[&id, &version, build])?;
    let package = Package {
        url: format!("packages/{file}"),
        sha256,
    };
    let part = |there: bool, name: &str| there.then(|| name.to_owned());
    let release = Release {
        version: version.clone(),
        kernel: about.kernel.clone(),
        parts: [
            part(manifest.kernel.is_some(), "kernel"),
            part(manifest.process.is_some(), "process"),
            part(whole.join("ui/native").is_dir(), "interface"),
        ]
        .into_iter()
        .flatten()
        .collect(),
        uses: about.uses.clone(),
        dependencies: Some(manifest.dependencies.clone()),
        packages: [(target.clone(), package.clone())].into(),
        card,
    };
    // One at a time from here, whichever kernel or computer shares there: each lists its own
    // beside what the others listed.
    let _turn = turn(&place.join(".index.lock"))?;
    let mut listed: Index = match std::fs::read(index) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .with_context(|| format!("{} is not an extension index", index.display()))?,
        Err(error) if error.kind() == ErrorKind::NotFound => Index {
            name: name.to_owned(),
            publishers: Default::default(),
            extensions: vec![],
        },
        Err(error) => {
            return Err(error).with_context(|| format!("Cannot read {}", index.display()));
        }
    };
    let known = listed
        .publishers
        .entry(key.publisher.clone())
        .or_insert_with(|| Publisher {
            key: key.public.clone(),
        });
    ensure!(
        known.key == key.public,
        "{} already signs its extensions there with another key",
        key.publisher
    );
    let at = match listed.extensions.iter().position(|one| one.id == id) {
        Some(at) => at,
        None => {
            listed.extensions.push(Listing {
                id: id.clone(),
                name: String::new(),
                description: String::new(),
                publisher: about.publisher.clone(),
                versions: vec![],
            });
            listed.extensions.len() - 1
        }
    };
    let listing = &mut listed.extensions[at];
    listing.name = about.name.clone();
    listing.description = about.description.clone();
    match listing
        .versions
        .iter_mut()
        .find(|one| one.version == version)
    {
        // What other computers built of the same version stays, while it is the same: what it
        // is made of and asks for.
        Some(same) => {
            let mut packages = if same.kernel == release.kernel
                && same.parts == release.parts
                && same.uses == release.uses
                && same.dependencies == release.dependencies
            {
                std::mem::take(&mut same.packages)
            } else {
                Default::default()
            };
            packages.insert(target, package);
            *same = Release {
                packages,
                ..release
            };
        }
        None => listing.versions.push(release),
    }
    let written = made.0.join("index.json");
    std::fs::write(&written, serde_json::to_vec_pretty(&listed)?)?;
    std::fs::rename(&written, index)
        .with_context(|| format!("Cannot write {}", index.display()))?;
    Ok(version)
}

/// The turn to write, kept until dropped. A shared folder may have no
/// locks: there, the last to write wins.
fn turn(path: &Path) -> Result<std::fs::File> {
    let lock = std::fs::File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(path)?;
    match lock.lock() {
        Err(error) if error.kind() != ErrorKind::Unsupported => Err(error.into()),
        _ => Ok(lock),
    }
}

/// The extension's card with its files beside its package, in a folder of this build alone,
/// each at its address in the index.
fn card(folder: &Path, made: &Path, place: &Path, build: &[&str]) -> Result<Option<Card>> {
    let written = package::card_beside(folder, made)?;
    let mut card: Card = serde_json::from_slice(&std::fs::read(&written)?)?;
    let from = written.parent().context("A card has a folder")?;
    let at: PathBuf = ["packages"].iter().chain(build).collect();
    for asset in card.assets_mut() {
        let into = place.join(&at).join(&asset.name);
        if let Some(parent) = into.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::copy(from.join(&asset.name), into)?;
        // Any name a file may have, as an address.
        let mut address = reqwest::Url::parse("file:///packages/")?;
        address
            .path_segments_mut()
            .map_err(|()| anyhow::anyhow!("A file has no address"))?
            .pop_if_empty()
            .extend(build)
            .extend(asset.name.split('/'));
        asset.url = Some(address.path().trim_start_matches('/').to_owned());
    }
    Ok(Some(card))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::extensions::{
        marketplace,
        scaffold::{self, Language},
    };

    #[test]
    fn simultaneous_first_shares_use_the_same_publisher_key() {
        let dir = tempfile::tempdir().unwrap();
        let keys = dir.path().join("keys");
        let start = std::sync::Barrier::new(4);
        std::thread::scope(|scope| {
            let shares = [(); 4].map(|_| {
                scope.spawn(|| {
                    start.wait();
                    key(&keys, "acme").unwrap().public
                })
            });
            let public = shares.map(|share| share.join().unwrap());
            assert!(public.iter().all(|one| *one == public[0]));
            assert_eq!(key(&keys, "acme").unwrap().public, public[0]);
        });
    }

    #[test]
    fn sibling_builds_are_kept_only_while_their_dependencies_match() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("extension");
        let index = dir.path().join("index.json");
        let key = Key::new("acme").unwrap();
        let manifest = |range: &str| {
            format!(
                r#"
[extension]
id = "acme.example"
name = "Example"
publisher = "acme"
version = "1.0.0"
[kernel]
library = "example"
[dependencies]
"acme.base" = "{range}"
"#
            )
        };
        let kernel = folder.join("kernel");
        std::fs::create_dir_all(kernel.join("sibling")).unwrap();
        let source = folder.join(super::super::manifest::FILE);
        std::fs::write(&source, manifest("^1")).unwrap();
        std::fs::write(kernel.join("sibling/example"), b"sibling").unwrap();
        assert!(publish(&folder, &key, &index, "Here").is_err());
        assert!(!index.exists());
        let here = kernel.join(library::platform());
        std::fs::create_dir_all(&here).unwrap();
        std::fs::write(here.join(library::file_name("example")), b"here").unwrap();
        let read = || serde_json::from_slice::<Index>(&std::fs::read(&index).unwrap()).unwrap();
        publish(&folder, &key, &index, "Here").unwrap();
        let mut listed = read();
        let packages = &mut listed.extensions[0].versions[0].packages;
        packages.insert("sibling".into(), packages[&library::platform()].clone());
        std::fs::write(&index, serde_json::to_vec(&listed).unwrap()).unwrap();
        publish(&folder, &key, &index, "Here").unwrap();
        assert_eq!(read().extensions[0].versions[0].packages.len(), 2);
        std::fs::write(source, manifest("^2")).unwrap();
        publish(&folder, &key, &index, "Here").unwrap();
        assert_eq!(read().extensions[0].versions[0].packages.len(), 1);
    }

    #[tokio::test]
    async fn what_is_made_here_is_listed_signed_and_replaced_by_its_next_build() {
        let dir = tempfile::tempdir().unwrap();
        let folder = scaffold::create(
            "acme.hello",
            "Hello",
            Language::Typescript,
            &["tools".into()],
            &dir.path().join("hello"),
        )
        .unwrap();
        let keys = dir.path().join("keys");
        let index = dir.path().join("shared/index.json");
        std::fs::create_dir_all(index.parent().unwrap()).unwrap();
        let mine = key(&keys, "acme").unwrap();
        // The same key each time: what it signed before stays its own.
        assert_eq!(key(&keys, "acme").unwrap().public, mine.public);
        std::fs::create_dir(folder.join("media")).unwrap();
        let image = folder.join("media/Map #1.png");
        let old = b"\x89PNG\r\n\x1a\nold";
        std::fs::write(&image, old).unwrap();
        assert_eq!(publish(&folder, &mine, &index, "Here").unwrap(), "0.1.0");
        let url = marketplace::address(&index).unwrap();
        let listed = marketplace::read(&url).await.unwrap();
        assert_eq!(listed.name, "Here");
        let first = listed.extensions[0].newest().unwrap().package().unwrap();
        let bytes = marketplace::download(&url, first).await.unwrap();
        let manifest = package::unpack(&bytes, &mine.public, &dir.path().join("unpacked")).unwrap();
        assert_eq!(manifest.extension.id, "acme.hello");
        let photo = &listed.extensions[0].versions[0]
            .card
            .as_ref()
            .unwrap()
            .media[0];
        let asset = Package {
            url: photo.url.clone().unwrap(),
            sha256: photo.sha256.clone(),
        };
        // A failed replacement after staging its assets leaves earlier links intact.
        std::fs::write(&image, b"\x89PNG\r\n\x1a\nnew").unwrap();
        let other = Key::new("acme").unwrap();
        assert!(publish(&folder, &other, &index, "Here").is_err());
        assert_eq!(marketplace::download(&url, &asset).await.unwrap(), old);
        // Changed and shared again, the same version is the new build.
        std::fs::write(folder.join("notes.txt"), "more").unwrap();
        publish(&folder, &mine, &index, "Here").unwrap();
        let again = marketplace::read(&url).await.unwrap();
        assert_eq!(again.extensions.len(), 1);
        assert_eq!(again.extensions[0].versions.len(), 1);
        let second = again.extensions[0].newest().unwrap().package().unwrap();
        assert_ne!(second.sha256, first.sha256);
        marketplace::download(&url, second).await.unwrap();
        assert_eq!(marketplace::download(&url, &asset).await.unwrap(), old);
        // Two at once are both listed.
        let others: Vec<_> = ["one", "two", "three"]
            .map(|name| {
                scaffold::create(
                    &format!("acme.{name}"),
                    name,
                    Language::Typescript,
                    &["tools".into()],
                    &dir.path().join(name),
                )
                .unwrap()
            })
            .into();
        std::thread::scope(|all| {
            for folder in &others {
                all.spawn(|| publish(folder, &mine, &index, "Here").unwrap());
            }
        });
        assert_eq!(marketplace::read(&url).await.unwrap().extensions.len(), 4);
        // Someone else's key did not take the publisher's name there.
        assert_eq!(
            marketplace::read(&url).await.unwrap().publishers["acme"].key,
            mine.public
        );
    }
}

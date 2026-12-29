//! Sharing an extension made here: packed as it is now, signed by its publisher, and listed in
//! an index kept in a file, this computer's own or one a team keeps in a shared folder. An
//! index on the web is written by whoever hosts it.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result, ensure};

use super::{
    card::Card,
    library,
    manifest::{FILE, Manifest},
    marketplace::{Index, Listing, Package, Publisher, Release},
    package::{self, Key},
};

/// A publisher's key on this computer, made the first time it signs something.
pub fn key(folder: &Path, publisher: &str) -> Result<Key> {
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
    let mut listed: Index = match std::fs::read(index) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .with_context(|| format!("{} is not an extension index", index.display()))?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Index {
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
    let manifest = Manifest::parse(
        &std::fs::read_to_string(folder.join(FILE))
            .with_context(|| format!("The folder has no {FILE}"))?,
    )?;
    package::build_interface(folder)?;
    let about = &manifest.extension;
    let (id, version) = (about.id.clone(), about.version.clone());
    let packages = place.join("packages");
    // Made beside the ones there and moved in whole: whoever reads the index meanwhile finds
    // each as it says.
    let made = Scratch(packages.join(format!(".making-{}", uuid::Uuid::new_v4())));
    std::fs::create_dir_all(&made.0)?;
    let packed = package::pack(folder, key, &made.0)?;
    let sha256 = package::sha256(&std::fs::read(&packed)?);
    // A kernel module is built for this computer; anything else runs on any.
    let target = if manifest.kernel.is_some() {
        library::platform()
    } else {
        "any".to_owned()
    };
    let file = format!("{id}-{version}-{target}-{}.zlx", &sha256[..12]);
    std::fs::rename(&packed, packages.join(&file))?;
    let card = card(folder, &made.0, place, &id, &version)?;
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
            part(folder.join("ui/native").is_dir(), "interface"),
        ]
        .into_iter()
        .flatten()
        .collect(),
        uses: about.uses.clone(),
        packages: [(target.clone(), package.clone())].into(),
        card,
    };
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
        // What other computers built of the same version stays.
        Some(same) => {
            let mut packages = std::mem::take(&mut same.packages);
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

/// The extension's card with its files beside its package, each at its address in the index.
fn card(folder: &Path, made: &Path, place: &Path, id: &str, version: &str) -> Result<Option<Card>> {
    let written = package::card_beside(folder, made)?;
    let mut card: Card = serde_json::from_slice(&std::fs::read(&written)?)?;
    let from = written.parent().context("A card has a folder")?;
    let at = PathBuf::from("packages").join(id).join(version);
    for asset in card.assets_mut() {
        let into = place.join(&at).join(&asset.name);
        if let Some(parent) = into.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::copy(from.join(&asset.name), into)?;
        asset.url = Some(format!("packages/{id}/{version}/{}", asset.name));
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
        assert_eq!(publish(&folder, &mine, &index, "Here").unwrap(), "0.1.0");
        let url = marketplace::address(&index).unwrap();
        let listed = marketplace::read(&url).await.unwrap();
        assert_eq!(listed.name, "Here");
        let first = listed.extensions[0].newest().unwrap().package().unwrap();
        let bytes = marketplace::download(&url, first).await.unwrap();
        let manifest = package::unpack(&bytes, &mine.public, &dir.path().join("unpacked")).unwrap();
        assert_eq!(manifest.extension.id, "acme.hello");
        // Changed and shared again, the same version is the new build.
        std::fs::write(folder.join("notes.txt"), "more").unwrap();
        publish(&folder, &mine, &index, "Here").unwrap();
        let again = marketplace::read(&url).await.unwrap();
        assert_eq!(again.extensions.len(), 1);
        assert_eq!(again.extensions[0].versions.len(), 1);
        let second = again.extensions[0].newest().unwrap().package().unwrap();
        assert_ne!(second.sha256, first.sha256);
        marketplace::download(&url, second).await.unwrap();
        // Someone else's key does not take the publisher's name there.
        let other = Key::new("acme").unwrap();
        assert!(publish(&folder, &other, &index, "Here").is_err());
        assert_eq!(
            marketplace::read(&url).await.unwrap().publishers["acme"].key,
            mine.public
        );
    }
}

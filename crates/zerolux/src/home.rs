//! A person's home: what they put on it, in their order, the same on all their devices.

use sea_orm::{ActiveModelTrait, DbErr, EntityTrait, IntoActiveModel, Set};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    entity::actors,
    model::ChatIdentity,
    store::{Error, Result, Store},
};

/// What stands on a home. What each thing is and how it is drawn is the apps' to say: one that
/// does not know a thing leaves it where it is.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Home {
    /// How many times it changed: a change says which one it was made on, so that two devices
    /// do not undo each other's.
    pub revision: i64,
    /// None until its person changes it: it is then the one the apps begin with.
    pub items: Option<Vec<HomeItem>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HomeItem {
    pub id: String,
    pub kind: String,
    /// The rest, as the app that put it there wrote it.
    #[serde(flatten)]
    pub rest: serde_json::Map<String, Value>,
}

impl Store {
    pub async fn home(&self, who: &ChatIdentity) -> Result<Home> {
        let tx = self.read().await?;
        self.identity_in(&tx, who).await?;
        let person = actors::Entity::find_by_id(self.key(person(who)?))
            .one(&tx)
            .await?
            .ok_or(Error::NotFound)?;
        read(&person)
    }

    /// A person's home as they changed it from the one of `home.revision`. Changed elsewhere
    /// meanwhile, it stays and this is refused: whoever asked reads it and changes that one.
    pub async fn set_home(&self, who: &ChatIdentity, home: Home) -> Result<Home> {
        let items = home
            .items
            .ok_or_else(|| Error::Invalid("A home needs its items".into()))?;
        let tx = self.write().await?;
        self.identity_in(&tx, who).await?;
        let id = person(who)?;
        let person = actors::Entity::find_by_id(self.key(id))
            .one(&tx)
            .await?
            .ok_or(Error::NotFound)?;
        if read(&person)?.revision != home.revision {
            return Err(Error::Conflict);
        }
        let next = Home {
            revision: home.revision + 1,
            items: Some(items),
        };
        let mut row = person.into_active_model();
        row.home = Set(Some(serde_json::to_string(&next).map_err(unreadable)?));
        row.update(&tx).await?;
        self.event_in(
            &tx,
            "home.changed",
            json!({"revision": next.revision}),
            vec![id.to_owned()],
        )
        .await?;
        tx.commit().await?;
        Ok(next)
    }
}

/// A home is a person's: an agent's session has none.
fn person(who: &ChatIdentity) -> Result<&str> {
    if who.is_person() {
        who.actor()
    } else {
        Err(Error::Forbidden)
    }
}

fn read(person: &actors::Model) -> Result<Home> {
    Ok(match &person.home {
        Some(home) => serde_json::from_str(home).map_err(unreadable)?,
        None => Home::default(),
    })
}

fn unreadable(error: serde_json::Error) -> Error {
    Error::Database(DbErr::Json(error.to_string()))
}

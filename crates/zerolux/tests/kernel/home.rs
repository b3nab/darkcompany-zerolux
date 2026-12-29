//! A person's home: the same on all their devices, and nobody else's.

use serde_json::json;
use zerolux::{
    home::Home,
    model::*,
    store::{Error, Store},
};

use crate::db::TestDatabase;

fn home(revision: i64, items: serde_json::Value) -> Home {
    serde_json::from_value(json!({"revision": revision, "items": items})).unwrap()
}

#[tokio::test]
async fn a_home_is_kept_as_written_and_a_change_made_on_an_older_one_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let db = TestDatabase::new(dir.path().join("home.db")).await;
    let store: Store = db.open().await;
    store
        .set_owner_name(SetOwnerName {
            name: "Owner fixture".into(),
        })
        .await
        .unwrap();
    let owner = store.chat_identity(None).await.unwrap();
    // Never changed, it says so: the apps show the one they begin with.
    assert_eq!(store.home(&owner).await.unwrap(), Home::default());
    // What an app writes comes back whole, with what this kernel does not know of.
    let items = json!([
        {"id": "you", "kind": "you", "size": "l"},
        {"id": "n1", "kind": "note", "size": "s", "text": "Call Marta", "tint": 3},
    ]);
    let first = store
        .set_home(&owner, home(0, items.clone()))
        .await
        .unwrap();
    assert_eq!(first, home(1, items.clone()));
    assert_eq!(store.home(&owner).await.unwrap(), first);
    // Another device that had not read it yet does not write over it.
    let late = store.set_home(&owner, home(0, json!([]))).await;
    assert!(matches!(late, Err(Error::Conflict)));
    assert_eq!(store.home(&owner).await.unwrap(), first);
    // Emptied is not the same as never changed.
    let emptied = store.set_home(&owner, home(1, json!([]))).await.unwrap();
    assert_eq!(emptied, home(2, json!([])));
    // Its person hears of each change, and no one else; each has their own.
    let (_, token) = store.create_invite(&owner).await.unwrap();
    let ada = store.join(&token, "subject-a", "Ada").await.unwrap();
    let ada = ChatIdentity::person(&ada.id);
    assert_eq!(store.home(&ada).await.unwrap(), Home::default());
    let told: Vec<_> = store
        .pending_chat_events(1000)
        .await
        .unwrap()
        .into_iter()
        .filter(|event| event.payload["type"] == "home.changed")
        .collect();
    assert_eq!(told.len(), 2);
    assert!(
        told.iter()
            .all(|event| event.actor_ids == [owner.actor_id.clone().unwrap()])
    );
}

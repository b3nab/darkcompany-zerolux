//! The computer's own person keeps a key for one of pi's providers from ZeroLux, where pi keeps
//! it. Sets `PI_CODING_AGENT_DIR` for this process: it runs alone in this binary.
use serde_json::{Value, json};
use zerolux::{
    accounts::{PiAccount, set_pi},
    homes::Homes,
};

#[test]
fn the_computers_own_person_keeps_a_pi_key_where_pi_keeps_it() {
    let dir = tempfile::tempdir().unwrap();
    let agent = dir.path().join("agent");
    std::fs::create_dir_all(&agent).unwrap();
    // What pi already keeps stays as it is.
    std::fs::write(
        agent.join("auth.json"),
        json!({"corp": {"type": "oauth", "refresh": "fixture"}}).to_string(),
    )
    .unwrap();
    // SAFETY: this test binary holds one test; nothing else reads the variable concurrently.
    unsafe { std::env::set_var("PI_CODING_AGENT_DIR", &agent) };
    let key = format!("sk-{}", "fixture".repeat(1_000));
    set_pi(
        &Homes::own(),
        PiAccount {
            provider: "anthropic".into(),
            api_key: key.clone(),
        },
    )
    .unwrap();
    let auth: Value =
        serde_json::from_slice(&std::fs::read(agent.join("auth.json")).unwrap()).unwrap();
    assert_eq!(auth["anthropic"], json!({"type": "api_key", "key": key}));
    assert_eq!(auth["corp"]["type"], "oauth");
}

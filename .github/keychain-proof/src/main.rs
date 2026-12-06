//! Keeps, reads and removes a secret as the desktop app keeps a sign-in (`credentials.rs`).
//! `PROOF_BUILD` is compiled in, so two builds differ as two releases of the app do.
use std::process::ExitCode;

const BUILD: &str = env!("PROOF_BUILD");

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    let [_, action, service, account, rest @ ..] = args.as_slice() else {
        eprintln!("vault set|get|delete <service> <account> [secret]");
        return ExitCode::from(2);
    };
    let entry = match keyring::Entry::new(service, account) {
        Ok(entry) => entry,
        Err(error) => {
            println!("build {BUILD}: no entry: {error}");
            return ExitCode::FAILURE;
        }
    };
    let done = match (action.as_str(), rest) {
        ("set", [secret]) => entry.set_password(secret).map(|()| String::new()),
        ("get", []) => entry.get_password(),
        ("delete", []) => entry.delete_credential().map(|()| String::new()),
        _ => return ExitCode::from(2),
    };
    match done {
        Ok(value) => {
            println!("build {BUILD}: {action} {value}");
            ExitCode::SUCCESS
        }
        Err(error) => {
            println!("build {BUILD}: {action} refused: {error}");
            ExitCode::FAILURE
        }
    }
}

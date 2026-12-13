use super::*;

const PR_FIELDS: &str = "number,url,title,state,isDraft,mergeable,reviewDecision,statusCheckRollup,headRefName,baseRefName";

impl Beside<'_> {
    pub(super) fn pull_request(&self) -> Result<Value, String> {
        let view = self.run(
            "gh",
            &["pr", "view", "--json", PR_FIELDS],
            false,
            REMOTE_SECONDS,
        );
        let ended = match view {
            // sessions.run reports a spawn failure separately from the program's exit code.
            Err(e)
                if e == "Cannot run `gh`"
                    || (e.contains("Cannot run `gh`") && e.contains("os error 2")) =>
            {
                return Ok(json!({"gh":"missing","pull_request":null}));
            }
            result => result?,
        };
        if ended.code == Some(4) {
            return Ok(json!({"gh":"signed_out","pull_request":null}));
        }
        let pr: Value = if ended.ok {
            serde_json::from_str(&ended.stdout).map_err(|error| error.to_string())?
        } else if ended.stderr.contains("no pull requests found") {
            Value::Null
        } else {
            return Err(ended.error());
        };
        Ok(json!({"gh":"ok","pull_request":pr}))
    }

    pub(super) fn open_pull_request(&self, input: &Value) -> Result<Value, String> {
        let title = input["title"].as_str().unwrap_or_default().trim();
        if title.is_empty() {
            return Err("Write a title".into());
        }
        let body = input["body"].as_str().unwrap_or_default();
        // The body goes in on its input, however long.
        let mut args = vec!["pr", "create", "--title", title, "--body-file", "-"];
        if let Some(base) = input["base"].as_str() {
            args.extend(["--base", base]);
        }
        if input["draft"] == true {
            args.push("--draft");
        }
        let ended = self.run_input("gh", &args, true, REMOTE_SECONDS, Some(body))?;
        if !ended.ok {
            return Err(ended.error());
        }
        let url = ended
            .stdout
            .lines()
            .rev()
            .find(|line| line.starts_with("https://") || line.starts_with("http://"))
            .ok_or("GitHub did not return a pull request URL")?;
        Ok(json!({"url":url}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use zerolux_extension::Ran;

    fn gh_result(code: i64, stdout: &str, stderr: &str) -> Result<Ran, String> {
        Ok(Ran {
            code: Some(code),
            stdout: stdout.into(),
            stderr: stderr.into(),
        })
    }

    #[test]
    fn gh_states_are_distinct_from_host_and_network_errors() {
        for (result, expected) in [
            (Err("Cannot run `gh`".to_string()), Some("missing")),
            (gh_result(4, "", ""), Some("signed_out")),
            (gh_result(0, r#"{"number":3}"#, ""), Some("ok")),
            (
                gh_result(1, "", "no pull requests found for branch main"),
                Some("ok"),
            ),
            (gh_result(1, "", "connection refused"), None),
            (Err("forbidden".to_string()), None),
        ] {
            let execute = |p: Program<'_>| {
                assert_eq!(
                    (p.program, p.writes, p.seconds),
                    ("gh", false, Some(REMOTE_SECONDS))
                );
                result.clone()
            };
            let beside = Beside {
                execute: &execute,
                root: Some("repo".into()),
            };
            let response = Git.run(&beside, "pull_request", &json!({}));
            if let Some(state) = expected {
                let read = response.unwrap();
                assert_eq!(read["gh"], state);
                if result.as_ref().is_ok_and(|r| r.code == Some(0)) {
                    assert_eq!(read["pull_request"]["number"], 3);
                } else {
                    assert!(read["pull_request"].is_null());
                }
            } else {
                assert!(response.is_err());
            }
        }
    }

    #[test]
    fn opens_one_draft_on_the_requested_base() {
        let calls = Cell::new(0);
        let execute = |p: Program<'_>| {
            calls.set(calls.get() + 1);
            assert_eq!(
                p.args,
                &[
                    "pr",
                    "create",
                    "--title",
                    "title",
                    "--body-file",
                    "-",
                    "--base",
                    "release",
                    "--draft"
                ]
            );
            assert_eq!(p.input, Some("line 1\nline 2"));
            assert_eq!(
                (p.program, p.writes, p.seconds),
                ("gh", true, Some(REMOTE_SECONDS))
            );
            gh_result(0, "https://example.test/fixture/pull/42\n", "")
        };
        let beside = Beside {
            execute: &execute,
            root: Some("repo".into()),
        };
        let response = Git
            .run(
                &beside,
                "open_pull_request",
                &json!({"title":"title","body":"line 1\nline 2","base":"release","draft":true}),
            )
            .unwrap();
        assert_eq!(response["url"], "https://example.test/fixture/pull/42");
        assert_eq!(calls.get(), 1);
    }
}

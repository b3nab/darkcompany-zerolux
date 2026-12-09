use super::*;

impl Beside<'_> {
    /// Regenerate the displayed patch in the session and pick the original, numbered hunk.
    pub(super) fn hunk_patch(&self, input: &Value, staged: bool) -> Result<String, String> {
        let path = self.path(input["path"].as_str().unwrap_or_default())?;
        let number = input["hunk"]
            .as_u64()
            .and_then(|n| usize::try_from(n).ok())
            .ok_or("Select a hunk")?;
        let header = input["header"].as_str().ok_or("Select a hunk")?;
        let diff = self.diff(Some(path), staged)?;
        // sessions.run transports text. Never feed an ambiguously decoded patch back to Git.
        if diff.contains(char::REPLACEMENT_CHARACTER) {
            return Err("The patch could not be read losslessly".into());
        }
        let mut lines = diff.split_inclusive('\n').peekable();
        let mut patch = String::new();
        while let Some(&line) = lines.peek() {
            if line.starts_with("@@ ") {
                break;
            }
            if line.starts_with("diff --cc ")
                || line.starts_with("diff --combined ")
                || line.starts_with("rename from ")
                || line.starts_with("copy from ")
                || (line.starts_with("diff --git ") && !patch.is_empty())
            {
                return Err("Select the whole file for this change".into());
            }
            // Staging a text hunk leaves a separate executable-bit change untouched.
            if !line.starts_with("old mode ") && !line.starts_with("new mode ") {
                patch.push_str(line);
            }
            lines.next();
        }
        let mut index = None;
        for line in lines {
            if line.starts_with("diff --") {
                return Err("Select a single file".into());
            }
            if line.starts_with("@@ ") {
                index = Some(index.map_or(0, |previous| previous + 1));
                if index == Some(number) && line.strip_suffix('\n').unwrap_or(line) != header {
                    return Err("The hunk changed; read the diff again".into());
                }
            }
            if index == Some(number) {
                patch.push_str(line);
            }
        }
        if index.is_none_or(|last| last < number) {
            return Err("The hunk changed; read the diff again".into());
        }
        Ok(patch)
    }

    pub(super) fn apply_hunk(
        &self,
        patch: &str,
        cached: bool,
        reverse: bool,
    ) -> Result<(), String> {
        let mut args = vec!["apply", "--whitespace=nowarn"];
        if cached {
            args.push("--cached");
        }
        if reverse {
            args.push("--reverse");
        }
        args.push("-");
        self.git_input(&args, true, Some(patch))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::Repo;
    use std::fs;

    #[test]
    fn only_the_selected_hunk_moves_between_the_index_and_disk() {
        let repo = Repo::new();
        let path = "two parts.txt";
        let numbered: String = (0..30).map(|i| format!("line {i}\n")).collect();
        let first = numbered.replace("line 1\n", "first\n");
        let second = numbered.replace("line 26\n", "second\n");
        let both = first.replace("line 26\n", "second\n");
        fs::write(repo.dir.join(path), &numbered).unwrap();
        repo.git(&["add", "--", path]);
        repo.git(&["commit", "-qm", "base"]);
        fs::write(repo.dir.join(path), &both).unwrap();
        let diff = repo.action("diff", json!({"path":path})).unwrap();
        let headers: Vec<_> = diff["diff"]
            .as_str()
            .unwrap()
            .lines()
            .filter(|l| l.starts_with("@@ "))
            .collect();
        assert_eq!(headers.len(), 2);
        let selected = json!({"path":path,"hunk":1,"header":headers[1]});
        repo.action("stage_hunk", selected.clone()).unwrap();
        assert_eq!(repo.git(&["show", &format!(":{path}")]), second);
        assert!(repo.action("stage_hunk", selected).is_err());
        let index = repo
            .action("diff", json!({"path":path,"staged":true}))
            .unwrap();
        let header = index["diff"]
            .as_str()
            .unwrap()
            .lines()
            .find(|l| l.starts_with("@@ "))
            .unwrap();
        repo.action(
            "unstage_hunk",
            json!({"path":path,"hunk":0,"header":header}),
        )
        .unwrap();
        assert_eq!(repo.git(&["show", &format!(":{path}")]), numbered);
        assert_eq!(fs::read_to_string(repo.dir.join(path)).unwrap(), both);
        fs::write(repo.dir.join(path), format!("a new first line\n{both}")).unwrap();
        assert!(
            repo.action(
                "discard_hunk",
                json!({"path":path,"hunk":0,"header":headers[0]})
            )
            .is_err()
        );
        fs::write(repo.dir.join(path), &both).unwrap();
        repo.action(
            "discard_hunk",
            json!({"path":path,"hunk":0,"header":headers[0]}),
        )
        .unwrap();
        assert_eq!(fs::read_to_string(repo.dir.join(path)).unwrap(), second);
        assert_eq!(repo.git(&["show", &format!(":{path}")]), numbered);
    }
}

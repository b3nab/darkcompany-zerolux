# Git

What changed in a session's folder, as git sees it, beside the session's work.

## What you can do

- See the branch, what it has to push and to pull, and switch to or make another branch.
- See the changes as one list: tick a file, or a part of its diff, to put it in the next commit.
- Write a note on the lines of a diff: it goes to the session as your input.
- Discard a file or a part at once, and have it back with Undo.
- Commit, push, pull, publish the branch or open its pull request from the one button at the foot; or ask the session's agent to commit. A pull joins a branch that went apart from its remote with a merge, or as the repository is set to.
- Read the history, open a commit, and undo the last one before it is pushed, or edit its message alone.
- In a merge or a rebase, take either side of a conflict, ask the agent to resolve it, go on or abort.
- See the branch's pull request with its checks, and hand a failed check to the agent.

## What it needs

It runs `git`, and GitHub's `gh` for pull requests, in the session's folder on the computer the session runs on: both must be installed there, and `gh` signed in. Someone who only follows a session sees its changes and diffs, and changes nothing.

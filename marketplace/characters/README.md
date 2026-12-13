# Characters

A character for each agent: its face wherever the agent shows, on the web, the desktop and the
phone.

## The library

Every character installed, and those the workspace's marketplaces offer: how each looks, what it
is, how it moves, who drew it, its licence and who signed it. Give one to an agent from its page,
or from Characters; one only offered is installed as it is given. Take it away, and the agent's
initials show again.

## A character is a package

Files only, signed by their publisher as any package is:

- `zerolux-extension.toml`: `[content] for = "zerolux.characters"`, its licence, and its preview
  as its icon;
- `content/character.json`: `format` 1, `entry`, `kind`, `style`, `gait`, `states`, and `author`
  when it names who drew it;
- `content/character.js`: the code that draws it.

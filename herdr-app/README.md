# Herdr (macOS app)

Config for the Herdr desktop app, which lives in `~/.config/herdr-app/`.

Own config (tracked here):

- `settings.json`, `keys.json`: app settings and key bindings (all layouts' keys merged)
- `themes/catppuccin.json`: Catppuccin Mocha theme
- `layouts/main-bottom-tabs.json`: the default `main` layout with the tab bar at the bottom and a top stats strip (`Cmd+I` toggles it)
- `mods/stats/`: the stats strip (tokens, messages, git stats)

Third-party layouts are not vendored. `third-party.txt` pins the repo and commit of each:
herdrmon, minimal-frost, herdr-powertools, herdr-t3. `patches/spaces-sidebar-tweaks.patch`
changes Powertools' spaces list: each session's summary is the title with the space name below it, and the space dots are smaller and softer.

## Install

```sh
./herdr-app/install.sh          # own config only
./herdr-app/install.sh --all    # plus the third-party layouts (clones them; review before trusting)
herdr-app do app.theme '{"name":"catppuccin"}'
herdr-app do layout.switch '{"name":"main-bottom-tabs"}'
```

Existing files are never overwritten.

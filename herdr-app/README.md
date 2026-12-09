# Herdr (macOS app)

Config for the Herdr desktop app, which lives in `~/.config/herdr-app/`.

- `themes/catppuccin.json`: Catppuccin Mocha theme
- `layouts/main-bottom-tabs.json`: the default `main` layout with the tab bar at the bottom
- `settings.json`: app settings

## Install

```sh
cp -R herdr-app/. ~/.config/herdr-app/
herdr-app do app.theme '{"name":"catppuccin"}'
herdr-app do layout.switch '{"name":"main-bottom-tabs"}'
```

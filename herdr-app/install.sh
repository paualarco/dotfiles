#!/bin/sh
# Sets up Herdr (macOS app) config in ~/.config/herdr-app.
#   ./install.sh          own config only (settings, keys, layout, theme, stats mod)
#   ./install.sh --all    also fetch the third-party layouts listed in third-party.txt
# Never overwrites an existing file: remove it first if you want the repo's version.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
H="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mkdir -p "$H/mods" "$H/layouts" "$H/themes"

# cp -n: keep what is already there
for f in settings.json keys.json; do [ -e "$H/$f" ] || cp "$here/$f" "$H/$f"; done
cp -n "$here"/layouts/*.json "$H/layouts/"
cp -n "$here"/themes/*.json "$H/themes/"
[ -e "$H/mods/stats" ] || cp -R "$here/mods/stats" "$H/mods/stats"

[ "${1:-}" = "--all" ] || { echo "own config installed; run with --all for third-party layouts"; exit 0; }

work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
fetch() { # name repo commit
  git clone -q "$2" "$work/$1" && git -C "$work/$1" checkout -q "$3"
}
grep -v '^#' "$here/third-party.txt" | while read -r name repo commit; do
  [ -n "$name" ] || continue
  echo "== $name @ $commit"
  fetch "$name" "$repo" "$commit"
  d="$work/$name"
  case "$name" in
    herdrmon)  (cd "$d" && node tools/install.mjs --no-agent-hooks) ;;
    minimal-frost)
      cp -Rn "$d"/mods/* "$H/mods/"; cp -n "$d"/layouts/* "$H/layouts/"; cp -n "$d"/themes/* "$H/themes/" ;;
    powertools)
      cp -Rn "$d"/packages/*/mods/* "$H/mods/"; cp -n "$d/layouts/herdr-powertools.json" "$H/layouts/"
      # session summary as each space title, softer and smaller space dots
      (cd "$H" && patch -p1 -N < "$here/patches/spaces-sidebar-tweaks.patch") || true ;;
    t3)
      cp -Rn "$d"/mods/t3-* "$H/mods/"; cp -n "$d"/layouts/herdr-t3.* "$H/layouts/" ;;
  esac
done
echo "done. Review each mod before trusting it, then: herdr-app do layout.switch '{\"name\":\"herdr-powertools\"}'"

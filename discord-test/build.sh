#!/bin/sh
# Throwaway: does the simulator run inside a Discord activity? Builds the engine plus a test page into dist/.
#   discord-test/build.sh <application id>   for Discord
#   discord-test/build.sh local              for discord-test/standin.mjs on http://localhost:5190
# BASE=/engine/ IMG=/img builds the variant without Discord's /.proxy prefix.
set -eu
cd "$(dirname "$0")/.."
case "${1:-}" in
  local) ID=""; ORIGIN=http://localhost:5190; ANCESTORS="$ORIGIN" ;;
  ''|*[!0-9]*) echo "usage: $0 <application id>|local" >&2; exit 1 ;;
  *) ID=$1; ORIGIN=https://$1.discordsays.com; ANCESTORS="$ORIGIN https://shell.$1.discordsays.com https://discord.com https://*.discord.com" ;;
esac
BASE=${BASE:-/.proxy/engine/}; IMG=${IMG:-/.proxy/img}
[ -d node_modules/@discord/embedded-app-sdk ] || npm install --no-save --no-audit --no-fund @discord/embedded-app-sdk@2.5.0
VITE_ALLOWED_ORIGINS=$ORIGIN VITE_R2_CARDS_BASE=$IMG npx vite build --base="$BASE"
node --experimental-strip-types --no-warnings scripts/split-scripts.ts dist/data
VITE_DISCORD_CLIENT_ID=$ID VITE_ENGINE=${BASE}embed VITE_IMG=$IMG npx vite build discord-test --config discord-test/vite.config.js
cp -R discord-test/dist/. dist/
# only who may frame it changes: the cache lines stay, or the load time would be wrong
sed "s#frame-ancestors .*#frame-ancestors $ANCESTORS#" public/_headers > dist/_headers
grep frame-ancestors dist/_headers | tail -1

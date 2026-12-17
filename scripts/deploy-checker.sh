#!/bin/sh
# Builds the checker on its own and uploads it to Cloudflare Pages. Nothing
# else in the repo goes anywhere: no spec form, no server, no database.
#   nvm use && npx wrangler@4.175.0 login     (once, in your own browser)
#   sh scripts/deploy-checker.sh
set -eu
cd "$(dirname "$0")/../app"

major=$(node -p 'process.versions.node.split(".")[0]')
minor=$(node -p 'process.versions.node.split(".")[1]')
if [ "$major" -lt 22 ] || { [ "$major" -eq 22 ] && [ "$minor" -lt 19 ]; }; then
  echo "Wrangler needs Node 22.19 or later and this shell has $(node -v). Run 'nvm use' in the repo first." >&2
  exit 1
fi

# The live page's two switches come from scripts/checker-live.env, so a plain
# redeploy keeps whatever is live. A value set on the command line wins.
cmd_offer=${SHOW_OFFER-}; cmd_index=${SEARCH_INDEXING-}
. ../scripts/checker-live.env
SHOW_OFFER=${cmd_offer:-$SHOW_OFFER}; SEARCH_INDEXING=${cmd_index:-$SEARCH_INDEXING}
VITE_SHOW_OFFER=$SHOW_OFFER npm run -s build:checker

if [ "${SEARCH_INDEXING:-0}" != "1" ]; then
  printf 'User-agent: *\nDisallow: /\n' > dist-checker/robots.txt
  # Add the noindex header to the rule that covers every page.
  awk '{ print } /^\/\*$/ { print "  X-Robots-Tag: noindex" }' dist-checker/_headers > dist-checker/_headers.tmp
  mv dist-checker/_headers.tmp dist-checker/_headers
fi
echo "Offer on the page: ${SHOW_OFFER:-0}. Search indexing: ${SEARCH_INDEXING:-0}."
# wrangler.toml names the project and the folder; --branch main makes it the live site.
npx --yes wrangler@4.175.0 pages deploy --branch main --commit-dirty=true

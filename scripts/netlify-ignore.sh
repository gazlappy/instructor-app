#!/usr/bin/env bash
# Netlify "ignore" check: exit 0 skips the build, exit 1 runs it.
# Both sites (instructor app and pupil site) build from this repo, and every
# deploy costs credits, so each skips changes that can't affect it.

[ -z "$CACHED_COMMIT_REF" ] && exit 1
[ "$CACHED_COMMIT_REF" = "$COMMIT_REF" ] && exit 1

changed=$(git diff --name-only "$CACHED_COMMIT_REF" "$COMMIT_REF") || exit 1
[ -z "$changed" ] && exit 0

if [ "$APP_VARIANT" = "pupil" ]; then
  relevant='^(src/(pupil-app|lib|components|constants|hooks)/|src/db/types\.ts$|assets/|public/|package(-lock)?\.json$|app\.(json|config\.js)$|netlify\.toml$|tsconfig\.json$|babel\.config\.js$|metro\.config\.js$|scripts/netlify-ignore\.sh$)'
else
  irrelevant='^(src/pupil-app/|supabase/|.*\.md$|\.claude/|\.vscode/)'
  echo "$changed" | grep -Eqv "$irrelevant" && exit 1
  exit 0
fi

echo "$changed" | grep -Eq "$relevant" && exit 1
exit 0

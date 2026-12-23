#!/usr/bin/env bash
# Builds the version that is in this folder and switches the site to it. If it does not build or does not start,
# the site goes back to the images it ran before. How to use it: docs/deploy.md, "Upgrade"
set -euo pipefail
cd "$(dirname "$0")/.."
IMAGES=(too-many-cooks too-many-cooks-caddy)
SITE=(app caddy egress)

# The site has to run. Whatever else the setup has, such as a tunnel to another machine, starts after it and does not decide.
START=(docker compose up -d --force-recreate --wait --wait-timeout 120 "${SITE[@]}")

back() {
  trap - ERR
  echo "The new version does not work. Going back to the images from before." >&2
  docker compose logs --tail 20 app caddy >&2 || true
  for image in "${IMAGES[@]}"; do docker tag "$image:before" "$image:latest"; done
  "${START[@]}"
  docker compose up -d
  echo "The site runs the version from before. This folder still has the new one." >&2
  exit 1
}

for image in "${IMAGES[@]}"; do docker tag "$image:latest" "$image:before"; done
trap back ERR
docker compose build --pull
"${START[@]}"
sleep 5 # Something that stops right after its start is not running any more by then.
[[ "$(docker compose ps --status running --services "${SITE[@]}" | sort | xargs)" == "${SITE[*]}" ]]
trap - ERR
docker compose up -d
docker compose ps
echo "The site runs the new version."

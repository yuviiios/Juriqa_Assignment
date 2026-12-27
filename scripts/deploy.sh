set -euo pipefail
: "${HOST:?Missing deployment host}" "${KEY:?Missing SSH key}" "${KNOWN_HOSTS:?Missing host key}"
[[ "$RELEASE" =~ ^ghcr.io/[a-z0-9._/-]+:[a-f0-9]{40}$ ]]
umask 077
mkdir -p ~/.ssh
printf '%s\n' "$KEY" > ~/.ssh/id_ed25519
printf '%s\n' "$KNOWN_HOSTS" > ~/.ssh/known_hosts
scp -o StrictHostKeyChecking=yes docker-compose.yml "$HOST:juriqa/compose.next.yml"
ssh -o StrictHostKeyChecking=yes "$HOST" "cd juriqa && bash -s -- '$RELEASE'" <<'REMOTE'
set -euo pipefail
export FRONTEND_IMAGE="$1-frontend" BACKEND_IMAGE="$1-backend"
docker compose -f compose.next.yml pull
docker compose -f compose.next.yml up --no-build --wait --wait-timeout 180
curl --retry 8 --retry-connrefused --fail --silent http://127.0.0.1:3000/api/health
mv compose.next.yml docker-compose.yml
printf '%s\n' "$1" > release
REMOTE

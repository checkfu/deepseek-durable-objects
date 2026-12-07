#!/usr/bin/env bash
set -euo pipefail

: "${WORKER_NAME:?Set WORKER_NAME to the example Worker you deployed.}"
: "${WORKER_URL:?Set WORKER_URL to the Worker origin.}"
: "${SESSION_TOKEN:?Set SESSION_TOKEN for that Worker.}"
if [[ "$WORKER_URL" != https://* ]]; then
  echo 'Use the deployed Worker HTTPS origin.' >&2
  exit 1
fi
if [[ ! "$SESSION_TOKEN" =~ ^[a-zA-Z0-9._~-]+$ ]]; then
  echo 'Use an alphanumeric or URL-safe session token.' >&2
  exit 1
fi

session="demo-$(node -p 'crypto.randomUUID()')"
url="${WORKER_URL%/}/$session"
call() {
  printf 'header = "Authorization: Bearer %s"\n' "$SESSION_TOKEN" |
    curl --disable --silent --show-error --fail-with-body --config - "$@"
}

call -X POST --data 'Use the refund tool to record $42 for order 8841.' "$url/turns/first" >/dev/null
paused=$(call --max-time 180 "$url/turns/first")
approval=$(printf '%s' "$paused" | node -e '
  const r = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  if (r.reason !== "awaiting_approval" || r.approvals.length !== 1) process.exit(1);
  console.log(encodeURIComponent(r.approvals[0].approvalId));
')
call "$url/stats" | node -e '
  const r = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  if (r.modelRequests !== 1) process.exit(1);
  console.log("Awaiting approval after one model request.");
'

npx --no-install wrangler deploy --name "$WORKER_NAME"
receipt=$(call -X POST --header 'Content-Type: application/json' --data '{"approved":true}' "$url/approvals/$approval")
operation=$(printf '%s' "$receipt" | node -e '
  const r = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  console.log(encodeURIComponent(r.operationId));
')
call --max-time 180 "$url/turns/$operation" | node -e '
  const r = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  if (r.status !== "done") process.exit(1);
  console.log(r.text);
'
call "$url/stats" | node -e '
  const r = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  if (r.modelRequests !== 2) process.exit(1);
  console.log("Completed after two model requests.");
'

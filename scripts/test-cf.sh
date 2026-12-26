#!/bin/sh
# Same browser tests as test-all.sh, but on Cloudflare's own runtime (workerd). LOCAL database only, port 3000 free.
set -e
npm run -s db:local; npm run -s db:seed-demo; INITIAL_PASSWORD=local-test-pass npm run -s user:create -- "Test Admin" admin@test.local admin >/dev/null
npm run -s cf:build >/tmp/hub-cf-build.log 2>&1 || { tail -30 /tmp/hub-cf-build.log; exit 1; }
node scripts/cf-preview.ts >/tmp/hub-cf.log 2>&1 & PID=$!
trap 'kill $PID' EXIT
n=0; until curl -sf -o /dev/null localhost:3000/offline; do sleep .5; n=$((n+1)); [ $n -lt 80 ] || { tail /tmp/hub-cf.log; exit 1; }; done
npm run -s test:e2e

#!/bin/sh
# Rebuilds the LOCAL database, then runs every test. Needs .env.local pointing at localhost and port 3000 free.
set -e
npm run -s db:local; npm run -s db:seed-demo; INITIAL_PASSWORD=local-test-pass npm run -s user:create -- "Test Admin" admin@test.local admin >/dev/null
npm run -s build >/dev/null
node node_modules/next/dist/bin/next start >/tmp/hub-test.log 2>&1 & PID=$!
trap 'kill $PID' EXIT
until curl -sf -o /dev/null localhost:3000/offline; do sleep .3; done
npm run -s test:db; npm run -s test:e2e

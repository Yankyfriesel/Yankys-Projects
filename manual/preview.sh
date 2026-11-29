#!/bin/sh
# The permanent preview: http://localhost:3210
# A private copy with made-up data, never the live system. The tests never touch it, what is
# added here stays, and code changes appear by themselves.
#
# Sign in with:
#   Email:    manager@example.com
#   Password: preview1234
cd "$(dirname "$0")/.."
export PATH="/c/Program Files/nodejs:$PATH"
export NEXT_DIST_DIR=.next-preview E2E_RELAXED_RATE_LIMIT=1
export PGLITE_DIR="$(pwd)/data/preview-pglite" DATABASE_URL=
export APP_URL=http://localhost:3210 PORT=3210
export AUTH_SECRET=preview-only-secret-not-used-anywhere-else-0123456789
export GOOGLE_CLIENT_ID= GOOGLE_CLIENT_SECRET= PRIORITY_MODE=fake
export ANTHROPIC_API_KEY=practice-key ANTHROPIC_BASE_URL=http://127.0.0.1:3199
# If the practice data is ever reset, the same sign-in still works.
export PREVIEW_READY_ACCOUNT=1
export SEED_OWNER_EMAIL=manager@example.com SEED_OWNER_PASSWORD=preview1234 SEED_OWNER_NAME="Dana Cohen"
exec pnpm exec next dev --port 3210

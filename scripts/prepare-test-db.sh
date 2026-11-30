#!/usr/bin/env bash
# Dựng lại DB test `qlsx_test` từ bản sao nguyên vẹn của `qlsx` (Postgres local, cổng 5433) rồi áp
# migration mới nhất. Chỉ ghi vào `qlsx_test`; `qlsx` chỉ được đọc.
set -euo pipefail

cd "$(dirname "$0")/.."

CONTAINER=qlsx-local-postgres
SOURCE_DB=qlsx
TEST_DB=qlsx_test

TEST_DATABASE_URL=$(grep '^DATABASE_URL=' .env.test | cut -d= -f2-)
if [[ "$TEST_DATABASE_URL" != *"@localhost:5433/$TEST_DB" ]]; then
  echo "Từ chối chạy: .env.test phải trỏ tới localhost:5433/$TEST_DB, hiện là $TEST_DATABASE_URL" >&2
  exit 1
fi

docker exec "$CONTAINER" psql -U qlsx -d postgres -c "DROP DATABASE IF EXISTS $TEST_DB WITH (FORCE)"
docker exec "$CONTAINER" createdb -U qlsx "$TEST_DB"
docker exec "$CONTAINER" bash -c "pg_dump -U qlsx $SOURCE_DB | psql -q -U qlsx -d $TEST_DB" > /dev/null

NODE_ENV=test pnpm db:migrate

#!/usr/bin/env bash
# Applies the migrations and runs the SQL tests on a throwaway database in a plain Postgres
# (15+), using a stub of Supabase's auth schema. For the real thing, use `supabase db reset`
# and `psql "$DB_URL" -f supabase/tests/rls_test.sql`.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
db="${TEST_DB:-mahjong8_test}"
psql_cmd=(psql -v ON_ERROR_STOP=1 -q -X)
"${psql_cmd[@]}" -d postgres -c "drop database if exists $db" -c "create database $db"
"${psql_cmd[@]}" -d "$db" -f "$here/supabase_stub.sql"
for f in "$here"/../migrations/*.sql; do
  echo "migrate $(basename "$f")"
  "${psql_cmd[@]}" -d "$db" -f "$f"
done
"${psql_cmd[@]}" -d "$db" -f "$here/../seed.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/rls_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/friends_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/analytics_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/analytics_v2_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/house_players_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/showcase_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/ratings_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/tournament_chat_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/house_profiles_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/house_friends_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/invites_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/abuse_limits_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/memberships_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/coach_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/faan_stats_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/table_events_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/ad_funnel_test.sql"
"${psql_cmd[@]}" -d "$db" -f "$here/status_monitor_test.sql"

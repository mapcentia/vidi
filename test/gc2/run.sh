#!/usr/bin/env bash
#
# Runs the API and puppeteer tests against a real, clean GC2 instead of the fake one.
#
# It starts the throw-away test environment of geocloud2 (docker/test in that repo) with the web server
# published on a local port, fills it with the user and the layers the tests use (seed.js), runs the tests
# with a Vidi that is pointed at it (test/setup.js), and removes the containers again.
#
#   test/gc2/run.sh                                   API and puppeteer tests
#   test/gc2/run.sh test/puppeteer/smoke.test.js      only the given test files
#   test/gc2/run.sh --keep                            leave the containers running afterwards
#
# Needs Docker, a checkout of geocloud2 with app/vendor installed, the images its test environment uses
# (see docker/test/README.md there) and a built Vidi (npm run build).
#
# Settings (environment variables):
#   GC2_DIR                  the geocloud2 checkout, default ../geocloud2 next to this repo
#   VIDI_TEST_REAL_GC2_PORT  local port of the GC2 web server, default 8098
#   GC2_TEST_PROJECT_VIDI    name of the compose project, default vidigc2test
#
# Exit status: 0 when the tests passed, 1 when a test failed, 2 when the environment could not be started.

set -uo pipefail

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
    sed -n '3,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    exit 0
fi

main() {

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(cd "$here/../.." && pwd)
gc2_dir=${GC2_DIR:-$root/../geocloud2}
project=${GC2_TEST_PROJECT_VIDI:-vidigc2test}
port=${VIDI_TEST_REAL_GC2_PORT:-8098}
gc2_url="http://127.0.0.1:$port"
keep=0

if [ "${1:-}" = "--keep" ]; then
    keep=1
    shift
fi

if [ ! -f "$gc2_dir/docker/test/docker-compose.yml" ]; then
    echo "ERROR: no test environment of geocloud2 in $gc2_dir (set GC2_DIR to the checkout)" >&2
    exit 2
fi
if [ ! -f "$root/public/js/bundle.js" ]; then
    echo "ERROR: Vidi is not built. Run \"npm run build\" first." >&2
    exit 2
fi

# Passwords that exist for this run only. GC2 wants a capital letter, a digit and some length for a user.
GC2_TEST_PG_PASSWORD=$(head -c 18 /dev/urandom | od -An -tx1 | tr -d ' \n')
export GC2_TEST_PG_PASSWORD
export VIDI_TEST_REAL_GC2_PORT=$port
user_password="Vidi$(head -c 9 /dev/urandom | od -An -tx1 | tr -d ' \n')9"

compose() { docker compose -p "$project" -f "$gc2_dir/docker/test/docker-compose.yml" -f "$here/docker-compose.yml" "$@"; }
in_gc2() { compose exec -T -w /var/www/geocloud2/app gc2 "$@"; }

cleanup() {
    if [ "$keep" = 1 ]; then
        echo
        echo "Containers left running (project $project), GC2 is on $gc2_url"
        echo "The password of the user mydb is $user_password"
        echo "Remove them with:"
        echo "  GC2_TEST_PG_PASSWORD=x docker compose -p $project -f $gc2_dir/docker/test/docker-compose.yml -f $here/docker-compose.yml down -v"
        return
    fi
    echo
    echo "== Removing the containers"
    compose down -v --remove-orphans >/dev/null 2>&1 || echo "WARNING: could not remove project $project"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

fail_env() {
    echo "ERROR: $1" >&2
    compose logs --tail 40 >&2 || true
    exit 2
}

echo "== Starting a clean GC2 (project $project)"
# Leftovers of an interrupted run
compose down -v --remove-orphans >/dev/null 2>&1
compose up -d --wait postgres redis opensearch || fail_env "PostgreSQL, Redis or OpenSearch did not start"

# The same as docker/test/run.sh of geocloud2 does: MapServer goes through PgBouncer and needs
# transaction pooling
compose exec -T postgres sh -c "sed -i 's/^pool_mode = .*/pool_mode = transaction/' /etc/pgbouncer/pgbouncer.ini && pkill -HUP pgbouncer" \
    || fail_env "could not switch PgBouncer to transaction pooling"

compose up -d gc2 || fail_env "the GC2 container did not start"

echo "== Waiting for the web server"
for i in $(seq 1 60); do
    if curl -s -o /dev/null "$gc2_url/"; then break; fi
    [ "$i" = 60 ] && fail_env "the web server did not answer on $gc2_url"
    sleep 1
done

echo "== Applying migrations"
in_gc2 php migration/run.php >/dev/null || fail_env "migrations failed"

echo "== Creating the user mydb and the test layers"
node "$here/seed.js" "$gc2_url" "$user_password" || fail_env "could not create the test data"

echo
echo "== Running the tests"
export VIDI_TEST_GC2_URL=$gc2_url
export VIDI_TEST_PASSWORD=$user_password
cd "$root" || exit 2
status=0
if [ $# -gt 0 ]; then
    npx mocha test/setup.js test/puppeteer/bootstrap.js -t 100000 "$@" || status=1
else
    npx mocha test/setup.js -t 100000 --recursive test/api || status=1
    npx mocha test/setup.js test/puppeteer/bootstrap.js -t 100000 --recursive test/puppeteer || status=1
fi

echo
if [ $status = 0 ]; then
    echo "== All tests passed"
else
    echo "== FAILED"
fi
exit $status
}

main "$@"

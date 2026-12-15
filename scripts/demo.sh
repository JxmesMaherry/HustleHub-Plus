#!/bin/sh
set -eu

if [ "$#" -gt 1 ]; then
  printf 'Usage: %s [--seed | --stop]\n' "$0" >&2
  exit 2
fi

mode=${1:-}
case "$mode" in
  ''|--seed|--stop) ;;
  -h|--help)
    printf 'Usage: %s [--seed | --stop]\n' "$0"
    printf 'Start the Docker demo. Use --seed for demo accounts and gigs, or --stop to stop it.\n'
    exit 0
    ;;
  *)
    printf 'Usage: %s [--seed | --stop]\n' "$0" >&2
    exit 2
    ;;
esac

cd "$(dirname "$0")/.."

demo_compose() {
  docker compose --env-file /dev/null -p hustlehub-demo -f compose.yaml -f compose.demo.yaml "$@"
}

if [ "$mode" = "--stop" ]; then
  demo_compose down
  exit 0
fi

demo_compose up --build -d --wait --wait-timeout 180

if [ "$mode" = "--seed" ]; then
  demo_compose exec -T api node < scripts/demo/seed.cjs
fi

printf '\nHustleHub+ demo is ready at http://localhost:5180\n'
printf 'Stop it with ./scripts/demo.sh --stop\n'

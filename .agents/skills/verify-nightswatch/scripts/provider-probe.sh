#!/bin/sh
# Create isolated, fail-closed CLI doubles. Never log prompts or credentials.
set -eu
dir=${1:?Pass a new probe directory}
mkdir "$dir"
for provider in agy claude codex; do
  cat > "$dir/$provider" <<'PROBE'
#!/bin/sh
set -eu
cd "$(dirname "$0")"
provider=$(basename "$0")
case "$*" in
  --version) echo '1.0.0' ;;
  'login status') echo 'Logged in using probe' ;;
  'auth status') echo '{"loggedIn":true}' ;;
  models) echo 'gemini-4-hydrogen' ;;
  *)
    printf '%s %s\n' "$(date -u +%FT%TZ)" "$provider" >> calls.log
    echo 'Verification probe stopped provider invocation' >&2
    exit 1 ;;
esac
PROBE
  chmod +x "$dir/$provider"
done
touch "$dir/calls.log"

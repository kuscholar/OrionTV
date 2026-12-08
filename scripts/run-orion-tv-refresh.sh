#!/bin/zsh
set -euo pipefail
# Keep the already-authorized app's macOS identity unchanged. open -W reports
# launch success, not the build result, so propagate the runner's own status.
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
started_at="$(date -u '+%s')"
/usr/bin/open -W -g -a "${HOME}/Applications/Orion TV Refresh.app"
python3 - "$started_at" "${HOME}/Library/OrionTV/daily-build" <<'PY'
import datetime
import pathlib
import plistlib
import sys

started_at = int(sys.argv[1])
state = pathlib.Path(sys.argv[2])
try:
    status = plistlib.loads((state / 'logs/last-run.plist').read_bytes())
    timestamp = datetime.datetime.fromisoformat(status['timestamp'].replace('Z', '+00:00')).timestamp()
    if timestamp >= started_at:
        code = int(status['exitCode'])
        print(f"OrionTV refresh: {status['result']}, phase={status['phase']}, exit={code}")
        sys.exit(code if 0 <= code <= 255 else 1)
    # A completed scheduled refresh deliberately produces no new run status.
    success_date = (state / 'last-success-date').read_text().strip()
    success = plistlib.loads((state / 'logs/last-success.plist').read_bytes())
    if success_date == datetime.date.today().isoformat() and success['result'] == 'succeeded':
        print('OrionTV refresh already succeeded today; skipped')
        sys.exit(0)
except (OSError, ValueError, KeyError, TypeError, plistlib.InvalidFileException) as error:
    print(f'OrionTV refresh has no valid result: {error}', file=sys.stderr)
print('OrionTV launcher exited without a new refresh result; inspect launcher.log', file=sys.stderr)
sys.exit(78)
PY

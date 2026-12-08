"""Check the real scheduler guards and profile rollback without touching Xcode."""
import datetime
import os
from pathlib import Path
import plistlib
import subprocess
import tempfile
import sys
import unittest

SCRIPT = Path(__file__).with_name('refresh-orion-tv.sh')
SOURCE = SCRIPT.read_text()
STORAGE_STUB = r'''diskutil() {
  print '<?xml version="1.0"?><plist version="1.0"><dict><key>VolumeUUID</key><string>580CADCD-33F5-4D78-9530-2287615873CA</string></dict></plist>'
}
''' 


class RefreshTests(unittest.TestCase):
    def run_script(self, state, **env):
        return subprocess.run(['/bin/zsh', '-c', STORAGE_STUB + 'source "$1"', 'test', str(SCRIPT)], env={**os.environ,
            'ORIONTV_STATE_DIR': str(state), **env}, capture_output=True, text=True)

    def test_daily_success_skips_even_with_forced_renewal(self):
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp)
            (state / 'last-success-date').write_text(datetime.date.today().isoformat())
            result = self.run_script(state, ORIONTV_SCHEDULED='1', ORIONTV_FORCE_PROFILE_REFRESH='1')
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('already succeeded', (state / 'logs/refresh-orion-tv.log').read_text())
            self.assertFalse((state / 'refresh.lock').exists())
            self.assertFalse((state / 'logs/last-run.plist').exists())

    def test_active_or_incomplete_lock_prevents_second_run(self):
        for pid in ('', str(os.getpid())):
            with self.subTest(pid=pid), tempfile.TemporaryDirectory() as temp:
                state = Path(temp)
                lock = state / 'refresh.lock'
                lock.mkdir()
                if pid:
                    (lock / 'pid').write_text(pid)
                result = self.run_script(state, ORIONTV_SCHEDULED='0')
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertTrue(lock.exists())
                self.assertIn('lock is held', (state / 'logs/refresh-orion-tv.log').read_text())

    def test_next_day_entry_resolves_checkout_and_records_failed_runs(self):
        # Exercise the actual entry point from an unrelated working directory.
        # Only signing tools and git are stubbed; no Apple account is contacted.
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            project = root / 'checkout'
            scripts = project / 'scripts'
            scripts.mkdir(parents=True)
            runner = scripts / SCRIPT.name
            runner.write_text(SOURCE)
            state = root / 'state'
            state.mkdir()
            yesterday = (datetime.date.today() - datetime.timedelta(days=1)).isoformat()
            (state / 'last-success-date').write_text(yesterday)
            code = STORAGE_STUB + r'''date() {
  if [[ "$1" == '+%H%M' ]]; then print 1200; else command date "$@"; fi
}
xcodebuild() { return 0; }
codesign() { return 0; }
git() {
  if [[ "$PWD" != "$EXPECTED_PROJECT" ]]; then
    print -u2 "Wrong checkout: $PWD"; return 128
  fi
  case "$1" in
    branch) print master ;;
    remote) print https://github.com/kuscholar/OrionTV.git ;;
    status) print ' M synthetic-local-edit' ;;
    *) return 99 ;;
  esac
}
source "$1"
'''
            result = subprocess.run(['/bin/zsh', '-c', code, 'test', str(runner)],
                cwd=root, capture_output=True, text=True,
                env={**os.environ, 'EXPECTED_PROJECT': str(project),
                     'ORIONTV_STATE_DIR': str(state), 'ORIONTV_SCHEDULED': '1'})
            log = (state / 'logs/refresh-orion-tv.log').read_text()
            self.assertNotIn('Wrong checkout', log)
            self.assertEqual(result.returncode, 1, result.stderr + log)
            status = plistlib.loads((state / 'logs/last-run.plist').read_bytes())
            self.assertEqual(status['result'], 'failed')
            self.assertEqual(status['exitCode'], 1)
            self.assertEqual(status['phase'], 'update-source')
            self.assertIn('Tracked files have local edits', status['reason'])
            self.assertFalse((state / 'refresh.lock').exists())
            self.assertEqual((state / 'last-success-date').read_text(), yesterday)

    def test_profile_requires_today_and_at_least_six_days(self):
        function = SOURCE.split('profile_is_fresh() {', 1)[1].split('\nfresh_profile_available()', 1)[0]
        now = int(datetime.datetime.now().timestamp())
        for created, remaining, expected in ((now, 6*86400, 0), (now, 6*86400-1, 1), (now-86400, 7*86400, 1)):
            with self.subTest(created=created, remaining=remaining):
                result = subprocess.run(['/bin/zsh', '-c',
                    'MIN_PROFILE_VALIDITY_SECONDS=$((6*86400)); profile_is_fresh() {' + function +
                    f'\nprofile_is_fresh {now+remaining} {created} {now}'])
                self.assertEqual(result.returncode, expected)

    def test_failed_build_restores_profile_and_records_failure(self):
        functions = SOURCE.split('write_status() {', 1)[1].split('\ntrap cleanup EXIT', 1)[0]
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp)
            backup = state / 'backup'
            backup.mkdir()
            (backup / 'original.mobileprovision').write_text('retained original')
            code = '''set -euo pipefail
STATE_DIR="$1"; STATUS_FILE="$1/last-run.plist"; LOG_FILE="$1/log"
LOCK_DIR="$1/lock"; mkdir "$LOCK_DIR"
profile_backup_dir="$1/backup"; profiles_dir="$1/profiles"
profile_refresh_pending=1; build_succeeded=0; build_pid=""; watchdog_pid=""
phase="build"; failure_reason="test failure"; profile_expiration=""; profile_creation=""
ACTIVE_SIGNING_KEYCHAIN=""; source_revision="test-revision"
timestamp() { date; }
write_status() {''' + functions + '\ntrap cleanup EXIT\nexit 7\n'
            result = subprocess.run(['/bin/zsh', '-c', code, 'test', str(state)], capture_output=True, text=True)
            self.assertEqual(result.returncode, 7, result.stderr)
            self.assertEqual((state / 'profiles/original.mobileprovision').read_text(), 'retained original')
            status = plistlib.loads((state / 'last-run.plist').read_bytes())
            self.assertEqual((status['result'], status['exitCode'], status['phase']), ('failed', 7, 'build'))
            self.assertFalse((state / 'lock').exists())
            self.assertFalse((state / 'last-success-date').exists())

    def test_missing_external_volume_stops_before_writes(self):
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp) / 'absent'
            result = subprocess.run(['/bin/zsh', '-c',
                'diskutil() { return 1; }; source "$1"', 'test', str(SCRIPT)],
                capture_output=True, text=True,
                env={**os.environ, 'ORIONTV_STATE_DIR': str(state)})
            self.assertEqual(result.returncode, 78)
            self.assertFalse(state.exists())

    def test_background_provisioning_never_opens_xcode_documents(self):
        # Execute the production build invocation with harmless CLI stubs.
        # A provisioning failure must stay headless and retain a nonzero exit.
        import re
        self.assertIsNone(re.search(r'(?m)^[ \t]*(?:/usr/bin/)?open[ \t]', SOURCE))
        start = SOURCE.index('echo "[$(timestamp)] Connecting to Living Room tv"')
        end = SOURCE.index('build_pid=$!', start)
        invocation = SOURCE[start:end]
        with tempfile.TemporaryDirectory() as temp:
            log = Path(temp) / 'build.log'
            code = r'''timestamp() { print test; }
xcrun() { return 0; }
open() { print -u2 'Unexpected GUI launch'; exit 99; }
xcodebuild() { printf '%s\n' "$@"; return 42; }
PROJECT_DIR=/fixture; SCHEME=OrionTV; CONFIGURATION=Release
XCODE_DEVICE_ID=fixture; COREDEVICE_ID=fixture; DERIVED_DATA=/fixture
SIGNING_TEAM=fixture; ACTIVE_SIGNING_KEYCHAIN=/fixture; BUILD_LOG="$1"
''' + invocation + '\nwait "$!"\n'
            result = subprocess.run(['/bin/zsh', '-c', code, 'test', str(log)],
                capture_output=True, text=True)
            self.assertEqual(result.returncode, 42, result.stderr)
            args = log.read_text().splitlines()
            self.assertIn('-allowProvisioningUpdates', args)
            self.assertIn('CODE_SIGN_STYLE=Automatic', args)
            self.assertIn('-workspace', args)
            self.assertIn('generic/platform=tvOS', args)
            self.assertNotIn('Unexpected GUI launch', result.stderr)

    def test_denied_build_storage_fails_explicitly_without_gui_fallback(self):
        start = SOURCE.index('phase="build-storage"')
        end = SOURCE.index('echo "[$(timestamp)] Connecting', start)
        code = r'''DERIVED_DATA=/fixture/builds; failure_reason=""
mkdir() { return 1; }
trap 'code=$?; print -r -- "$failure_reason"; exit "$code"' EXIT
''' + SOURCE[start:end]
        result = subprocess.run(['/bin/zsh', '-c', code], capture_output=True, text=True)
        self.assertEqual(result.returncode, 78)
        self.assertIn('macOS denied the background task access', result.stdout)

    def test_xcode_update_does_not_block_usable_sdk_or_accept_new_license(self):
        start = SOURCE.index('check_xcode_prerequisites() {')
        end = SOURCE.index('\nif ! check_xcode_prerequisites;', start)
        function = SOURCE[start:end]
        for mode, expected in [('ready', 0), ('pending', 0), ('license', 1), ('sdk', 1)]:
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as temp:
                code = r'''mode="$1"; sdk="$2"; failure_reason=""
timestamp() { print test; }
xcodebuild() {
  case "$1" in
    -checkFirstLaunchStatus) [[ "$mode" == ready ]] ;;
    -license) [[ "$mode" != license ]] ;;
    *) print -u2 'Unexpected installer invocation'; return 99 ;;
  esac
}
xcrun() { [[ "$mode" != sdk ]] || return 1; print -r -- "$sdk"; }
''' + function + '\ncheck_xcode_prerequisites\n'
                result = subprocess.run(['/bin/zsh', '-c', code, 'test', mode, temp],
                    capture_output=True, text=True)
                self.assertEqual(result.returncode, expected, result.stderr)
                self.assertNotIn('Unexpected installer invocation', result.stderr)

    def test_launcher_propagates_failure_and_detects_same_day_skip(self):
        wrapper = SCRIPT.with_name('run-orion-tv-refresh.sh').read_text()
        code = wrapper.split("<<'PY'\n", 1)[1].rsplit('\nPY', 1)[0]
        now = datetime.datetime.now(datetime.timezone.utc)
        for outcome in ['failed', 'succeeded', 'skip', 'missing']:
            with self.subTest(outcome=outcome), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                (root / 'logs').mkdir()
                stamp = now if outcome != 'skip' else now - datetime.timedelta(hours=1)
                if outcome != 'missing':
                    status = {'timestamp': stamp.isoformat(), 'result': 'failed' if outcome == 'failed' else 'succeeded',
                              'phase': 'build', 'exitCode': 65 if outcome == 'failed' else 0}
                    (root / 'logs/last-run.plist').write_bytes(plistlib.dumps(status))
                    (root / 'logs/last-success.plist').write_bytes(plistlib.dumps(status))
                    (root / 'last-success-date').write_text(datetime.date.today().isoformat())
                result = subprocess.run([sys.executable, '-c', code, str(int(now.timestamp())), str(root)],
                                        capture_output=True, text=True)
                self.assertEqual(result.returncode, {'failed': 65, 'succeeded': 0, 'skip': 0, 'missing': 78}[outcome],
                                 result.stderr)

    def test_schedule_forces_renewal_and_retries(self):
        agent = plistlib.loads(SCRIPT.with_name('com.kusch.refresh-orion-tv.plist').read_bytes())
        self.assertEqual(agent['StartCalendarInterval'], [{'Hour':h,'Minute':30} for h in (10,14,18)])
        self.assertEqual(agent['EnvironmentVariables']['ORIONTV_FORCE_PROFILE_REFRESH'], '1')
        self.assertEqual(agent['EnvironmentVariables']['ORIONTV_SCHEDULED'], '1')
        self.assertTrue(agent['RunAtLoad'])
        self.assertEqual(agent['StartInterval'], 3600)


if __name__ == '__main__':
    unittest.main()

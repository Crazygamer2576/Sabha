#!/usr/bin/env python3
"""Mock-ADB regression: the preflight never installs/uninstalls or reads app data."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "android-readonly-preflight.py"


class PreflightTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.log = self.root / "adb.log"
        self.apk = self.root / "candidate.apk"
        self.apk.write_bytes(b"mock apk bytes")
        self.baseline = self.root / "baseline.apk"
        self.baseline.write_bytes(b"mock old APK bytes")
        self.tool("adb", '''#!/usr/bin/env python3
import os,sys,pathlib
args=sys.argv[1:]
with open(os.environ['FAKE_ADB_LOG'],'a') as out: out.write(' '.join(args)+'\\n')
if args==['devices']:
 print('List of devices attached')
 print('test-serial\\t'+os.environ.get('FAKE_DEVICE_STATE','device'))
elif args==['-s','test-serial','shell','pm','path','app.sabha.personal']:
 print('package:/data/app/~~test/app.sabha.personal-abcd/base.apk')
elif len(args)==5 and args[:3]==['-s','test-serial','pull']:
 pathlib.Path(args[4]).write_bytes(b'mock installed APK bytes')
else: sys.exit(9)
''')
        self.tool("aapt", '''#!/usr/bin/env python3
import os,sys
installed='installed-base.apk' in sys.argv[-1] or 'baseline.apk' in sys.argv[-1]
code=os.environ.get('FAKE_INSTALLED_CODE','5') if installed else '6'
print("package: name='app.sabha.personal' versionCode='"+code+"' versionName='1.5-test'")
''')
        self.tool("apksigner", '''#!/usr/bin/env python3
import os,sys
installed='installed-base.apk' in sys.argv[-1] or 'baseline.apk' in sys.argv[-1]
fingerprint=os.environ.get('FAKE_INSTALLED_CERT','a'*64) if installed else 'a'*64
print('Signer #1 certificate SHA-256 digest: '+fingerprint)
''')

    def tool(self, name, content):
        path = self.root / name
        path.write_text(content)
        path.chmod(0o755)

    def run_preflight(self, *args, **environment):
        env = dict(os.environ, PATH=f"{self.root}:{os.environ['PATH']}",
                   FAKE_ADB_LOG=str(self.log), TMPDIR=str(self.root))
        env.pop("ANDROID_HOME", None)
        env.pop("ANDROID_SDK_ROOT", None)
        env.update(environment)
        return subprocess.run([sys.executable, str(SCRIPT), *args],
                              capture_output=True, text=True, env=env)

    def assert_read_only(self):
        if self.log.exists():
            calls = self.log.read_text().splitlines()
            self.assertFalse(any(' install' in call or ' uninstall' in call or ' clear' in call
                                 or ' /data/data' in call for call in calls), calls)
        self.assertEqual(list(self.root.glob('sabha-readonly-apk-*')), [])

    def test_candidate_only_makes_no_device_request_and_no_install_claim(self):
        result = self.run_preflight('--candidate', str(self.apk))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('Installed app identity and data retention remain UNKNOWN', result.stdout)
        self.assertFalse(self.log.exists())

    def test_offline_test_pair_never_claims_phone_install_or_calls_adb(self):
        result = self.run_preflight('--baseline-apk', str(self.baseline),
                                    '--candidate', str(self.apk))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("NOT owner's phone", result.stdout)
        self.assertIn("owner's installed phone remains UNKNOWN", result.stdout)
        self.assertFalse(self.log.exists())

    def test_offline_pair_rejects_wrong_cert_or_rollback_and_cannot_mix_device(self):
        mismatch = self.run_preflight('--baseline-apk', str(self.baseline),
                                      '--candidate', str(self.apk), FAKE_INSTALLED_CERT='b'*64)
        self.assertEqual(mismatch.returncode, 2)
        self.assertIn('Certificate mismatch: STOP', mismatch.stderr)
        rollback = self.run_preflight('--baseline-apk', str(self.baseline),
                                      '--candidate', str(self.apk), FAKE_INSTALLED_CODE='7')
        self.assertEqual(rollback.returncode, 2)
        self.assertIn('Candidate is not newer: STOP', rollback.stderr)
        invalid = self.run_preflight('--baseline-apk', str(self.baseline), '--device',
                                     '--candidate', str(self.apk))
        self.assertNotEqual(invalid.returncode, 0)
        self.assertFalse(self.log.exists())

    def test_matching_device_is_still_not_installation_approval(self):
        result = self.run_preflight('--device', '--candidate', str(self.apk))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('NOT installation approval', result.stdout)
        self.assert_read_only()

    def test_mismatched_signer_and_downgrade_block_without_install(self):
        mismatch = self.run_preflight('--device', '--candidate', str(self.apk),
                                      FAKE_INSTALLED_CERT='b'*64)
        self.assertEqual(mismatch.returncode, 2)
        self.assertIn('Certificate mismatch: STOP', mismatch.stderr)
        rollback = self.run_preflight('--device', '--candidate', str(self.apk),
                                      FAKE_INSTALLED_CODE='7')
        self.assertEqual(rollback.returncode, 2)
        self.assertIn('Candidate is not newer: STOP', rollback.stderr)
        self.assert_read_only()

    def test_unauthorized_device_blocks_without_pull(self):
        result = self.run_preflight('--device', FAKE_DEVICE_STATE='unauthorized')
        self.assertEqual(result.returncode, 2)
        self.assertNotIn(' pull ', self.log.read_text())
        self.assert_read_only()


if __name__ == '__main__':
    unittest.main()

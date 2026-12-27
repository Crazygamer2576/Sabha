#!/usr/bin/env python3
"""Read-only Android identity check. Never installs, uninstalls or reads app data.

Candidate only: python3 scripts/android-readonly-preflight.py --candidate FILE.apk
With an owner-approved USB-debugging session:
  python3 scripts/android-readonly-preflight.py --device --candidate FILE.apk
Requires Android SDK platform-tools/build-tools; set ANDROID_HOME or put adb,
aapt and apksigner on PATH. The installed base APK is copied only into a private
temporary directory, never retained. Its *code* is not the user's app storage.
"""
import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

PACKAGE = "app.sabha.personal"
FINGERPRINT = re.compile(r"^Signer #\d+ certificate SHA-256 digest: ([0-9a-fA-F]{64})$", re.M)
PACKAGE_LINE = re.compile(
    r"^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']*)'", re.M
)


def sdk_tool(name):
    found = shutil.which(name)
    if found:
        return found
    root = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    if root:
        sdk = Path(root)
        if name == "adb":
            candidate = sdk / "platform-tools" / "adb"
            if candidate.is_file():
                return str(candidate)
        else:
            for folder in sorted((sdk / "build-tools").glob("*"), reverse=True):
                candidate = folder / name
                if candidate.is_file():
                    return str(candidate)
    raise ValueError(f"Android SDK tool {name} was not found; set ANDROID_HOME.")


def run(*args, timeout=30):
    try:
        result = subprocess.run(args, check=False, capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise ValueError(f"Could not run {Path(args[0]).name} safely.") from error
    if result.returncode:
        raise ValueError(f"{Path(args[0]).name} failed; no installation was attempted.")
    return result.stdout


def inspect(apk, aapt, signer):
    if not apk.is_file() or not apk.stat().st_size:
        raise ValueError("APK is absent or empty.")
    package = PACKAGE_LINE.search(run(aapt, "dump", "badging", str(apk)))
    if not package:
        raise ValueError("Could not read the APK package/version.")
    fingerprints = FINGERPRINT.findall(run(signer, "verify", "--print-certs", str(apk)))
    if len(fingerprints) != 1:
        raise ValueError("Expected exactly one verified APK signer.")
    return (package.group(1), int(package.group(2)), package.group(3), fingerprints[0].lower())


def installed_apk(adb, destination):
    devices = run(adb, "devices").splitlines()
    connected = [line.split("\t", 1) for line in devices if "\t" in line]
    if len(connected) != 1 or connected[0][1].strip() != "device":
        raise ValueError("Connect exactly one authorized Android device; no phone was changed.")
    serial = connected[0][0]
    paths = run(adb, "-s", serial, "shell", "pm", "path", PACKAGE).splitlines()
    base = [line.removeprefix("package:") for line in paths
            if line.startswith("package:") and line.endswith("/base.apk")]
    if len(base) != 1 or not base[0].startswith(("/data/app/", "/mnt/expand/")):
        raise ValueError("Installed Sabha base APK was not found safely; no phone was changed.")
    # Pulling the publicly installable base APK does not access /data/data or
    # private app storage. TemporaryDirectory removes it even after a mismatch.
    run(adb, "-s", serial, "pull", base[0], str(destination), timeout=90)
    return destination


def describe(label, item):
    print(f"{label}: package={item[0]} versionCode={item[1]} versionName={item[2]}")
    print(f"{label} signing certificate SHA-256: {item[3]}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device", action="store_true", help="Read the installed APK from exactly one authorized phone (no installation).")
    parser.add_argument("--baseline-apk", type=Path, help="Offline TEST rehearsal with an older local APK. This is NOT the owner's installed phone.")
    parser.add_argument("--candidate", type=Path, help="Examine a locally built APK; compare to the phone only with --device.")
    args = parser.parse_args()
    if not args.device and not args.candidate:
        parser.error("use --candidate and/or --device")
    if args.device and args.baseline_apk:
        parser.error("choose --device OR --baseline-apk, never both")
    if args.baseline_apk and not args.candidate:
        parser.error("--baseline-apk requires --candidate")
    print("READ-ONLY PREFLIGHT. No adb install, uninstall, data clear, or update feed.")
    try:
        aapt, signer = sdk_tool("aapt"), sdk_tool("apksigner")
        candidate = inspect(args.candidate, aapt, signer) if args.candidate else None
        if candidate:
            describe("Candidate", candidate)
            if candidate[0] != PACKAGE:
                raise ValueError("Candidate package is not Sabha; STOP.")
        if not args.device and not args.baseline_apk:
            print("Candidate inspected only. Installed app identity and data retention remain UNKNOWN.")
            return 0
        if args.baseline_apk:
            current = inspect(args.baseline_apk, aapt, signer)
            describe("Baseline TEST APK (NOT owner's phone)", current)
        else:
            adb = sdk_tool("adb")
            with tempfile.TemporaryDirectory(prefix="sabha-readonly-apk-") as folder:
                current = inspect(installed_apk(adb, Path(folder) / "installed-base.apk"), aapt, signer)
            describe("Installed", current)
        if current[0] != PACKAGE:
            raise ValueError("Baseline/installed package is not Sabha; STOP.")
        if not candidate:
            print("Installed app inspected only. No candidate or in-place verdict.")
            return 0
        if current[3] != candidate[3]:
            raise ValueError("Certificate mismatch: STOP. Do not uninstall or clear data.")
        if candidate[1] <= current[1]:
            raise ValueError("Candidate is not newer: STOP. Do not reinstall/downgrade.")
        if args.baseline_apk:
            print("TEST pair package/certificate/increasing version match, but the owner's installed phone remains UNKNOWN.")
            print("No real install, signed-feed transfer, draft retention, or Android consent was tested.")
        else:
            print("Package, certificate and increasing version code match. NOT installation approval:")
            print("a controlled signed-feed/consent test and verified data retention are still required.")
        return 0
    except ValueError as error:
        print(f"BLOCKED: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())

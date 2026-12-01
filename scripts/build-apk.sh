#!/usr/bin/env bash
# A standalone release APK, built on this machine (no Expo account needed).
# It is signed with the template's debug key: fine to install, not for a store.
#
#   npm run apk                        for real phones (arm)
#   ARCHS=arm64-v8a npm run apk        smaller and quicker
#
# Needs JDK 17 (JAVA_HOME) and the Android SDK (ANDROID_HOME).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
if [ -z "${JAVA_HOME:-}" ] && command -v /usr/libexec/java_home >/dev/null; then
  export JAVA_HOME="$(/usr/libexec/java_home -v 17)"
fi
cd "$ROOT"
npx expo prebuild --platform android --no-install
(cd android && NODE_ENV=production ./gradlew assembleRelease \
  "-PreactNativeArchitectures=${ARCHS:-arm64-v8a,armeabi-v7a}")
mkdir -p dist
cp android/app/build/outputs/apk/release/app-release.apk dist/track.apk
ls -lh dist/track.apk

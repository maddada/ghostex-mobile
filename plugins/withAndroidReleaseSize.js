/**
 * CDXC:Release 2026-10-15 DECISION: the released APK was 229 MB. The user chose,
 * on top of shipping arm64-v8a only (GHOSTEX_ANDROID_ABIS in
 * .github/workflows/release-gpui-android.yml), to compress the native libraries
 * in the APK and to turn on R8 code shrinking for release builds. Resource
 * shrinking stays off: it would save under 1 MB (all of res/ is 1.3 MB) and
 * React Native resolves some resources by name at run time, which the shrinker
 * cannot see.
 *
 * Compressed libraries are unpacked by Android at install, so the installed app
 * takes about the uncompressed library size on top of the APK; that trades a
 * smaller download for a slightly slower install.
 *
 * CDXC:Release 2026-10-22 DECISION: the user chose to drop BouncyCastle's Picnic
 * tables (lowmcL1/L3/L5.bin.properties, 1.2 MB in the APK). Only a Picnic signature
 * reads them; sshj and the replaced "BC" provider never ask for Picnic.
 *
 * CDXC:RemotePairing 2026-12-03 DECISION: User (Q5948, "Do it"): Android's Scan the code reads QR
 * codes with zxing-cpp instead of ML Kit, about 2.3 MB smaller (libbarhopper_v3.so and ML Kit's barcode
 * models out, libzxingcpp_android.so in). `expo.camera.barcode-scanner-enabled=false` makes expo-camera's
 * ML Kit, Play services code scanner and CameraX ML Kit libraries compile-only, and our expo-camera patch
 * (patches/expo-camera@58.0.10.patch, analyzers/ZxingQrAnalyzer.kt) then links zxing-cpp and reads
 * QR codes with it. zxing-cpp rather than ZXing's Java core (0.7 MB smaller still): the Java reader
 * missed small codes ML Kit reads (the emulator's camera; 40 of 73 camera-like test frames against
 * zxing-cpp's 53), and the user asked that it scan at least as well as before. Set here rather than with expo-camera's `barcodeScannerEnabled` option, which also
 * writes the Podfile property and drops a pod from the iPhone app; iOS keeps Apple's scanner as is.
 * Expo links expo-camera as a prebuilt AAR from its bundled Maven repo, whose POM brings ML Kit back and
 * which holds no patch, so package.json's `expo.autolinking.android.buildFromSource` builds it from the
 * patched source; neither the property nor the patch does anything without that.
 *
 * The keep rules for the libraries our own module links (sshj, BouncyCastle,
 * the gomobile bridge) are consumer rules of that module
 * (modules/ghostex-native/android/proguard-rules.pro). React Native, Expo modules and Play
 * services ship their own consumer rules; this plugin adds only the app-level
 * rules for libraries whose rules are not wired as consumer files.
 *
 * CDXC:Release 2026-12-26 WHY: `localeFilters` keeps only the 11 languages the app offers
 * (`src/i18n/index.ts`: en, id, ru, zh-CN, ja, fr, de, pt-BR, es, pl, tr) plus Android's legacy
 * `in` (Indonesian) and base `pt`/`zh` library fallbacks, stripping 76 unused AndroidX/Material
 * locale tables and their global-string-pool entries from `resources.arsc` (~0.67 MiB on v14.2.0).
 * `libzstd-kmp.so` is deliberately NOT excluded: `expo-updates`'s `CompressionInterceptor`
 * advertises `Accept-Encoding: zstd, br, gzip` on OTA requests to `ota.ghostex.dev` (Cloudflare)
 * and decodes `zstd` responses via `libzstd-kmp.so` (bsdiff itself lives in `libexpo-updates.so`).
 */
const { withAppBuildGradle, withDangerousMod, withGradleProperties } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * Android resource locale filters matching `LANGUAGES` in `src/i18n/index.ts` (11 languages),
 * including Android's legacy `in` code for Indonesian and base `zh`/`pt` fallbacks used by
 * AndroidX and Material resource tables.
 */
const ANDROID_LOCALE_FILTERS = [
  'en',
  'in',
  'id',
  'ru',
  'zh',
  'zh-rCN',
  'ja',
  'fr',
  'de',
  'pt',
  'pt-rBR',
  'es',
  'pl',
  'tr',
];

const LOCALE_FILTERS_BEGIN = '        // BEGIN plugins/withAndroidReleaseSize.js localeFilters';
const LOCALE_FILTERS_END = '        // END plugins/withAndroidReleaseSize.js localeFilters';
const LOCALE_FILTERS_BLOCK = `${LOCALE_FILTERS_BEGIN}
        localeFilters.addAll([${ANDROID_LOCALE_FILTERS.map((code) => `'${code}'`).join(', ')}])
${LOCALE_FILTERS_END}`;

const RELEASE_GRADLE_PROPERTIES = {
  'android.enableMinifyInReleaseBuilds': 'true',
  'android.enableShrinkResourcesInReleaseBuilds': 'false',
  'expo.useLegacyPackaging': 'true',
  'android.packagingOptions.excludes': '/org/bouncycastle/pqc/crypto/picnic/**',
  'expo.camera.barcode-scanner-enabled': 'false',
};

/**
 * CDXC:RemotePairing 2026-12-03 WHY: The ML Kit registrar rule added for issue #394 (2026-11-02:
 * `-keep class * implements com.google.firebase.components.ComponentRegistrar { void <init>(); }`)
 * is gone with ML Kit (Q5948). Firebase Cloud Messaging, the one Firebase user left, resolves
 * firebase-components 19.0.0, which ships that same rule as a consumer rule.
 *
 * CDXC:RemotePairing 2026-12-03 WHY: With the scanner property off, expo-camera's classes still name
 * ML Kit's (compiled against it, compile-only) and expo-camera ships no rule for that, so R8 stops on
 * the missing classes. Every such path first asks `CameraUtils.isMLKitBarcodeScannerAvailable()`, a
 * `Class.forName` that finds nothing in this APK, so they never run; R8 only has to not stop.
 */
const RULES_BEGIN = '# BEGIN plugins/withAndroidReleaseSize.js';
const RULES_END = '# END plugins/withAndroidReleaseSize.js';
const APP_RULES = `${RULES_BEGIN}
# react-native-worklets ships its keep rules but does not wire them as consumer
# rules (same lines as node_modules/react-native-worklets/android/proguard-rules.pro).
-keep class com.swmansion.worklets.** { *; }
-keep class com.facebook.react.fabric.** { *; }
# expo-camera without ML Kit (expo.camera.barcode-scanner-enabled=false): its unreachable ML Kit paths.
-dontwarn com.google.mlkit.vision.barcode.**
-dontwarn com.google.mlkit.vision.codescanner.**
-dontwarn com.google.mlkit.vision.common.**
${RULES_END}
`;

function withReleaseGradleProperties(config) {
  return withGradleProperties(config, (cfg) => {
    for (const [key, value] of Object.entries(RELEASE_GRADLE_PROPERTIES)) {
      const existing = cfg.modResults.find((item) => item.type === 'property' && item.key === key);
      if (existing) {
        existing.value = value;
      } else {
        cfg.modResults.push({ type: 'property', key, value });
      }
    }
    return cfg;
  });
}

/** Writes this plugin's rules block into `file`, replacing the block a previous run wrote. */
function writeAppProguardRules(file) {
  const contents = fs.readFileSync(file, 'utf8');
  const begin = contents.indexOf(RULES_BEGIN);
  const end = contents.indexOf(RULES_END);
  const base = begin === -1 ? contents : contents.slice(0, begin) + contents.slice(end + RULES_END.length + 1);
  fs.writeFileSync(file, `${base.trimEnd()}\n\n${APP_RULES}`);
}

/** Inserts this plugin's `localeFilters` block into `androidResources { ... }` in `app/build.gradle`, idempotently. */
function writeAndroidLocaleFilters(contents) {
  const begin = contents.indexOf(LOCALE_FILTERS_BEGIN);
  const end = contents.indexOf(LOCALE_FILTERS_END);
  let base = contents;
  if (begin !== -1 && end !== -1) {
    const lineStart = base.lastIndexOf('\n', begin);
    const removeFrom = lineStart === -1 ? begin : lineStart;
    const afterEnd = end + LOCALE_FILTERS_END.length;
    base = base.slice(0, removeFrom) + base.slice(afterEnd);
  }
  const match = /^[ \t]*androidResources\s*\{/m.exec(base);
  if (!match) {
    throw new Error('withAndroidReleaseSize did not find androidResources { in app/build.gradle');
  }
  const insertAt = match.index + match[0].length;
  return `${base.slice(0, insertAt)}\n${LOCALE_FILTERS_BLOCK}${base.slice(insertAt)}`;
}

function withAndroidLocaleFilters(config) {
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') {
      throw new Error('withAndroidReleaseSize requires a Groovy app/build.gradle');
    }
    cfg.modResults.contents = writeAndroidLocaleFilters(cfg.modResults.contents);
    return cfg;
  });
}

function withAppProguardRules(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      writeAppProguardRules(path.join(cfg.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro'));
      return cfg;
    },
  ]);
}

module.exports = function withAndroidReleaseSize(config) {
  return withAppProguardRules(withAndroidLocaleFilters(withReleaseGradleProperties(config)));
};
module.exports.writeAppProguardRules = writeAppProguardRules;
module.exports.writeAndroidLocaleFilters = writeAndroidLocaleFilters;
module.exports.ANDROID_LOCALE_FILTERS = ANDROID_LOCALE_FILTERS;

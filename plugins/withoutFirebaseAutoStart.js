// Firebase's messaging library (it comes with expo-notifications) makes a push token at the app's first launch, by
// itself: it registers the phone with Google before anyone turned notifications on. This switches that start off.
// The app still gets its token when it asks for one (src/notifications/pushToken.ts), which it does only once the
// person turned notifications on.
//
// CDXC:Notifications 2026-12-24 WHY: seen on Android 15 with 14.1.0: a token existed 25 seconds after the first
// launch, with nothing tapped and no notification permission. JavaScript cannot prevent it, because the library
// starts before any of it runs.
const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

module.exports = function withoutFirebaseAutoStart(config) {
  return withAndroidManifest(config, (cfg) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults);
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(
      application,
      'firebase_messaging_auto_init_enabled',
      'false',
    );
    return cfg;
  });
};

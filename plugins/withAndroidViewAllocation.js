const { withMainApplication } = require('expo/config-plugins');

// RN 0.88 can lose a preallocated view when a row changes while mounting
// (facebook/react-native#60018). Revisit when upgrading past #60019.
// Mirror GenerateEntryPointTask's startup order. The normal loadReactNative
// installs its own provider, so calling override before or after it is too late
// or installs two providers. Use the single-load entry point instead.
const startup = `    com.facebook.soloader.SoLoader.init(this, com.facebook.react.soloader.OpenSourceMergedSoMapping)
    val defaults = when (DefaultNewArchitectureEntryPoint.releaseLevel) {
      ReleaseLevel.STABLE -> ReactNativeFeatureFlagsOverrides_RNOSS_Stable_Android()
      ReleaseLevel.CANARY -> ReactNativeFeatureFlagsOverrides_RNOSS_Canary_Android()
      ReleaseLevel.EXPERIMENTAL -> ReactNativeFeatureFlagsOverrides_RNOSS_Experimental_Android()
    }
    @Suppress("INVISIBLE_MEMBER", "INVISIBLE_REFERENCE")
    DefaultNewArchitectureEntryPoint.loadWithFeatureFlags(
      object : ReactNativeFeatureFlagsProvider by defaults {
        override fun disableViewPreallocationAndroid() = true
      }
    )
    if (BuildConfig.IS_EDGE_TO_EDGE_ENABLED) {
      com.facebook.react.views.view.setEdgeToEdgeFeatureFlagOn()
    }
    if (BuildConfig.APPLICATION_ID.endsWith(".nettest")) {
      check(ReactNativeFeatureFlags.disableViewPreallocationAndroid())
      android.util.Log.i("GhostexFabric", "View preallocation disabled before React host startup")
    }`;

module.exports = function withAndroidViewAllocation(config) {
  return withMainApplication(config, (mod) => {
    const app = mod.modResults;
    if (app.contents.includes(startup)) return mod;
    const loader = 'import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative';
    const call = '    loadReactNative(this)';
    if (
      app.language !== 'kt' ||
      !app.contents.includes(loader) ||
      app.contents.split(call).length !== 2 ||
      app.contents.indexOf(call) > app.contents.indexOf('ApplicationLifecycleDispatcher.onApplicationCreate')
    ) {
      throw new Error('Review Android view allocation against the new React Native startup sequence');
    }
    app.contents = app.contents
      .replace(loader, 'import com.facebook.react.internal.featureflags.*')
      .replace(call, startup);
    return mod;
  });
};

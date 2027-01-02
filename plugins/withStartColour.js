// The colour behind the app's icon while Android starts it (Android 12 and newer): the app's own dark ground, `backgroundColor`
// in app.json, which the window has until the first screen is drawn.
//
// CDXC:Startup 2027-01-01 WHY: filmed on Android 15, with the phone set to dark as well: without this the start was white for
// about a second, then dark. Android takes the colour from the theme's window background, which is a picture here, and
// falls back to white. One colour for phones in light mode too: the app is dark there as well until somebody picks a light
// look or Auto (`sidebarTheme` in src/settings/store.ts), which Android can't know before the app runs.
const { withAndroidStyles } = require('expo/config-plugins');

const ITEM = 'android:windowSplashScreenBackground';

module.exports = function withStartColour(config) {
  const colour = config.backgroundColor;
  if (typeof colour !== 'string') throw new Error('withStartColour: app.json has no backgroundColor');
  return withAndroidStyles(config, (cfg) => {
    const style = cfg.modResults.resources.style?.find(({ $ }) => $.name === 'Theme.App.SplashScreen');
    if (style === undefined) throw new Error('withStartColour: the start theme Theme.App.SplashScreen is missing');
    style.item = (style.item ?? []).filter(({ $ }) => $.name !== ITEM);
    style.item.push({ $: { name: ITEM }, _: colour });
    return cfg;
  });
};

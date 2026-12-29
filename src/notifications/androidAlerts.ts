/**
 * Whether Android has agent alerts: notifications a computer sends this phone when an agent finishes or needs you.
 *
 * CDXC:Notifications 2026-12-29 WHY: these alerts send the phone's push token to Expo and Google, so they stayed off
 * until the Play Store's data safety form said so; Google accepted that form on 2026-12-29. An over-the-air update from
 * main reaches every Android app, the Play one too. Don't just turn it off again: a phone that said yes stays
 * registered with its computers, which keep sending, while the app no longer removes the token or shows the settings.
 * Such an update has to remove the token first.
 */
export const ANDROID_ALERTS_ON: boolean = true;

/**
 * "Ghostex in one minute": the tour of the ideas a new user meets first. Shown once after the first
 * computer is added (`GhostexTourSheet`) and kept in Settings (`TourPage`). The desktop has the same
 * ideas in the same words (apps/desktop/src/app/window/ghostex_tour_modal.rs in the Ghostex repo), except
 * where the phone is not the computer (Chats); keep them together.
 * Kept apart from src/copy.ts so that file stays under the size limit; the same rules apply (no em
 * dashes, the card rule for notices).
 *
 * CDXC:ExplainGhostex 2026-12-08 DECISION:
 * The user picked "Hover text and a one-page tour", then on the tour's page: the tour links only the
 * 3-minute video (Q832) and the phone shows it once after the first computer is added (Q833).
 */

import { localized } from '../i18n';

export const GhostexTourCopy = localized({
  title: 'Ghostex in one minute',
  subtitle: "Five ideas you'll meet on day one.",
  /** The Settings home row's summary. */
  settingsDescription: 'Chats, coordinators, Autopilot, Boosts and Live pages.',
  chatsTitle: 'Chats',
  chatsLine: 'Each agent works in its own chat, on one of your computers. Chats are listed by project.',
  coordinatorsTitle: 'Coordinators',
  coordinatorsLine: "One chat that runs other agents for you and tells you when they're done.",
  autopilotTitle: 'Autopilot',
  autopilotLine: "Approves agents' requests and continues them when they stop. Off until you turn it on.",
  boostsTitle: 'Boosts',
  boostsLine: 'One-click extras for your next message: a Live page, a chart, a browser run. Type * in the chat box.',
  livePagesTitle: 'Live pages',
  livePagesLine: 'Pages agents make to show their work and ask you things. They wait in your Inbox.',
  watch: 'Watch the 3-minute tour',
  done: 'Got it',
});

/** The intro video the computer's setup plays. */
export const GHOSTEX_TOUR_VIDEO_URL = 'https://www.youtube.com/watch?v=QzjFB4J6-8E';

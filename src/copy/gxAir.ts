import { localized } from '../i18n';

/**
 * Gx Air (beta), the much simpler look (src/gxAir/).
 *
 * CDXC:GxAir 2026-12-30 DECISION: User: "for gx air let's just call it "Bots mode" in the ui and call the main mode "Sessions mode"". Code and setting keys keep the old names.
 */
export const GxAirCopy = localized({
  settingHelp:
    'A second, much simpler look for this phone: your bots and projects, and one chat at a time. The same chats and Inbox, and you can switch back at any time. Adds Switch to Bots mode to the ☰ menu.',
  name: 'Bots mode',
  switchToAir: 'Switch to Bots mode',
  switchToMax: 'Switch to Sessions mode',
  menu: 'Settings and more',
  search: 'Search',
  newProject: 'New project',
  inbox: 'Inbox',
  askAnything: 'Ask anything about your projects',
  projects: 'Projects',
  otherProjects: 'Other',
  noProjects: 'No projects yet. Tap + to add one.',
  noProjectsHere: 'No projects yet',
  projectsArchived: 'Its projects are archived',
  archived: 'Archived',
  fold: 'Coordinators and sessions',
  coordinators: 'Coordinators',
  addCoordinator: 'Add a coordinator',
  sessions: 'Sessions',
  showMore: (count: number) => `Show ${count} more`,
  notConnected: (computer: string) => `${computer} is not connected`,
  yesterday: 'Yesterday',
  needsYou: 'needs you',
  new: 'new',
  working: 'working',
  message: 'Message',
  details: 'Details',
  detailsHint: 'Opens the details of this chat',
  helpers: 'Helpers',
  model: 'Model',
  sentMessages: 'Messages you sent',
  moreActions: 'More actions',
} as const);

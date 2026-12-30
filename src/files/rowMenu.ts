/**
 * The project file browser's actions in the design's order. A row's long-press menu (`rowMenu`): a file has
 * Open, Copy Full Path, Reference in Session (only in a browser opened from an agent session), Download and Share…
 * (where the phone can hand a file to the share sheet); a folder has Copy Full Path only. A text preview's header
 * (rendered Markdown and source): Copy Full Path, Reference in Session (again only from an agent
 * session), Download (on the iPhone the share sheet, so Share has no button of its own there) and Reload. Nothing that changes the project.
 */

export type RowAction = 'open' | 'copyPath' | 'addToSessionContext' | 'download' | 'share';

export type PreviewAction = 'copyPath' | 'addToSessionContext' | 'download' | 'reload';

export type ActionOffers = { sessionContext: boolean; share: boolean };

export function rowMenuActions(row: 'file' | 'folder', offers: ActionOffers): RowAction[] {
  if (row === 'folder') return ['copyPath'];
  const actions: RowAction[] = ['open', 'copyPath'];
  if (offers.sessionContext) actions.push('addToSessionContext');
  actions.push('download');
  if (offers.share) actions.push('share');
  return actions;
}

export function previewActions(offers: Pick<ActionOffers, 'sessionContext'>): PreviewAction[] {
  const actions: PreviewAction[] = ['copyPath'];
  if (offers.sessionContext) actions.push('addToSessionContext');
  actions.push('download');
  actions.push('reload');
  return actions;
}

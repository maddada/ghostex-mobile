import type { SidebarMenuCommand } from './sidebar-menus';

/**
 * The menu commands whose row asks "Are you sure?" in its own place (common/confirmInPlace.ts) before it runs; the
 * screens that run them act at once, with no sheet of their own. Make Coordinator asks in ./MakeCoordinatorDialog.tsx.
 */
export function commandConfirmsInPlace(command: SidebarMenuCommand): boolean {
  if (command.type === 'killSession') return true;
  if (command.type !== 'command') return false;
  switch (command.message.type) {
    case 'closeSession':
    case 'closeSessions':
    case 'closeInactiveProjectSessions':
    case 'closeWorkspaceProjectForGroup':
    case 'removeWorkspaceProjectForGroup':
      return true;
    default:
      return false;
  }
}

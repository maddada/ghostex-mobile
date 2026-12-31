import { localized, t } from '../i18n';

/**
 * Starting a coordinator, in the computer's words: the menu row and the hint in the new chat
 * (apps/desktop/src/app/gx_store/unified_new_session.rs `start_new_coordinator_draft`, gx-core
 * `NEW_ORCHESTRATOR_BENEFITS`) and Make Coordinator's dialog (apps/desktop/src/app/window/new_coordinator_modal.rs).
 */
export const CoordinatorStartCopy = localized({
  title: 'Coordinator',
  /** The computer's hint, short enough for the phone's one line under a title. */
  next: 'Pick a model and effort, then tap Send.',
  /** Behind the (i) beside Coordinator in the menu. */
  benefits: () =>
    [
      t('Recommended'),
      t('• The main way Ghostex itself is built'),
      t('• You talk to one agent and the work gets done'),
      t('• It keeps improving as it saves memories about your project'),
      t('• Needs a very good model, e.g. Opus 5.6 at high or xhigh'),
    ].join('\n'),
  /** Coordinator was picked where no agent has a chat. */
  noAgent: 'No agent set up. Add an agent in Settings to start a coordinator.',
  make: 'Make Coordinator',
  makeSays: (session: string) =>
    t(
      '"{session}" keeps its conversation and keeps running: nothing restarts or interrupts it. It gets the coordinator\'s crown now, and its coordinator playbook arrives once its current turn is over.',
    ).replace('{session}', () => session),
  goal: 'Goal (optional)',
  goalExample: 'One line it works toward, e.g. Ship the new checkout by Friday',
  adopt:
    'Sessions it started before are not its threads yet; ask it to adopt them (ghostex coordinator link).',
  newSessionMenuHint: 'Touch and hold for a terminal, a coordinator and the other agents',
});

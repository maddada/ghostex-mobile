/**
 * The new-chat agent fallback's pure rules (no native imports, so it can be checked on its own).
 * Where the computer's defaults come from, and the user's decision behind them: ./agentDefaults.ts.
 */

/** What the phone knows about a computer's agents for the fallback; `null` fields are unknown. */
export type AgentDefaults = {
  /** The computer's default agent (installed), or null when it did not say. */
  defaultAgentId: string | null;
  /** Agents the computer says are not installed, or null when it did not say. */
  missing: readonly string[] | null;
};

export const UNKNOWN_AGENT_DEFAULTS: AgentDefaults = { defaultAgentId: null, missing: null };

/** The agent a computer's fallback puts first after its default one. */
const FALLBACK_FIRST_AGENT_ID = 'claude';

/**
 * The agent a launch falls back to when no remembered pick is offered: the computer's default agent,
 * then Claude, then the others in the computer's order, skipping every agent it says is not installed.
 * Null when every offered agent is known to be missing (the caller opens the agent menu instead).
 */
export function fallbackAgent<T extends { agentId: string }>(agents: readonly T[], defaults: AgentDefaults): T | null {
  const usable = (agent: T): boolean => defaults.missing === null || !defaults.missing.includes(agent.agentId);
  const byId = (agentId: string | null): T | undefined =>
    agentId === null ? undefined : agents.find((agent) => agent.agentId === agentId && usable(agent));
  return byId(defaults.defaultAgentId) ?? byId(FALLBACK_FIRST_AGENT_ID) ?? agents.find(usable) ?? null;
}

/** Whether `agentId` is known to be missing on the computer, so a remembered pick of it is skipped. */
export function knownMissing(agentId: string, defaults: AgentDefaults): boolean {
  return defaults.missing !== null && defaults.missing.includes(agentId);
}

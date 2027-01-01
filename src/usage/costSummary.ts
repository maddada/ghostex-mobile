/**
 * Usage's Cost and Tokens: each computer's own sums (gxserver's `agentAccounts` `usageSummary`, its `totals`) added
 * together for the chosen computers and agents, as the computer's Usage does (apps/desktop/src/app/window/usage_window/
 * data.rs, `build`). Every computer adds up its own records; this only adds computers together, so the phone and the
 * computer show the same numbers. A computer whose answer has no `totals` (Ghostex 12.9.x), or that does not know
 * `usageSummary` at all (older), is "Update Ghostex on <computer>", never added up another way.
 *
 * SEE-ALSO: server/src/accounts/usage_summary.rs (`aggregate`, the `totals` shape), server/src/accounts/usage_prices.rs
 * (`set_override`, the user's own prices)
 */

import { sessionChatRpc } from '../chat/rust/transport';
import type { MachineConnectionTarget } from '../machines/credentials';
import { sentClock } from '../time/clock';

export type UsagePeriod = 1 | 7 | 30 | 90;
export const USAGE_PERIODS: readonly UsagePeriod[] = [1, 7, 30, 90];
export type UsageMetric = 'cost' | 'tokens';
/** An agent's provider id, as a computer sends it ("claude", "codex", "antigravity", "opencode", ...). */
export type UsageAgent = string;

/** An agent Cost and Tokens show, with what its computer says to draw it with. */
export type UsageAgentInfo = {
  id: UsageAgent;
  name: string;
  /** Its line, dot and bar colour on the dark and the light theme; null draws it in the muted ink. */
  color: { dark: string; light: string } | null;
  /** Its logo, as the agent icon ids name it. */
  icon: string;
};

/**
 * What a computer from before 2026-12-05 (which sends only the provider id) is drawn with.
 *
 * CDXC:AgentProviders 2026-12-04 DECISION:
 * User approved Antigravity as a third agent in Usage's Cost and Tokens (Q264 "Computer and phone"), as on the
 * computer (usage_window/data.rs `known_agent`). Limits is unchanged.
 */
const KNOWN_AGENTS: Record<string, Omit<UsageAgentInfo, 'id'>> = {
  claude: { name: 'Claude', color: { dark: '#d97757', light: '#b85a3a' }, icon: 'claude' },
  codex: { name: 'Codex', color: { dark: '#8cbbe8', light: '#285b8c' }, icon: 'codex' },
  antigravity: { name: 'Antigravity', color: { dark: '#5bbf7a', light: '#2f8a4e' }, icon: 'antigravity-cli' },
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** One `totals.agents` entry as an agent, with the name, colours and logo its computer sent (2026-12-05 on). */
function agentFrom(raw: unknown): UsageAgentInfo | null {
  const entry = asRecord(raw);
  const id = entry.provider;
  if (typeof id !== 'string' || id.length === 0) return null;
  const known = KNOWN_AGENTS[id];
  const name =
    typeof entry.name === 'string' && entry.name.trim().length > 0
      ? entry.name
      : (known?.name ?? id.charAt(0).toUpperCase() + id.slice(1));
  const dark = typeof entry.color === 'string' && HEX_COLOR.test(entry.color) ? entry.color : null;
  const light = typeof entry.colorLight === 'string' && HEX_COLOR.test(entry.colorLight) ? entry.colorLight : null;
  const color = dark !== null ? { dark, light: light ?? dark } : (known?.color ?? null);
  const icon = typeof entry.icon === 'string' && entry.icon.length > 0 ? entry.icon : (known?.icon ?? id);
  return { id, name, color, icon };
}

/**
 * Every agent the computers that answered sent, in their own order (each sends its agents in gxserver's order; one
 * only another computer has slots in after the agent before it).
 *
 * CDXC:AgentProviders 2026-12-05 WHY:
 * The agents are not a list in the phone any more: the computers send theirs with names and colours, so an agent
 * gxserver starts counting shows here without a phone update. Phones from before this skip ids they don't know.
 */
export function usageAgents(computers: readonly UsageComputer[]): UsageAgentInfo[] {
  const list: UsageAgentInfo[] = [];
  for (const computer of computers) {
    const figures = computerFigures(computer);
    if (figures === null) continue;
    let after = -1;
    for (const raw of asArray(asRecord(figures.answer.totals).agents)) {
      const agent = agentFrom(raw);
      if (agent === null) continue;
      const at = list.findIndex((known) => known.id === agent.id);
      if (at >= 0) {
        after = at;
      } else {
        list.splice(after + 1, 0, agent);
        after += 1;
      }
    }
  }
  return list;
}

/** A computer reading its records for the first time can take a while; it answers within 25 seconds. */
const SUMMARY_TIMEOUT_MS = 45_000;

/** Tokens by type and their cost at the computer's prices. */
export type Sum = {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  costInput: number;
  costCacheRead: number;
  costCacheWrite: number;
  costOutput: number;
  savings: number;
  unpriced: number;
};

export const emptySum = (): Sum => ({
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  output: 0,
  costInput: 0,
  costCacheRead: 0,
  costCacheWrite: 0,
  costOutput: 0,
  savings: 0,
  unpriced: 0,
});

const SUM_KEYS = Object.keys(emptySum()) as (keyof Sum)[];

function addSum(into: Sum, other: Sum): void {
  for (const key of SUM_KEYS) into[key] += other[key];
}

/** A sum as a computer sends it; a figure left out is zero. */
function sumFrom(value: unknown): Sum {
  const sum = emptySum();
  if (typeof value !== 'object' || value === null) return sum;
  const record = value as Record<string, unknown>;
  for (const key of SUM_KEYS) {
    const n = record[key];
    if (typeof n === 'number' && Number.isFinite(n)) sum[key] = n;
  }
  return sum;
}

export const sumTokens = (sum: Sum): number => sum.input + sum.cacheRead + sum.cacheWrite + sum.output;
export const sumCost = (sum: Sum): number => sum.costInput + sum.costCacheRead + sum.costCacheWrite + sum.costOutput;
export const sumValue = (sum: Sum, metric: UsageMetric): number =>
  metric === 'tokens' ? sumTokens(sum) : sumCost(sum);

/** Cache reads over all input, cache writes included. */
export function cacheHit(sum: Sum): number {
  const input = sum.input + sum.cacheRead + sum.cacheWrite;
  return input > 0 ? sum.cacheRead / input : 0;
}

/** The four types in the computer's order, as [label key, cost, tokens]. */
export function byType(sum: Sum): readonly [TypeKey, number, number][] {
  return [
    ['cacheRead', sum.costCacheRead, sum.cacheRead],
    ['output', sum.costOutput, sum.output],
    ['cacheWrite', sum.costCacheWrite, sum.cacheWrite],
    ['input', sum.costInput, sum.input],
  ];
}
export type TypeKey = 'cacheRead' | 'output' | 'cacheWrite' | 'input';

/** Prices per million tokens, as gxserver writes them. */
export type Price = { input: number; output: number; cacheRead: number; cacheWrite: number };

/** A price as the user typed it: a blank cache price is left out, and the computer then uses the input price. */
export type PriceEntry = Pick<Price, 'input' | 'output'> & Partial<Pick<Price, 'cacheRead' | 'cacheWrite'>>;

/** One computer's answer, as the view keeps it. */
export type ComputerAnswer =
  | { kind: 'loading' }
  | { kind: 'ready'; answer: SummaryAnswer }
  /** Its Ghostex has no Usage, or one that does not add up its own usage (12.9.x). */
  | { kind: 'outdated' }
  | { kind: 'failed'; message: string };

export type SummaryAnswer = Record<string, unknown> & {
  buckets?: unknown;
  resolution?: unknown;
  status?: unknown;
  totals?: unknown;
  prices?: unknown;
};

export type UsageComputer = {
  id: string;
  name: string;
  state: ComputerAnswer;
  /** Its last counted answer for the chosen period (savedAnswers.ts), shown while it is read again. */
  saved: SavedAnswer | null;
};

/** A computer's last counted answer and when it came (epoch ms). */
export type SavedAnswer = { at: number; answer: SummaryAnswer };

/** Where a computer is, as the Computers card shows it. */
export type ComputerPhase = 'reading' | 'counted' | 'outdated' | 'failed';

export function computerPhase(computer: UsageComputer): ComputerPhase {
  const state = computer.state;
  if (state.kind === 'loading') return 'reading';
  if (state.kind === 'ready') return state.answer.status === 'scanning' ? 'reading' : 'counted';
  return state.kind;
}

/**
 * The answer a computer's figures come from, and whether it is the saved one: its own answer once counted; while it
 * is still being read, the last one saved for this period (if any).
 *
 * CDXC:AgentProviders 2026-12-05 DECISION: User, on the Usage loading look (option C): "show last cached data while
 * loading pls but say it's no latest". A computer still being read adds its last saved figures (a note says they are
 * not the latest); grey placeholders show only when nothing is saved. As on the computer (usage_window/data.rs).
 */
export function computerFigures(computer: UsageComputer): { answer: SummaryAnswer; saved: boolean } | null {
  const phase = computerPhase(computer);
  if (phase === 'counted' && computer.state.kind === 'ready') return { answer: computer.state.answer, saved: false };
  if (phase === 'reading' && computer.saved !== null) return { answer: computer.saved.answer, saved: true };
  return null;
}

/** Asks one computer for its sums of the last `days` days in this phone's time zone. */
export async function readCostSummary(
  machine: MachineConnectionTarget,
  days: UsagePeriod,
  refresh: boolean,
): Promise<ComputerAnswer> {
  const answer = await sessionChatRpc(
    machine,
    'agentAccounts',
    {
      operation: 'usageSummary',
      days,
      // The computer buckets by the asker's day, so every computer's days line up.
      utcOffsetMinutes: -new Date().getTimezoneOffset(),
      refresh,
      rows: false,
    },
    SUMMARY_TIMEOUT_MS,
  );
  if (answer.error !== null) {
    if (answer.error.message.includes('Unknown account operation')) return { kind: 'outdated' };
    return { kind: 'failed', message: answer.error.message };
  }
  const result = answer.result;
  const totals = typeof result === 'object' && result !== null ? (result as { totals?: unknown }).totals : undefined;
  if (typeof totals !== 'object' || totals === null || Array.isArray(totals)) return { kind: 'outdated' };
  return { kind: 'ready', answer: result as SummaryAnswer };
}

/** The computer is still reading its records: ask again shortly. */
export function stillReading(state: ComputerAnswer): boolean {
  return state.kind === 'ready' && (state.answer.status === 'scanning' || state.answer.status === 'refreshing');
}

/**
 * Sets (or with `price` null, removes) the user's own price for `model` on one computer. Only the user may: the
 * computer lets a paired phone do it (`user_only_gate` in server/src/server/accounts_http.rs).
 */
export async function setOwnPrice(
  machine: MachineConnectionTarget,
  model: string,
  price: PriceEntry | null,
): Promise<void> {
  const answer = await sessionChatRpc(
    machine,
    'agentAccounts',
    price === null
      ? { operation: 'usageSetPrice', model, remove: true }
      : { operation: 'usageSetPrice', model, ...price },
    15_000,
  );
  if (answer.error !== null) throw new Error(answer.error.message);
}

export type ModelRow = {
  agent: UsageAgentInfo;
  model: string;
  sum: Sum;
  sessions: number;
  perBucket: Sum[];
  priced: boolean;
};

/** Everything Cost and Tokens draw for the chosen period, computers and agents. */
export type CostView = {
  total: Sum;
  sessions: number;
  buckets: string[];
  hourly: boolean;
  /** Every agent the computers sent (`usageAgents`), counted or not, for the agent filter. */
  catalog: UsageAgentInfo[];
  /** Per chosen agent, in `catalog` order: its sum, its sessions and one sum per bucket. */
  agents: { agent: UsageAgentInfo; sum: Sum; sessions: number; perBucket: Sum[] }[];
  /** Per chosen computer that answered, in the computers' order. */
  computers: { id: string; name: string; sum: Sum }[];
  /** Largest first in the metric. */
  models: ModelRow[];
  /** Newest first; buckets with no usage left out. */
  days: { bucket: string; byAgent: Partial<Record<UsageAgent, Sum>> }[];
  ownPrices: Record<string, Price>;
  listPrices: Record<string, Price>;
  /** A chosen computer still being read adds its saved figures, which are not the latest. */
  includesSaved: boolean;
};

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function asPrice(value: unknown): Price | null {
  const record = asRecord(value);
  const n = (key: string) => (typeof record[key] === 'number' ? (record[key] as number) : 0);
  if (typeof record.input !== 'number' || typeof record.output !== 'number') return null;
  return { input: n('input'), output: n('output'), cacheRead: n('cacheRead'), cacheWrite: n('cacheWrite') };
}

/**
 * Adds up the chosen computers' sums for the chosen agents (`onlyAgent`, or every agent when null). The buckets come
 * from the first answer (every computer is asked with the same days and time zone); each computer's per-bucket sums
 * are placed by its own bucket names.
 */
export function buildCostView(
  computers: readonly UsageComputer[],
  chosenComputers: ReadonlySet<string>,
  onlyAgent: UsageAgent | null,
  metric: UsageMetric,
): CostView {
  const catalog = usageAgents(computers);
  // An agent no computer sends any more (another period, a computer turned off) counts as every agent.
  const only = onlyAgent !== null && catalog.some((agent) => agent.id === onlyAgent) ? onlyAgent : null;
  const chosen = (id: UsageAgent) => only === null || only === id;
  const agentOf = (provider: unknown) => catalog.find((agent) => agent.id === provider) ?? null;
  const ready = computers.flatMap((computer) => {
    const figures = computerFigures(computer);
    return figures === null ? [] : [{ computer, ...figures }];
  });
  // The days come from a fresh answer before a saved one, which may be from an earlier day.
  const first = (ready.find((entry) => !entry.saved) ?? ready[0])?.answer;
  const buckets = asArray(first?.buckets).filter((b): b is string => typeof b === 'string');
  const hourly = first?.resolution === 'hour';
  const index = new Map(buckets.map((bucket, i) => [bucket, i]));
  const slots = buckets.length;
  const blank = () => Array.from({ length: slots }, emptySum);
  const view: CostView = {
    total: emptySum(),
    sessions: 0,
    buckets,
    hourly,
    catalog,
    agents: catalog
      .filter((agent) => chosen(agent.id))
      .map((agent) => ({
        agent,
        sum: emptySum(),
        sessions: 0,
        perBucket: blank(),
      })),
    computers: [],
    models: [],
    days: [],
    ownPrices: {},
    listPrices: {},
    includesSaved: false,
  };
  const models = new Map<string, ModelRow>();
  for (const { computer, answer, saved } of ready) {
    if (!chosenComputers.has(computer.id)) continue;
    if (saved) view.includesSaved = true;
    const totals = asRecord(answer.totals);
    const slotsOf = asArray(answer.buckets).map((b) => (typeof b === 'string' ? index.get(b) : undefined));
    const addBuckets = (into: Sum[], perBucket: unknown) => {
      asArray(perBucket).forEach((sum, i) => {
        const slot = slotsOf[i];
        if (slot !== undefined) addSum(into[slot]!, sumFrom(sum));
      });
    };
    const computerSum = emptySum();
    for (const raw of asArray(totals.agents)) {
      const entry = asRecord(raw);
      const agent = agentOf(entry.provider);
      if (agent === null || !chosen(agent.id)) continue;
      const sum = sumFrom(entry.sum);
      const sessions = typeof entry.sessions === 'number' ? entry.sessions : 0;
      addSum(view.total, sum);
      view.sessions += sessions;
      addSum(computerSum, sum);
      const row = view.agents.find((candidate) => candidate.agent.id === agent.id);
      if (row !== undefined) {
        addSum(row.sum, sum);
        row.sessions += sessions;
        addBuckets(row.perBucket, entry.perBucket);
      }
    }
    for (const raw of asArray(totals.models)) {
      const entry = asRecord(raw);
      const agent = agentOf(entry.provider);
      if (agent === null) continue;
      const name = typeof entry.model === 'string' ? entry.model : 'unknown';
      const list = asPrice(entry.listPrice);
      if (list !== null) view.listPrices[name] = list;
      if (!chosen(agent.id)) continue;
      const key = `${agent.id}\u0000${name}`;
      let row = models.get(key);
      if (row === undefined) {
        row = { agent, model: name, sum: emptySum(), sessions: 0, perBucket: blank(), priced: true };
        models.set(key, row);
      }
      addSum(row.sum, sumFrom(entry.sum));
      row.sessions += typeof entry.sessions === 'number' ? entry.sessions : 0;
      row.priced = row.priced && entry.priced !== false;
      addBuckets(row.perBucket, entry.perBucket);
    }
    for (const [model, price] of Object.entries(asRecord(asRecord(answer.prices).own))) {
      const own = asPrice(price);
      if (own !== null) view.ownPrices[model] = own;
    }
    view.computers.push({ id: computer.id, name: computer.name, sum: computerSum });
  }
  view.models = [...models.values()].sort(
    (a, b) => sumValue(b.sum, metric) - sumValue(a.sum, metric) || sumTokens(b.sum) - sumTokens(a.sum),
  );
  for (let slot = slots - 1; slot >= 0; slot -= 1) {
    const byAgent: Partial<Record<UsageAgent, Sum>> = {};
    for (const row of view.agents) {
      const sum = row.perBucket[slot]!;
      if (sumTokens(sum) > 0) byAgent[row.agent.id] = sum;
    }
    if (Object.keys(byAgent).length > 0) view.days.push({ bucket: buckets[slot]!, byAgent });
  }
  return view;
}

/** "$1,284", "$41.20", "$0.54" or "$0", as the computer writes it. */
export function money(value: number): string {
  if (value >= 1000) return `$${Math.round(value).toLocaleString('en-US')}`;
  if (value >= 100) return `$${Math.round(value)}`;
  if (value > 0) return `$${value.toFixed(2)}`;
  return '$0';
}

/** "2.6B", "96M", "14K", "512". */
export function tokens(value: number): string {
  const [div, unit] = value >= 1e9 ? [1e9, 'B'] : value >= 1e6 ? [1e6, 'M'] : value >= 1e3 ? [1e3, 'K'] : [1, ''];
  if (unit === '') return String(Math.round(value));
  const scaled = value / div;
  return scaled >= 100 ? `${Math.round(scaled)}${unit}` : `${scaled.toFixed(1).replace('.0', '')}${unit}`;
}

export const figure = (value: number, metric: UsageMetric): string =>
  metric === 'tokens' ? tokens(value) : money(value);

/** The share of `part` in `whole` as "63%". */
export function share(part: number, whole: number): string {
  if (whole <= 0) return '0%';
  const percent = (part / whole) * 100;
  return percent > 0 && percent < 1 ? '<1%' : `${Math.round(percent)}%`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Nov 4" for a day bucket, "2:00 PM" for an hour bucket. */
export function bucketLabel(bucket: string): string {
  const hour = bucket.split('T')[1];
  if (hour !== undefined) return sentClock(`${hour}:00`);
  const [, month, day] = bucket.split('-').map(Number);
  if (month === undefined || day === undefined || Number.isNaN(month) || Number.isNaN(day)) return bucket;
  return `${MONTHS[month - 1] ?? ''} ${day}`;
}

// The per-run Claude budget (SPEC §5.7, §5.8): a token cap and a time cap,
// with a share reserved for the auditor. M5 measures real costs and sets the
// defaults; until then these are placeholders.

/** Tokens per run when the caller doesn't set `budget`. */
export const DEFAULT_BUDGET = 1_000_000;
/** Share of the budget reserved for the auditor. */
export const AUDITOR_SHARE = 0.4;
/** Minutes a run may spend on Claude work, well below `timeout-minutes: 90`. */
export const TIME_CAP_MINUTES = 60;
/** Minutes of the time cap kept back for the auditor. */
export const AUDITOR_MINUTES = 20;
/** Per-item estimates until a run has measured some. */
export const DEFAULT_ESTIMATE = { generator: 60_000, auditor: 40_000 };

/** Parse the `budget` input: a positive whole number of tokens. */
export function parseBudget(input) {
	if (input === undefined || input === null || String(input).trim() === '') return DEFAULT_BUDGET;
	const value = Number(String(input).replace(/[_,]/g, ''));
	if (!Number.isInteger(value) || value <= 0) throw Object.assign(new Error('bad budget'), { code: 'bad-budget' });
	return value;
}

/** Per-item cost estimate for a role, from measured usage. */
export function estimate(usage, role) {
	const u = usage?.[role];
	return u && u.items > 0 ? Math.ceil(u.tokens / u.items) : DEFAULT_ESTIMATE[role];
}

/**
 * Split the budget. The auditor's share is reserved, and grows to cover the
 * carried-over pending sources, down to a generator share of zero.
 */
export function planBudget({ budget, carryOvers = 0, usage = {} }) {
	const reserve = Math.min(budget, Math.max(Math.floor(budget * AUDITOR_SHARE), carryOvers * estimate(usage, 'auditor')));
	return { generator: budget - reserve, auditor: reserve };
}

/** A spending meter against a token limit and a deadline. */
export class Meter {
	constructor(limit, deadline = Infinity, now = () => Date.now()) {
		this.limit = limit;
		this.deadline = deadline;
		this.now = now;
		this.spent = 0;
		this.items = 0;
	}

	/** True if `cost` more tokens fit and there is time left. */
	canAfford(cost) {
		return this.spent + cost <= this.limit && this.now() < this.deadline;
	}

	charge(tokens, items = 1) {
		this.spent += Math.max(0, tokens);
		this.items += items;
	}
}

/** Add a run's measured usage to the running totals. */
export function recordUsage(usage = {}, role, meter) {
	if (!meter || meter.items === 0) return usage;
	const before = usage[role] ?? { items: 0, tokens: 0 };
	return { ...usage, [role]: { items: before.items + meter.items, tokens: before.tokens + meter.spent } };
}

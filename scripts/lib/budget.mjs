// The per-run Claude budget (SPEC §5.7, §5.8): a token cap and a time cap,
// with a share reserved for the auditor.
//
// Tokens are counted as input + output + cache creation; cache reads are
// left out (they're cheap, and about ten times the rest). Measured in M5 on
// the real vault (2026-11-30, Sonnet): two batches of three character notes
// took 111k and 105k tokens (36k a note), plus about 1M cache reads each,
// in 23 and 38 turns, 1.5 and 2 minutes. The defaults below follow.

/** Tokens per run when the caller doesn't set `budget`. */
export const DEFAULT_BUDGET = 1_000_000;
/** Share of the budget reserved for the auditor. */
export const AUDITOR_SHARE = 0.4;
/** Minutes a run may spend on Claude work, well below `timeout-minutes: 90`. */
export const TIME_CAP_MINUTES = 60;
/** Minutes of the time cap kept back for the auditor. */
export const AUDITOR_MINUTES = 20;
/** Per-item estimates until a run has measured some (the auditor's is still a guess). */
export const DEFAULT_ESTIMATE = { generator: 40_000, auditor: 40_000 };
/** No estimate goes below this, whatever was measured. */
export const MIN_ESTIMATE = 10_000;

/**
 * Parse the `budget` input: a whole number of tokens. `0` is a run with no
 * Claude at all: it rebuilds pages from the sources already in the state
 * repo (after a hand edit by the review skill, say), and leaves the queue
 * for a later run.
 */
export function parseBudget(input) {
	if (input === undefined || input === null || String(input).trim() === '') return DEFAULT_BUDGET;
	const value = Number(String(input).replace(/[_,]/g, ''));
	if (!Number.isInteger(value) || value < 0) throw Object.assign(new Error('bad budget'), { code: 'bad-budget' });
	return value;
}

/**
 * Per-item cost estimate for a role, from measured usage. Only real Claude
 * runs are measured (`usage.measured`); anything else in `usage` (an M4
 * stub's made-up counts) is ignored.
 */
export function estimate(usage, role) {
	const u = usage?.measured?.[role];
	return u && u.items > 0 ? Math.max(MIN_ESTIMATE, Math.ceil(u.tokens / u.items)) : DEFAULT_ESTIMATE[role];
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
		// What successful calls used: the measurement behind later estimates.
		this.measured = { items: 0, tokens: 0 };
	}

	/** True if `cost` more tokens fit and there is time left. */
	canAfford(cost) {
		return this.spent + cost <= this.limit && this.now() < this.deadline;
	}

	/** Charge tokens; `measured: false` (a failed call) counts against the budget only. */
	charge(tokens, items = 1, { measured = true } = {}) {
		this.spent += Math.max(0, tokens);
		this.items += items;
		if (measured) {
			this.measured.items += items;
			this.measured.tokens += Math.max(0, tokens);
		}
	}
}

/** Add a real Claude run's measured usage to the running totals (`usage.measured`). */
export function recordUsage(usage = {}, role, meter) {
	const measured = usage.measured ?? {};
	const m = meter?.measured ?? (meter ? { items: meter.items, tokens: meter.spent } : null);
	if (!m || m.items === 0) return { measured };
	const before = measured[role] ?? { items: 0, tokens: 0 };
	return { measured: { ...measured, [role]: { items: before.items + m.items, tokens: before.tokens + m.tokens } } };
}

// Turns raw Actor rows into compact n8n rows: picked fields only, no empty
// values, long text cut at a word boundary, long lists cut to their first entries.

export const TEXT_CAP = 400;
export const LIST_CAP = 10;
/** Characters one long-form field (such as transcripts) may use across all rows of a run. */
export const LONG_TEXT_BUDGET = 75_000;
const DEPTH_CAP = 4;

type Row = Record<string, unknown>;

export interface CompactOptions {
	/** Fields to keep, in order. Undefined keeps every field. */
	fields?: string[] | undefined;
	/** Skip all shortening. */
	raw?: boolean;
	/** Character caps for named top-level fields. */
	longText?: Record<string, number>;
}

function isEmpty(value: unknown) {
	return value === null || value === undefined || value === ''
		|| (Array.isArray(value) && value.length === 0)
		|| (typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).length === 0);
}

export function shorten(text: string, cap: number): string {
	if (text.length <= cap) return text;
	const cut = text.slice(0, cap);
	const space = cut.lastIndexOf(' ');
	return `${(space > cap * 0.8 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export function compactRows(rows: Row[], options: CompactOptions): { items: Row[]; truncated: boolean } {
	let truncated = false;
	const squeeze = (value: unknown, cap: number, depth: number): unknown => {
		if (typeof value === 'string') {
			const short = shorten(value, cap);
			if (short !== value) truncated = true;
			return short;
		}
		if (Array.isArray(value)) {
			if (value.length > LIST_CAP) truncated = true;
			return value.slice(0, LIST_CAP).map((entry) => squeeze(entry, cap, depth + 1)).filter((entry) => !isEmpty(entry));
		}
		if (value && typeof value === 'object') {
			if (depth >= DEPTH_CAP) {
				// Too deep to keep as structure: keep a short JSON summary instead.
				truncated = true;
				return shorten(JSON.stringify(value), Math.min(cap, 200));
			}
			const out: Row = {};
			for (const [key, entry] of Object.entries(value)) {
				const small = squeeze(entry, cap, depth + 1);
				if (!isEmpty(small)) out[key] = small;
			}
			return out;
		}
		return value;
	};

	// Long-form fields keep their own cap, shrunk so many rows together stay inside the budget.
	const caps: Record<string, number> = {};
	for (const [key, cap] of Object.entries(options.longText ?? {})) {
		const present = rows.filter((row) => Object.hasOwn(row, key) && !isEmpty(row[key])).length;
		caps[key] = Math.max(TEXT_CAP, Math.min(cap, Math.floor(LONG_TEXT_BUDGET / Math.max(1, present))));
	}
	const items = rows.map((row) => {
		const keys = options.fields ?? Object.keys(row);
		const out: Row = {};
		for (const key of keys) {
			if (!Object.hasOwn(row, key)) continue;
			const value = options.raw ? row[key] : squeeze(row[key], caps[key] ?? TEXT_CAP, 1);
			if (options.raw ? value !== undefined : !isEmpty(value)) out[key] = value;
		}
		return out;
	});
	return { items, truncated };
}

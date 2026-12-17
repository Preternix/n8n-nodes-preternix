// Checks the node fields for one item and builds the native Actor input, the row cap and the
// spend check. Every error says what to change on the node.

import type { INode } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { isBlank, parseList, rowCap, type Args, type ToolSpec } from './catalog';
import { snapshot } from './snapshot';

export const SPEND_CAP = { default: 1, min: 0.01, max: 100 };
export const FIELDS_MAX = 40;
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface PlanRequest {
	/** Curated field values as read from the node. */
	args: Args;
	limit: number;
	maxTotalChargeUsd: number;
	compact: boolean;
	returnAllFields: boolean;
	/** Row fields to return instead of the defaults. */
	fields?: string[];
	extraInput?: unknown;
}

export interface Price {
	free: string;
	business: string;
	freeUsd: number;
}

export interface Plan {
	input: Record<string, unknown>;
	args: Args;
	limit: number;
	maxRows: number;
	/** Fields to fetch and keep; undefined keeps every field. */
	fields?: string[];
	/** Keep values exactly as the Actor wrote them. */
	raw: boolean;
	price: Price;
	worstUsd: number;
}

/** USD per 1,000 results: $0.07, $0.65. */
export const perThousand = (usd: number) => `$${(usd * 1000).toFixed(3).replace(/(\.\d\d)0$/, '$1')}`;

/** A small dollar amount with two significant digits: $0.0007, $0.065. */
export const dollars = (value: number) => `$${value === 0 ? '0' : Number(value.toPrecision(2)).toString()}`;

export function priceOf(tool: ToolSpec): Price {
	const entry = snapshot[tool.actor];
	if (!entry) throw new Error(`${tool.actor} is missing from the price snapshot`);
	return { free: perThousand(entry.freeUsd), business: perThousand(entry.businessUsd), freeUsd: entry.freeUsd };
}

/** Normalizes raw node values into curated arguments: lists split, blanks dropped. */
export function normalizeArgs(tool: ToolSpec, values: Record<string, unknown>): Args {
	const args: Args = {};
	for (const [name, param] of Object.entries(tool.params)) {
		let value = values[name];
		if (value === undefined || value === null) continue;
		if (param.kind === 'list') value = parseList(value);
		else if (typeof value === 'string') value = value.trim();
		if (isBlank(value)) continue;
		args[name] = value;
	}
	return args;
}

/** Splits a Fields option ("title, url") into names. */
export const parseFields = (value: unknown): string[] => parseList(value);

/** Edit distance, for "did you mean" hints. */
function distance(a: string, b: string) {
	const row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		let diagonal = row[0] as number;
		row[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const above = row[j] as number;
			row[j] = Math.min((row[j] as number) + 1, (row[j - 1] as number) + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
			diagonal = above;
		}
	}
	return row[b.length] as number;
}

/** The closest known names to a wrong one: same name in another case, a near spelling, or a containing name. */
export function closest(name: string, known: readonly string[], max = 3): string[] {
	const lower = name.toLowerCase();
	const scored = known.map((candidate) => {
		const other = candidate.toLowerCase();
		const gap = distance(lower, other);
		const score = other === lower ? 0
			: gap <= Math.max(2, Math.floor(lower.length / 4)) ? 1 + gap
				: lower.length >= 4 && (other.includes(lower) || lower.includes(other)) ? 10 : Infinity;
		return { candidate, score };
	});
	const best = Math.min(...scored.map((entry) => entry.score));
	return scored.filter((entry) => entry.score === best && best < Infinity).slice(0, max).map((entry) => entry.candidate);
}

export const didYouMean = (name: string, known: readonly string[]) => {
	const near = closest(name, known);
	return near.length ? ` (did you mean ${near.join(' or ')}?)` : '';
};

export function plan(node: INode, itemIndex: number, tool: ToolSpec, request: PlanRequest): Plan {
	const fail = (message: string) => new NodeOperationError(node, message, { itemIndex });
	const { args } = request;

	for (const [name, value] of Object.entries(args)) {
		const param = tool.params[name];
		if (!param) throw fail(`${tool.title} has no field ${name}.`);
		const label = param.label;
		if (param.kind === 'string' && typeof value !== 'string') throw fail(`${label} must be text.`);
		if (param.kind === 'boolean' && typeof value !== 'boolean') throw fail(`${label} must be true or false.`);
		if (param.kind === 'integer') {
			if (typeof value !== 'number' || !Number.isInteger(value)) throw fail(`${label} must be a whole number.`);
			if (param.minimum !== undefined && value < param.minimum) throw fail(`${label} must be ${param.minimum} or more.`);
			if (param.maximum !== undefined && value > param.maximum) throw fail(`${label} must be ${param.maximum} or less.`);
		}
		if (param.kind === 'choice' && !param.choices?.some(([choice]) => choice === value)) {
			throw fail(`${label} must be one of: ${param.choices?.map(([, choiceLabel]) => choiceLabel).join(', ')}.`);
		}
		if (param.kind === 'list') {
			const entries = value as string[];
			if (param.maxItems !== undefined && entries.length > param.maxItems) {
				throw fail(`${label} takes up to ${param.maxItems} entries per item; this item has ${entries.length}. Split them across items.`);
			}
		}
		if (param.pattern && typeof value === 'string' && !new RegExp(param.pattern).test(value)) {
			throw fail(`${label} "${value.slice(0, 40)}" is not valid: ${param.description}.`);
		}
	}
	for (const name of tool.required ?? []) {
		if (isBlank(args[name])) throw fail(`${tool.title} needs ${tool.params[name]?.label ?? name}.`);
	}
	if (tool.oneOf && tool.oneOf.every((name) => isBlank(args[name]))) {
		const labels = tool.oneOf.map((name) => tool.params[name]?.label ?? name);
		throw fail(`${tool.title} needs at least one of ${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}.`);
	}

	const { limit } = request;
	if (!Number.isInteger(limit) || limit < 1 || limit > tool.limit.max) {
		throw fail(`Max Results must be a whole number from 1 to ${tool.limit.max} for ${tool.title}.`);
	}
	const cap = request.maxTotalChargeUsd;
	if (typeof cap !== 'number' || !Number.isFinite(cap) || cap < SPEND_CAP.min || cap > SPEND_CAP.max) {
		throw fail(`Spend Cap (USD) must be from ${SPEND_CAP.min} to ${SPEND_CAP.max}.`);
	}

	const fields = request.fields?.length ? [...new Set(request.fields)] : undefined;
	if (fields && fields.length > FIELDS_MAX) throw fail(`Fields takes up to ${FIELDS_MAX} names.`);
	const bad = fields?.find((field) => !FIELD_NAME.test(field));
	if (bad !== undefined) throw fail(`Fields entries must be top-level row field names such as title, not "${bad.slice(0, 40)}".`);

	let extraInput: Record<string, unknown> = {};
	const extra = request.extraInput;
	if (typeof extra === 'string' && extra.trim()) {
		try {
			extraInput = JSON.parse(extra) as Record<string, unknown>;
		} catch {
			throw fail('Extra Actor Input must be a JSON object, e.g. {"scrapeContacts": true}.');
		}
	} else if (extra && typeof extra === 'object') {
		extraInput = extra as Record<string, unknown>;
	}
	if (!extraInput || typeof extraInput !== 'object' || Array.isArray(extraInput)) {
		throw fail('Extra Actor Input must be a JSON object, e.g. {"scrapeContacts": true}.');
	}
	const inputFields = snapshot[tool.actor]?.inputFields ?? [];
	const known = new Set(inputFields);
	const unknown = Object.keys(extraInput).filter((key) => !known.has(key));
	if (unknown.length) {
		const open = inputFields.filter((key) => !tool.owns.includes(key));
		throw fail(`Extra Actor Input has fields ${tool.title} does not accept: ${unknown.map((key) => `${key}${didYouMean(key, open)}`).join(', ')}. `
			+ `Accepted fields: ${open.join(', ')}.`);
	}
	const owned = Object.keys(extraInput).filter((key) => tool.owns.includes(key));
	if (owned.length) {
		const labels = Object.values(tool.params).map((param) => param.label).join(', ');
		throw fail(`Extra Actor Input cannot set ${owned.join(', ')}: the node sets ${owned.length > 1 ? 'them' : 'it'} from its own fields (${labels}, Max Results).`);
	}

	const price = priceOf(tool);
	const maxRows = rowCap(args, limit);
	const worstUsd = maxRows * price.freeUsd;
	if (worstUsd > cap + 1e-9) {
		const fits = Math.floor(cap / price.freeUsd);
		const fix = fits >= 1 ? `Set Max Results to ${fits} or less, or raise Spend Cap (USD).` : 'Raise Spend Cap (USD).';
		throw fail(`This run could cost up to ${dollars(worstUsd)} (${maxRows} ${tool.unit} at ${price.free} per 1,000 on the Apify Free plan), above the Spend Cap of $${cap.toFixed(2)}. ${fix}`);
	}

	const raw = request.returnAllFields || !request.compact;
	return {
		input: { ...tool.build(args, limit), ...extraInput },
		args,
		limit,
		maxRows,
		...(request.returnAllFields && !fields ? {} : { fields: fields ?? tool.fields(args) }),
		raw,
		price,
		worstUsd,
	};
}

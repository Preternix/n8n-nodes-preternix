// Runs one Apify Actor and returns its dataset rows. Two modes:
//   fast: one run-sync-get-dataset-items request that waits for the run (max 240 s).
//   long: start the run, long-poll it until it ends, then page through its dataset.
// The HTTP layer is injected so the node uses n8n's authenticated helper and tests use a fake.

import type { INode } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

export const MEMORY_MB = 512;
export const FAST_TIMEOUT_MAX_SECS = 240;
export const CONSOLE_RUNS = 'https://console.apify.com/view/runs';
/** How long one status request asks Apify to hold the connection open (Apify allows up to 60). */
export const POLL_WAIT_SECS = 60;
/** Extra time past the run timeout before the node stops checking on a long run. */
export const POLL_GRACE_SECS = 120;
/** Network or 5xx failures in a row the long-run poll tolerates before it gives up. */
export const POLL_RETRIES = 5;
const PAGE_SIZE = 1000;
const TERMINAL = new Set(['SUCCEEDED', 'FAILED', 'TIMED-OUT', 'ABORTED']);

export type Row = Record<string, unknown>;

export interface ApiRequest {
	method: 'GET' | 'POST';
	/** Path under https://api.apify.com/v2. */
	path: string;
	qs?: Record<string, string | number>;
	body?: unknown;
	timeoutMs: number;
	/** Send even after the workflow is stopped. Only cleanup requests (the run abort) set it. */
	ignoreCancel?: boolean;
}

export interface ApiResponse {
	status: number;
	body: unknown;
	headers: Record<string, unknown>;
}

export type Transport = (request: ApiRequest) => Promise<ApiResponse>;

export interface RunOptions {
	node: INode;
	itemIndex: number;
	transport: Transport;
	mode: 'fast' | 'long';
	maxTotalChargeUsd: number;
	/** Fast mode: run timeout and how long the request waits. */
	timeoutSecs: number;
	/** Long mode: run timeout and how long the node keeps checking. */
	maxWaitSecs: number;
	/** Top-level row fields Apify should return. Undefined returns every field. */
	fields?: string[];
	/** Most rows to return. */
	limit: number;
	signal?: AbortSignal;
	/** The API token, so it can never leak into an error message. */
	token?: string;
	/** Clock, for tests. */
	now?: () => number;
}

export interface RunResult {
	items: Row[];
	/** Rows in the run's dataset, when Apify reports more than were returned. */
	total?: number;
	runId?: string;
	status?: string;
	/** True when a long run stopped early (time limit or abort) and these are the rows it saved. */
	partial?: boolean;
}

const byStatus: Record<number, string> = {
	400: 'Apify rejected the Actor input or run options. Check the node fields and try again.',
	401: 'Apify rejected the API token. Open the Preternix Apify API credential and paste a valid token from Apify Console > Settings > API & Integrations.',
	402: 'Your Apify account cannot cover this run. Check your balance and plan limits in Apify Console.',
	403: 'This Apify token cannot run the Actor. Check the token permissions and your plan.',
	404: 'Apify could not find this Actor. Update n8n-nodes-preternix to the newest version, then try again.',
	408: 'Apify stopped waiting for the run. It may still finish: check Apify Console before retrying. For big batches set Run Mode to Long Run, or use a smaller limit.',
	429: 'Apify rate limited the request. Wait a minute before retrying.',
	504: 'Apify did not finish the run in time. Check Apify Console before retrying, or set Run Mode to Long Run.',
};

const byType: Record<string, string> = {
	'not-enough-usage-to-run-paid-actor': byStatus[402] as string,
	'actor-memory-limit-exceeded': `Your Apify account has no free memory for a ${MEMORY_MB} MB run. Wait for other runs to finish or raise the plan memory limit.`,
	'run-timeout-exceeded': byStatus[408] as string,
};

const fail = (options: RunOptions, message: string, description?: string) => new NodeOperationError(options.node, message, {
	itemIndex: options.itemIndex, ...(description ? { description } : {}),
});

const redact = (text: string, token?: string) => (token ? text.split(token).join('***') : text);

const runLink = (runId: string) => `${CONSOLE_RUNS}/${runId}`;

/** The run a failed fast-mode request names, if any. */
export function failedRun(response: ApiResponse, token?: string): { id: string; status: string } | undefined {
	const body = response.body as { error?: { type?: unknown; message?: unknown } } | undefined;
	const error = body && typeof body === 'object' ? body.error : undefined;
	if (error?.type !== 'run-failed' || typeof error.message !== 'string') return undefined;
	const match = redact(error.message, token).match(/run ID: ([A-Za-z0-9]+), status: ([A-Z-]+)/);
	return match ? { id: match[1] as string, status: match[2] as string } : undefined;
}

/** Turns an Apify error response into a message the user can act on. */
export function describeApiError(response: ApiResponse, options: Pick<RunOptions, 'mode' | 'token'>): string {
	const body = response.body as { error?: { type?: unknown; message?: unknown } } | undefined;
	const error = body && typeof body === 'object' ? body.error : undefined;
	const type = typeof error?.type === 'string' ? error.type : '';
	const message = typeof error?.message === 'string' ? redact(error.message, options.token) : '';
	if (type === 'run-failed') {
		const run = message.match(/run ID: ([A-Za-z0-9]+), status: ([A-Z-]+)/);
		const where = run ? ` with status ${run[2]}. Open ${runLink(run[1] as string)} for its log` : '';
		const hint = run?.[2] === 'TIMED-OUT'
			? ` Use a smaller limit, raise Fast Timeout (max ${FAST_TIMEOUT_MAX_SECS} s), or set Run Mode to Long Run.`
			: ' Check the input, then try again.';
		return `The Actor run did not succeed${where}.${hint}`;
	}
	if (type === 'invalid-input' && message) return `Apify rejected the Actor input: ${message.slice(0, 300)}`;
	if (response.status === 408 && options.mode === 'long') return 'Apify stopped waiting for the request. Check Apify Console before retrying.';
	return byType[type] ?? byStatus[response.status] ?? `Apify returned HTTP ${response.status}. Check Apify Console before retrying.`;
}

/** Sends one request. Network failures become user-facing errors; HTTP errors come back as responses. */
async function send(options: RunOptions, request: ApiRequest, started: number): Promise<ApiResponse> {
	try {
		return await options.transport(request);
	} catch (error) {
		const now = (options.now ?? Date.now)();
		if (options.signal?.aborted) {
			throw fail(options, 'The workflow was stopped before Apify answered. The run may still finish: check Apify Console before starting another.');
		}
		const code = (error as { code?: unknown })?.code;
		if (code === 'ECONNABORTED' || code === 'ETIMEDOUT' || now - started >= request.timeoutMs) {
			throw fail(options, options.mode === 'fast'
				? `No result after ${options.timeoutSecs} s. The run may still finish: check Apify Console before retrying. Use a smaller limit, raise Fast Timeout (max ${FAST_TIMEOUT_MAX_SECS} s), or set Run Mode to Long Run.`
				: 'Apify did not answer in time. Check Apify Console before retrying.');
		}
		throw fail(options, 'Could not reach Apify. Check your connection and Apify Console before retrying.');
	}
}

function rowsFrom(options: RunOptions, body: unknown): Row[] {
	if (!Array.isArray(body)) {
		throw fail(options, typeof body === 'string'
			? 'Apify returned an unreadable dataset. Check the run in Apify Console.'
			: 'Apify returned an unexpected dataset shape. Check the saved rows in Apify Console before retrying.');
	}
	if (body.some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
		throw fail(options, 'Apify returned an unexpected dataset shape. Check the saved rows in Apify Console before retrying.');
	}
	return body as Row[];
}

function totalFrom(headers: Record<string, unknown>, returned: number) {
	const total = Number(headers['x-apify-pagination-total']);
	return Number.isSafeInteger(total) && total > returned ? total : undefined;
}

/** Runs go to the Apify Actor ID, never the Store name, so a username or slug change never breaks a workflow. */
const actorPath = (actorId: string) => `/acts/${encodeURIComponent(actorId)}`;

function runQuery(options: RunOptions, timeoutSecs: number): Record<string, string | number> {
	return {
		build: 'latest',
		memory: MEMORY_MB,
		timeout: timeoutSecs,
		maxTotalChargeUsd: options.maxTotalChargeUsd,
	};
}

async function runFast(actorId: string, input: Record<string, unknown>, options: RunOptions): Promise<RunResult> {
	const started = (options.now ?? Date.now)();
	const response = await send(options, {
		method: 'POST',
		path: `${actorPath(actorId)}/run-sync-get-dataset-items`,
		qs: {
			...runQuery(options, options.timeoutSecs),
			limit: options.limit,
			...(options.fields?.length ? { fields: options.fields.join(',') } : {}),
		},
		body: input,
		timeoutMs: (options.timeoutSecs + 15) * 1000,
	}, started);
	if (response.status < 200 || response.status >= 300) {
		// A run that stopped early (time limit, abort, crash) still billed the rows it saved: return them.
		const run = failedRun(response, options.token);
		const saved = run ? await savedRows(options, run) : undefined;
		if (saved) return saved;
		throw fail(options, describeApiError(response, options), run ? runLink(run.id) : undefined);
	}
	const items = rowsFrom(options, response.body);
	const total = totalFrom(response.headers, items.length);
	return { items, ...(total ? { total } : {}) };
}

async function savedRows(options: RunOptions, run: { id: string; status: string }): Promise<RunResult | undefined> {
	try {
		const response = await options.transport({
			method: 'GET',
			path: `/actor-runs/${run.id}/dataset/items`,
			qs: { format: 'json', limit: options.limit, ...(options.fields?.length ? { fields: options.fields.join(',') } : {}) },
			timeoutMs: 60_000,
		});
		if (response.status < 200 || response.status >= 300 || !Array.isArray(response.body) || response.body.length === 0) return undefined;
		const items = rowsFrom(options, response.body);
		const total = totalFrom(response.headers, items.length);
		return { items, runId: run.id, status: run.status, partial: true, ...(total ? { total } : {}) };
	} catch {
		return undefined;
	}
}

interface Run {
	id: string;
	status: string;
	defaultDatasetId: string;
}

function runFrom(options: RunOptions, body: unknown): Run {
	const data = (body as { data?: Partial<Run> } | undefined)?.data;
	if (!data || typeof data.id !== 'string' || typeof data.status !== 'string' || typeof data.defaultDatasetId !== 'string') {
		throw fail(options, 'Apify returned an unexpected run object. Check Apify Console before retrying.');
	}
	return { id: data.id, status: data.status, defaultDatasetId: data.defaultDatasetId };
}

/** Best effort: stop a run the workflow no longer waits for, so it stops spending. */
async function abortRun(options: RunOptions, runId: string) {
	try {
		const response = await options.transport({ method: 'POST', path: `/actor-runs/${runId}/abort`, timeoutMs: 15_000, ignoreCancel: true });
		return response.status >= 200 && response.status < 300;
	} catch {
		return false;
	}
}

async function readDataset(options: RunOptions, datasetId: string): Promise<{ items: Row[]; total?: number }> {
	const items: Row[] = [];
	let total: number | undefined;
	while (items.length < options.limit) {
		const pageLimit = Math.min(PAGE_SIZE, options.limit - items.length);
		const started = (options.now ?? Date.now)();
		const response = await send(options, {
			method: 'GET',
			path: `/datasets/${datasetId}/items`,
			qs: {
				format: 'json',
				offset: items.length,
				limit: pageLimit,
				...(options.fields?.length ? { fields: options.fields.join(',') } : {}),
			},
			timeoutMs: 60_000,
		}, started);
		if (response.status < 200 || response.status >= 300) throw fail(options, describeApiError(response, options));
		const page = rowsFrom(options, response.body);
		items.push(...page);
		const reported = Number(response.headers['x-apify-pagination-total']);
		if (Number.isSafeInteger(reported)) total = reported;
		if (page.length < pageLimit) break;
	}
	return { items, ...(total !== undefined && total > items.length ? { total } : {}) };
}

async function runLong(actorId: string, input: Record<string, unknown>, options: RunOptions): Promise<RunResult> {
	const clock = options.now ?? Date.now;
	const started = clock();
	const response = await send(options, {
		method: 'POST',
		path: `${actorPath(actorId)}/runs`,
		qs: { ...runQuery(options, options.maxWaitSecs), waitForFinish: POLL_WAIT_SECS },
		body: input,
		timeoutMs: (POLL_WAIT_SECS + 30) * 1000,
	}, started);
	if (response.status < 200 || response.status >= 300) throw fail(options, describeApiError(response, options));
	let run = runFrom(options, response.body);
	const deadline = started + (options.maxWaitSecs + POLL_GRACE_SECS) * 1000;
	let failures = 0;

	while (!TERMINAL.has(run.status)) {
		if (options.signal?.aborted) {
			const stopped = await abortRun(options, run.id);
			throw fail(options, stopped
				? 'The workflow was stopped, so the Apify run was aborted. Rows it saved are in Apify Console.'
				: 'The workflow was stopped. The Apify run may still be going: check Apify Console.', runLink(run.id));
		}
		if (clock() > deadline) {
			throw fail(options, `The run is still going after ${Math.round(options.maxWaitSecs / 60)} min. Check Apify Console for its rows, or raise Long Run Max Wait.`, runLink(run.id));
		}
		let poll: ApiResponse | undefined;
		try {
			poll = await options.transport({
				method: 'GET', path: `/actor-runs/${run.id}`, qs: { waitForFinish: POLL_WAIT_SECS }, timeoutMs: (POLL_WAIT_SECS + 30) * 1000,
			});
		} catch {
			poll = undefined;
		}
		if (poll && poll.status >= 200 && poll.status < 300) {
			run = runFrom(options, poll.body);
			failures = 0;
			continue;
		}
		if (poll && poll.status < 500 && poll.status !== 429) throw fail(options, describeApiError(poll, options), runLink(run.id));
		failures += 1;
		if (options.signal?.aborted) continue;
		if (failures >= POLL_RETRIES) {
			throw fail(options, 'Lost contact with Apify while waiting for the run. It may still finish: check Apify Console.', runLink(run.id));
		}
	}

	if (run.status === 'FAILED') {
		throw fail(options, `The Actor run did not succeed with status FAILED. Open ${runLink(run.id)} for its log. Check the input, then try again.`, runLink(run.id));
	}
	const { items, total } = await readDataset(options, run.defaultDatasetId);
	const partial = run.status !== 'SUCCEEDED';
	if (partial && items.length === 0) {
		const why = run.status === 'TIMED-OUT' ? 'hit Long Run Max Wait' : 'was aborted';
		throw fail(options, `The Actor run ${why} before it saved any rows. Raise Long Run Max Wait or use a smaller limit.`, runLink(run.id));
	}
	return { items, runId: run.id, status: run.status, ...(total ? { total } : {}), ...(partial ? { partial } : {}) };
}

/** Runs an Actor by its Apify Actor ID and returns its rows. */
export function runActor(actorId: string, input: Record<string, unknown>, options: RunOptions): Promise<RunResult> {
	return options.mode === 'long' ? runLong(actorId, input, options) : runFast(actorId, input, options);
}

// Apify error mapping, fast mode timeouts and the Long Run start-and-poll path.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apify, json, NodeOperationError, paramsFor, rowsApi, runNode, TOKEN, toolByName } from './helpers.mjs';

const tool = toolByName('google_maps_search');
const params = paramsFor(tool);
const longParams = (options = {}) => paramsFor(tool, tool.example, { runMode: 'long', options });

async function failsWith(api, pattern, extra = {}) {
	await assert.rejects(runNode({ params, api, ...extra }), (error) => {
		assert.ok(error instanceof NodeOperationError);
		assert.match(error.message, pattern);
		assert.doesNotMatch(error.message, new RegExp(TOKEN), 'the token never appears in errors');
		return true;
	});
}

const apiError = (status, type, message) => () => json(status, { error: { type, message } });

test('HTTP status errors map to actionable messages', async () => {
	await failsWith(apiError(401, 'token-not-valid', 'bad'), /Apify rejected the API token\. Open the Preternix Apify API credential/);
	await failsWith(apiError(402, 'x', 'x'), /cannot cover this run\. Check your balance/);
	await failsWith(apiError(403, 'x', 'x'), /cannot run the Actor\. Check the token permissions/);
	await failsWith(apiError(404, 'record-not-found', 'x'), /could not find this Actor\. Update n8n-nodes-preternix to the newest version/);
	await failsWith(apiError(408, 'x', 'x'), /set Run Mode to Long Run, or use a smaller limit/);
	await failsWith(apiError(429, 'rate-limit-exceeded', 'x'), /rate limited the request\. Wait a minute/);
	await failsWith(apiError(504, 'x', 'x'), /did not finish the run in time/);
	await failsWith(apiError(500, 'x', 'x'), /Apify returned HTTP 500\. Check Apify Console/);
	await failsWith(() => json(400, 'not json'), /Apify rejected the Actor input or run options/);
});

test('Apify error types map to specific messages', async () => {
	await failsWith(apiError(402, 'not-enough-usage-to-run-paid-actor', 'x'), /cannot cover this run/);
	await failsWith(apiError(402, 'actor-memory-limit-exceeded', 'x'), /no free memory for a 512 MB run/);
	await failsWith(apiError(400, 'invalid-input', `Field input.x is bad ${TOKEN}`), /Apify rejected the Actor input: Field input\.x is bad \*\*\*/);
	await failsWith(apiError(400, 'run-failed', 'Actor run failed (run ID: AbC123, status: TIMED-OUT)'),
		/did not succeed with status TIMED-OUT\. Open https:\/\/console\.apify\.com\/view\/runs\/AbC123 for its log.*raise Fast Timeout \(max 240 s\), or set Run Mode to Long Run/);
	await failsWith(apiError(400, 'run-failed', 'Actor run failed (run ID: AbC123, status: FAILED)'), /status FAILED\..*Check the input, then try again/);
});

test('network failures, client timeouts and bad datasets', async () => {
	await failsWith(() => { throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }); }, /Could not reach Apify/);
	await failsWith(() => { throw Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }); }, /No result after 120 s\..*set Run Mode to Long Run/);
	await failsWith(() => json(201, 'garbage'), /unreadable dataset/);
	await failsWith(() => json(201, { items: [] }), /unexpected dataset shape/);
	await failsWith(() => json(201, [1, 2]), /unexpected dataset shape/);
});

test('a missing token is caught before any request', async () => {
	await failsWith(() => json(201, []), /credential has no API token/, { token: '  ' });
});

test('Continue On Fail returns the error as an item and keeps going', async () => {
	const { output } = await runNode({
		params: [paramsFor(tool, { query: '' }), paramsFor(tool)],
		items: [{ json: {} }, { json: {} }],
		continueOnFail: true,
		api: rowsApi([{ title: 'ok' }]),
	});
	assert.equal(output.length, 2);
	assert.match(output[0].json.error, /needs Search For/);
	assert.deepEqual(output[0].pairedItem, { item: 0 });
	assert.deepEqual(output[1].json, { title: 'ok' });
});

test('Fast Timeout sets the run timeout and the request deadline (capped at 240 s)', async () => {
	let { requests } = await runNode({ params: paramsFor(tool, tool.example, { options: { timeoutSeconds: 200 } }), api: rowsApi([]) });
	assert.equal(requests[0].qs.timeout, 200);
	assert.equal(requests[0].timeout, 215_000);
	({ requests } = await runNode({ params: paramsFor(tool, tool.example, { options: { timeoutSeconds: 9999 } }), api: rowsApi([]) }));
	assert.equal(requests[0].qs.timeout, 240);
});

/** A fake Long Run API: start, a few RUNNING polls, then a final status and a dataset. */
function longApi({ polls = 2, final = 'SUCCEEDED', rows = [], pollFailures = 0 } = {}) {
	const state = { polls: 0, failures: 0, aborted: false };
	const handler = (options) => {
		const { method, url } = options;
		if (method === 'POST' && url.endsWith('/runs')) return json(201, { data: { id: 'run1', status: 'READY', defaultDatasetId: 'ds1' } });
		if (method === 'POST' && url.endsWith('/abort')) { state.aborted = true; return json(200, { data: { id: 'run1', status: 'ABORTING', defaultDatasetId: 'ds1' } }); }
		if (method === 'GET' && url.includes('/actor-runs/run1')) {
			if (state.failures < pollFailures) { state.failures += 1; return json(502, 'bad gateway'); }
			state.polls += 1;
			return json(200, { data: { id: 'run1', status: state.polls > polls ? final : 'RUNNING', defaultDatasetId: 'ds1' } });
		}
		if (method === 'GET' && url.includes('/datasets/ds1/items')) {
			const { offset, limit } = options.qs;
			return json(200, rows.slice(offset, offset + limit), { 'x-apify-pagination-total': String(rows.length) });
		}
		throw new Error(`unexpected ${method} ${url}`);
	};
	return { handler, state };
}

test('Long Run starts the run, long-polls it, then reads the dataset', async () => {
	const rows = Array.from({ length: 5 }, (_, i) => ({ title: `p${i}` }));
	const { handler } = longApi({ rows });
	const { output, requests } = await runNode({ params: longParams({ maxWaitMinutes: 90 }), api: handler });
	assert.equal(output.length, 5);
	const [start, ...rest] = requests;
	assert.equal(start.method, 'POST');
	assert.equal(start.url, `https://api.apify.com/v2/acts/${tool.actorId}/runs`);
	assert.deepEqual(start.qs, { build: 'latest', memory: 512, timeout: 5400, maxTotalChargeUsd: 1, waitForFinish: 60 });
	assert.deepEqual(start.body, tool.build(tool.example, 5));
	const polls = rest.filter((request) => request.url.includes('/actor-runs/'));
	assert.equal(polls.length, 3);
	assert.deepEqual(polls[0].qs, { waitForFinish: 60 });
	const read = rest.find((request) => request.url.includes('/datasets/'));
	assert.deepEqual(read.qs, { format: 'json', offset: 0, limit: 5, fields: tool.fields(tool.example).join(',') });
});

test('Long Run pages through big datasets and never returns more than the limit', async () => {
	const rows = Array.from({ length: 2500 }, (_, i) => ({ title: `p${i}` }));
	const { handler } = longApi({ rows, polls: 0 });
	const result = await apify.runActor('deepmine/google-maps-scraper', {}, {
		node: { name: 'n' }, itemIndex: 0, mode: 'long', maxTotalChargeUsd: 1, timeoutSecs: 120, maxWaitSecs: 600, limit: 2100,
		transport: (request) => {
			const options = { method: request.method, url: `https://api.apify.com/v2${request.path}`, qs: request.qs };
			const response = handler(options);
			return { status: response.statusCode, body: response.body, headers: response.headers };
		},
	});
	assert.equal(result.items.length, 2100);
	assert.equal(result.total, 2500);
	assert.equal(result.items[2099].title, 'p2099');
});

test('Long Run returns rows saved before a time-out, with a hint', async () => {
	const { handler } = longApi({ final: 'TIMED-OUT', rows: [{ title: 'saved' }] });
	const { output, hints } = await runNode({ params: longParams(), api: handler });
	assert.deepEqual(output.map((item) => item.json), [{ title: 'saved' }]);
	assert.match(hints.map((hint) => hint.message).join(' '), /ended with status TIMED-OUT before it finished\. These are the rows it saved, and they are billed\. Log: https:\/\/console\.apify\.com\/view\/runs\/run1\./);
});

test('Long Run errors: failed runs, empty time-outs, lost contact', async () => {
	await assert.rejects(runNode({ params: longParams(), api: longApi({ final: 'FAILED' }).handler }),
		/did not succeed with status FAILED\. Open https:\/\/console\.apify\.com\/view\/runs\/run1/);
	await assert.rejects(runNode({ params: longParams(), api: longApi({ final: 'TIMED-OUT' }).handler }),
		/hit Long Run Max Wait before it saved any rows/);
	await assert.rejects(runNode({ params: longParams(), api: longApi({ pollFailures: 5 }).handler }),
		/Lost contact with Apify while waiting/);
	const { output } = await runNode({ params: longParams(), api: longApi({ pollFailures: 4, rows: [{ title: 'ok' }] }).handler });
	assert.equal(output.length, 1, 'a few transient poll failures are retried');
	await assert.rejects(runNode({ params: longParams(), api: (options) => (options.url.endsWith('/runs') ? json(402, { error: { type: 'not-enough-usage-to-run-paid-actor' } }) : json(500, {})) }),
		/cannot cover this run/);
});

test('Long Run aborts the Apify run when the workflow is stopped', async () => {
	const controller = new AbortController();
	const { handler, state } = longApi({ polls: 100 });
	const api = (options) => {
		const response = handler(options);
		if (state.polls === 2) controller.abort();
		return response;
	};
	await assert.rejects(runNode({ params: longParams(), api, signal: controller.signal }), /workflow was stopped, so the Apify run was aborted/);
	assert.equal(state.aborted, true);
});

test('the run abort is still sent after the workflow signal has fired', async () => {
	const controller = new AbortController();
	const { handler, state } = longApi({ polls: 100 });
	const api = (options) => {
		const response = handler(options);
		if (options.url.endsWith('/runs')) controller.abort();
		return response;
	};
	const sent = [];
	await assert.rejects(runNode({ params: longParams(), api: (options, index) => { sent.push(options); return api(options, index); }, signal: controller.signal }),
		/workflow was stopped, so the Apify run was aborted/);
	assert.equal(state.aborted, true);
	const abort = sent.find((request) => request.url.endsWith('/actor-runs/run1/abort'));
	assert.equal(abort.method, 'POST');
	assert.equal(abort.abortSignal, undefined, 'the cleanup abort must not carry the fired workflow signal');
	assert.equal(sent[0].abortSignal, controller.signal, 'normal requests still carry the workflow signal');
});

test('a failed run abort (HTTP 500) is reported, not claimed', async () => {
	const controller = new AbortController();
	const { handler } = longApi({ polls: 100 });
	const api = (options) => {
		if (options.url.endsWith('/abort')) return json(500, { error: { type: 'internal-error' } });
		const response = handler(options);
		if (options.url.endsWith('/runs')) controller.abort();
		return response;
	};
	await assert.rejects(runNode({ params: longParams(), api, signal: controller.signal }), (error) => {
		assert.match(error.message, /workflow was stopped\. The Apify run may still be going/);
		assert.doesNotMatch(error.message, /was aborted/);
		return true;
	});
});

test('Continue On Fail stops at the first item once the workflow is stopped', async () => {
	const controller = new AbortController();
	let calls = 0;
	const api = () => {
		calls += 1;
		controller.abort();
		throw Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' });
	};
	await assert.rejects(runNode({
		params: [paramsFor(tool), paramsFor(tool), paramsFor(tool)],
		items: [{ json: {} }, { json: {} }, { json: {} }],
		continueOnFail: true,
		api,
		signal: controller.signal,
	}), /workflow was stopped before Apify answered/);
	assert.equal(calls, 1);
});

test('Long Run gives up after Max Wait plus grace and links the run', async () => {
	let now = 0;
	const { handler } = longApi({ polls: 1000 });
	await assert.rejects(apify.runActor('deepmine/google-maps-scraper', {}, {
		node: { name: 'n' }, itemIndex: 0, mode: 'long', maxTotalChargeUsd: 1, timeoutSecs: 120, maxWaitSecs: 60, limit: 10,
		now: () => now,
		transport: (request) => {
			now += 30_000;
			const response = handler({ method: request.method, url: `https://api.apify.com/v2${request.path}`, qs: request.qs });
			return { status: response.statusCode, body: response.body, headers: response.headers };
		},
	}), (error) => {
		assert.match(error.message, /still going after 1 min\. Check Apify Console for its rows, or raise Long Run Max Wait/);
		assert.equal(error.description, 'https://console.apify.com/view/runs/run1');
		return true;
	});
});

test('describeApiError only redacts, never echoes, the token', () => {
	const message = apify.describeApiError({ status: 400, body: { error: { type: 'invalid-input', message: `bad ${TOKEN}` } }, headers: {} }, { mode: 'fast', token: TOKEN });
	assert.equal(message, 'Apify rejected the Actor input: bad ***');
});

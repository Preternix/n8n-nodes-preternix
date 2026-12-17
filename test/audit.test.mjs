// Agent and builder UX checks: Actor ID calls, saved rows after an early stop, honest cost notes,
// bounded long text, self-healing hints, Store rename detection and one vocabulary across operations.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalog, compact, json, paramsFor, Preternix, runNode, snapshot, toolByName } from './helpers.mjs';

const failedRun = (status) => json(400, { error: { type: 'run-failed', message: `Actor run did not succeed (run ID: Run9xyz, status: ${status})` } });

test('every operation runs its Actor by the pinned Apify Actor ID from the live snapshot', () => {
	for (const tool of catalog.tools) {
		assert.match(tool.actorId, /^[A-Za-z0-9]{17}$/, tool.name);
		assert.equal(snapshot[tool.actor].id, tool.actorId, `${tool.name}: catalog and snapshot Actor IDs differ`);
	}
	assert.equal(new Set(catalog.tools.map((tool) => tool.actorId)).size, new Set(catalog.tools.map((tool) => tool.actor)).size);
});

test('fast mode: a run that stops early returns the rows it saved, since Apify bills them', async () => {
	const tool = toolByName('google_search');
	const rows = [{ title: 'A', url: 'https://a.example' }, { title: 'B', url: 'https://b.example' }];
	const { output, requests, hints } = await runNode({
		params: paramsFor(tool, { query: 'crm', limit: 5 }),
		api: (options) => (options.url.includes('/actor-runs/Run9xyz/dataset/items') ? json(200, rows) : failedRun('TIMED-OUT')),
	});
	assert.equal(output.length, 2);
	const [, read] = requests;
	assert.equal(read.method, 'GET');
	assert.deepEqual(read.qs, { format: 'json', limit: 5, fields: tool.fields({}).join(',') });
	assert.match(hints.map((hint) => hint.message).join(' '), /ended with status TIMED-OUT before it finished\. These are the rows it saved, and they are billed\. Log: https:\/\/console\.apify\.com\/view\/runs\/Run9xyz\./);

	const summary = await runNode({
		params: paramsFor(tool, { query: 'crm' }, { options: { output: 'summary' } }),
		api: (options) => (options.url.includes('/actor-runs/') ? json(200, rows) : failedRun('ABORTED')),
	});
	assert.equal(summary.output[0].json.truncated, true);
	assert.equal(summary.output[0].json.runStatus, 'ABORTED');
});

test('fast mode: a failed run with no saved rows is still an actionable error', async () => {
	const tool = toolByName('google_search');
	await assert.rejects(runNode({
		params: paramsFor(tool, { query: 'crm' }),
		api: (options) => (options.url.includes('/actor-runs/') ? json(200, []) : failedRun('FAILED')),
	}), /did not succeed with status FAILED\. Open https:\/\/console\.apify\.com\/view\/runs\/Run9xyz for its log/);
});

test('the cost note counts every row the run saved, not just the rows returned', async () => {
	const tool = toolByName('instagram_reels_search');
	const { hints } = await runNode({
		params: paramsFor(tool, { query: 'x', limit: 2 }),
		api: () => json(201, [{ reelUrl: 'a' }, { reelUrl: 'b' }], { 'x-apify-pagination-total': '40' }),
	});
	assert.match(hints.map((hint) => hint.message).join(' '), /This run: about \$0\.026\./);
});

test('long-form text shares one budget across rows, so big transcript batches stay bounded', () => {
	const transcript = 'said '.repeat(4000).trim();
	const rows = Array.from({ length: 25 }, (_, i) => ({ title: `Talk ${i}`, transcriptText: transcript }));
	const { items, truncated } = compact.compactRows(rows, { longText: { transcriptText: 15000 } });
	const used = items.reduce((sum, item) => sum + item.transcriptText.length, 0);
	assert.ok(used <= compact.LONG_TEXT_BUDGET + 25, `${used} characters`);
	assert.equal(truncated, true);
	const single = compact.compactRows([{ transcriptText: transcript.slice(0, 14000) }], { longText: { transcriptText: 15000 } });
	assert.equal(single.items[0].transcriptText.length, 14000);
	assert.equal(single.truncated, false);
});

test('a Fields option with an unknown name gets the closest real field, not a paid retry', async () => {
	const tool = toolByName('tiktok_search');
	const { hints } = await runNode({
		params: paramsFor(tool, { query: 'x' }, { options: { fields: 'plays, playz' } }),
		api: () => json(201, [{ plays: 5 }]),
	});
	assert.match(hints.map((hint) => hint.message).join(' '), /TikTok Search rows have no playz \(did you mean plays\?\)\. Default fields: url, desc/);
});

test('one vocabulary: every time window is Posted Within, every free date is Posted After, sorts share labels', () => {
	const old = ['timeRange', 'maxAgeDays', 'newerThan', 'publishedAfter', 'postedWithin', 'time', 'keywords'];
	const sortLabels = new Map();
	for (const tool of catalog.tools) {
		for (const [name, param] of Object.entries(tool.params)) {
			assert.ok(!old.includes(name), `${tool.name}.${name} is an old field name`);
			if (name === 'period') assert.equal(param.label, 'Posted Within', tool.name);
			if (name === 'postedAfter') assert.equal(param.label, 'Posted After', tool.name);
			if (name === 'sort') {
				assert.equal(param.label, 'Sort By', tool.name);
				for (const [value, label] of param.choices) {
					assert.equal(sortLabels.get(value) ?? label, label, `${tool.name}: sort ${value}`);
					sortLabels.set(value, label);
				}
			}
		}
	}
	const props = new Preternix().description.properties;
	for (const filters of props.filter((prop) => prop.name === 'filters')) {
		const period = filters.options.find((option) => option.name === 'period');
		if (period) assert.equal(period.default, 'month', 'Posted Within starts at Past Month when added');
	}
});

test('a Store rename is caught by the live check while runs keep using the Actor ID', async (t) => {
	const { fetchActor } = await import('../scripts/verify-live.mjs');
	const tool = toolByName('google_maps_search');
	const original = globalThis.fetch;
	t.after(() => { globalThis.fetch = original; });
	const asked = [];
	globalThis.fetch = async (url) => {
		asked.push(String(url));
		return Response.json({ data: { id: tool.actorId, username: 'preternix', name: 'google-maps-scraper' } });
	};
	await assert.rejects(fetchActor([tool.actor, tool.actorId]),
		new RegExp(`${tool.actorId} is now preternix/google-maps-scraper on Apify, not deepmine/google-maps-scraper\\. Runs go by Actor ID and still work`));
	assert.ok(asked.every((url) => url.startsWith(`https://api.apify.com/v2/acts/${tool.actorId}`)), asked.join(' '));
});

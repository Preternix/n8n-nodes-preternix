// Spend cap guard, field validation, compact projection and output shapes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalog, compact, json, node, NodeOperationError, paramsFor, planModule, rowsApi, runNode, snapshot, toolByName } from './helpers.mjs';

async function rejects(params, pattern) {
	let calls = 0;
	await assert.rejects(runNode({ params, api: () => { calls += 1; return json(201, []); } }), (error) => {
		assert.ok(error instanceof NodeOperationError, 'errors reach n8n as NodeOperationError');
		assert.match(error.message, pattern);
		return true;
	});
	assert.equal(calls, 0, 'a refused call never reaches Apify');
}

test('spend cap guard refuses runs that could cost more than the cap, and says what limit fits', async () => {
	const tool = toolByName('instagram_reels_search');
	const price = snapshot[tool.actor].freeUsd;
	const fits = Math.floor(0.02 / price);
	await rejects(paramsFor(tool, { query: 'yoga', limit: 100 }, { maxTotalChargeUsd: 0.02 }),
		new RegExp(`above the Spend Cap of \\$0\\.02\\. Set Max Results to ${fits} or less, or raise Spend Cap`));
	const { requests } = await runNode({ params: paramsFor(tool, { query: 'yoga', limit: fits }, { maxTotalChargeUsd: 0.02 }), api: rowsApi([]) });
	assert.equal(requests[0].qs.maxTotalChargeUsd, 0.02, 'Apify enforces the same cap on the run');
});

test('spend cap guard counts one result per input when inputs outnumber the limit', async () => {
	const tool = toolByName('tiktok_scrape');
	const targets = Array.from({ length: 10 }, (_, index) => `creator${index}`);
	assert.equal(catalog.rowCap({ targets }, 1), 10);
	assert.equal(catalog.rowCap({ query: 'x', urls: ['a', 'b'], asins: ['c'] }, 10), 10);
	const { requests } = await runNode({ params: paramsFor(tool, { targets, limit: 1 }), api: rowsApi([]) });
	assert.equal(requests[0].qs.limit, 10, 'the row cap, not the limit, bounds what comes back');
	const call = planModule.plan(node, 0, tool, { args: { targets }, limit: 1, maxTotalChargeUsd: 0.01, compact: true, returnAllFields: false });
	assert.equal(call.maxRows, 10);
	assert.equal(call.worstUsd, 10 * snapshot[tool.actor].freeUsd);
	assert.equal(planModule.dollars(0.0025), '$0.0025');
	assert.equal(planModule.perThousand(0.00007), '$0.07');
});

test('spend cap and limit bounds', async () => {
	const tool = toolByName('google_maps_search');
	await rejects(paramsFor(tool, tool.example, { maxTotalChargeUsd: 0 }), /Spend Cap \(USD\) must be from 0\.01 to 100/);
	await rejects(paramsFor(tool, tool.example, { maxTotalChargeUsd: 500 }), /Spend Cap \(USD\) must be from 0\.01 to 100/);
	await rejects(paramsFor(tool, { ...tool.example, limit: 101 }), /Max Results must be a whole number from 1 to 100/);
	await rejects(paramsFor(toolByName('youtube_transcripts'), { urls: ['abc'], limit: 26 }), /from 1 to 25/);
	await rejects(paramsFor(tool, { ...tool.example, limit: 2.5 }), /whole number/);
});

test('required and at-least-one fields', async () => {
	await rejects(paramsFor(toolByName('google_maps_search'), { query: '   ' }), /Google Maps Search needs Search For/);
	await rejects(paramsFor(toolByName('instagram_scrape'), { targets: [] }), /needs Targets/);
	await rejects(paramsFor(toolByName('youtube_scrape'), {}), /needs at least one of Search For or URLs/);
	await rejects(paramsFor(toolByName('amazon_products'), {}), /needs at least one of Search For, URLs or ASINs/);
	await rejects(paramsFor(toolByName('reddit_search'), {}), /needs at least one of Search For or Subreddit/);
});

test('field formats: patterns, choices, numbers and list sizes', async () => {
	await rejects(paramsFor(toolByName('google_search'), { query: 'x', country: 'USA' }), /Country "USA" is not valid/);
	await rejects(paramsFor(toolByName('amazon_products'), { query: 'x', marketplace: 'ebay.com' }), /Marketplace "ebay\.com" is not valid/);
	await rejects(paramsFor(toolByName('reddit_search'), { query: 'x', sort: 'best' }), /Sort By must be one of: Relevance, Hot, Newest, Top, Most Comments/);
	await rejects(paramsFor(toolByName('instagram_reels_search'), { query: 'x', period: 'year' }), /Posted Within must be one of: Past Day, Past Week, Past Month, Past 3 Months, Past 6 Months/);
	await rejects(paramsFor(toolByName('tiktok_search'), { query: 'x', minPlays: 1.5 }), /Minimum Views must be a whole number/);
	const targets = Array.from({ length: 11 }, (_, index) => `user${index}`);
	await rejects(paramsFor(toolByName('instagram_scrape'), { targets }), /Targets takes up to 10 entries per item; this item has 11/);
});

test('Extra Actor Input: passes through valid fields, refuses unknown, owned or malformed input', async () => {
	const tool = toolByName('google_maps_search');
	const { requests } = await runNode({ params: paramsFor(tool, tool.example, { options: { extraInput: '{"scrapeContacts": true}' } }), api: rowsApi([]) });
	assert.equal(requests[0].body.scrapeContacts, true);
	const object = await runNode({ params: paramsFor(tool, tool.example, { options: { extraInput: { language: 'de' } } }), api: rowsApi([]) });
	assert.equal(object.requests[0].body.language, 'de');
	await rejects(paramsFor(tool, tool.example, { options: { extraInput: '{"bogus": 1}' } }), /fields Google Maps Search does not accept: bogus\. Accepted fields: .*\bmaxReviews\b/);
	await rejects(paramsFor(tool, tool.example, { options: { extraInput: '{"maxReview": 1}' } }), /does not accept: maxReview \(did you mean maxReviews\?\)/);
	await rejects(paramsFor(tool, tool.example, { options: { extraInput: '{"locationQuery": "Paris"}' } }), /cannot set locationQuery: the node sets it from its own fields/);
	await rejects(paramsFor(tool, tool.example, { options: { extraInput: '{not json' } }), /Extra Actor Input must be a JSON object/);
	await rejects(paramsFor(tool, tool.example, { options: { extraInput: '[1, 2]' } }), /Extra Actor Input must be a JSON object/);
});

test('Fields option is validated', async () => {
	const tool = toolByName('google_maps_search');
	await rejects(paramsFor(tool, tool.example, { options: { fields: 'title, address.city' } }), /top-level row field names such as title, not "address\.city"/);
	const many = Array.from({ length: 41 }, (_, index) => `f${index}`).join(',');
	await rejects(paramsFor(tool, tool.example, { options: { fields: many } }), /Fields takes up to 40 names/);
});

const longText = 'word '.repeat(200).trim();
const row = {
	title: 'Blue Bottle', categoryName: 'Coffee shop', address: '', phone: null, emails: Array.from({ length: 15 }, (_, i) => `e${i}`),
	url: 'https://maps.example/1', website: longText, extra: 'not a default field', nested: { a: { b: { c: { d: 1 } } } },
};

test('Compact Output on: default fields only, empties dropped, long text and lists shortened', async () => {
	const tool = toolByName('google_maps_search');
	const { output, hints } = await runNode({ params: paramsFor(tool), api: rowsApi([row]) });
	assert.equal(output.length, 1);
	const [item] = output;
	assert.deepEqual(Object.keys(item.json), ['title', 'categoryName', 'website', 'emails', 'url']);
	assert.equal(item.json.emails.length, 10);
	assert.ok(item.json.website.length <= 401 && item.json.website.endsWith('…'));
	assert.deepEqual(item.pairedItem, { item: 0 });
	const messages = hints.map((hint) => hint.message).join(' ');
	assert.match(messages, /Google Maps Search: \$0\.07 per 1,000 places on the Apify Free plan, \$0\.05 on Business\. This run: about \$0\.00007\. Spend Cap: \$1\.00\./);
	assert.match(messages, /Long text and lists were shortened/);
});

test('Compact Output off keeps default fields untrimmed; Return All Raw Fields keeps everything', async () => {
	const tool = toolByName('google_maps_search');
	let { output } = await runNode({ params: paramsFor(tool, tool.example, { compactOutput: false }), api: rowsApi([row]) });
	assert.deepEqual(Object.keys(output[0].json), ['title', 'categoryName', 'address', 'phone', 'website', 'emails', 'url']);
	assert.equal(output[0].json.emails.length, 15);
	assert.equal(output[0].json.website, longText);
	({ output } = await runNode({ params: paramsFor(tool, tool.example, { options: { returnAllFields: true } }), api: rowsApi([row]) }));
	assert.deepEqual(output[0].json, row);
});

test('compactRows: per-field caps, deep objects summarized, word-boundary cuts', () => {
	const { items, truncated } = compact.compactRows([{ transcriptText: 'a '.repeat(10000), deep: { a: { b: { c: { d: { e: 1 } } } } } }], {
		fields: ['transcriptText', 'deep'], longText: { transcriptText: 15000 },
	});
	assert.equal(truncated, true);
	assert.ok(items[0].transcriptText.length <= 15001);
	assert.equal(typeof items[0].deep.a.b.c, 'string');
	assert.equal(compact.shorten('hello world again', 12), 'hello world…');
	assert.equal(compact.shorten('short', 12), 'short');
});

test('one item per result by default; Single Summary Item on request', async () => {
	const tool = toolByName('reddit_search');
	const rows = [{ title: 'a', url: 'u1' }, { title: 'b', url: 'u2' }];
	let { output } = await runNode({ params: paramsFor(tool), api: rowsApi(rows) });
	assert.deepEqual(output.map((item) => item.json), rows);
	({ output } = await runNode({ params: paramsFor(tool, tool.example, { options: { output: 'summary' } }), api: rowsApi(rows, { 'x-apify-pagination-total': '40' }) }));
	assert.equal(output.length, 1);
	const summary = output[0].json;
	assert.equal(summary.operation, 'Reddit Search');
	assert.equal(summary.actor, 'deepmine/reddit-scraper');
	assert.equal(summary.count, 2);
	assert.equal(summary.truncated, true);
	assert.deepEqual(summary.items, rows);
	assert.match(summary.priceNote, /per 1,000 results on the Apify Free plan/);
	assert.match(summary.hint, /The run saved 40 rows; this shows the first 2/);
});

test('every input item runs separately with its own fields and paired output', async () => {
	const tool = toolByName('google_search');
	const params = [paramsFor(tool, { query: 'alpha' }), paramsFor(tool, { query: 'beta' })];
	const { output, requests } = await runNode({
		params, items: [{ json: {} }, { json: {} }],
		api: (options) => json(201, [{ title: options.body.queries[0] }]),
	});
	assert.deepEqual(requests.map((request) => request.body.queries[0]), ['alpha', 'beta']);
	assert.deepEqual(output.map((item) => [item.json.title, item.pairedItem.item]), [['alpha', 0], ['beta', 1]]);
});

test('zero results: no items and a helpful hint', async () => {
	const tool = toolByName('google_search');
	const { output, hints } = await runNode({ params: paramsFor(tool), api: rowsApi([]) });
	assert.equal(output.length, 0);
	assert.match(hints.map((hint) => hint.message).join(' '), /No results, and nothing was billed/);
});

test('normalizeArgs and priceOf', () => {
	const tool = toolByName('amazon_products');
	assert.deepEqual(planModule.normalizeArgs(tool, { query: ' ', urls: 'https://a.example/x,y https://b.example', asins: 'B1, B2', marketplace: undefined }), {
		urls: ['https://a.example/x,y', 'https://b.example'], asins: ['B1', 'B2'],
	});
	const price = planModule.priceOf(tool);
	assert.equal(price.freeUsd, snapshot[tool.actor].freeUsd);
	assert.match(price.free, /^\$\d+\.\d{2,3}$/);
});

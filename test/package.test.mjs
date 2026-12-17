// Package shape, credential config, node description and copy checks.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { catalog, Preternix, PreternixApifyApi, snapshot } from './helpers.mjs';

const root = new URL('..', import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const description = new Preternix().description;
const props = description.properties;
const shownFor = (tool) => props.filter((prop) => prop.displayOptions?.show?.resource?.includes(tool.resource)
	&& prop.displayOptions?.show?.operation?.includes(tool.operation));

test('package.json follows the n8n community node layout', () => {
	assert.equal(pkg.name, 'n8n-nodes-preternix');
	assert.ok(pkg.keywords.includes('n8n-community-node-package'));
	assert.deepEqual(pkg.files, ['dist']);
	assert.equal(pkg.n8n.n8nNodesApiVersion, 1);
	assert.deepEqual(pkg.n8n.credentials, ['dist/credentials/PreternixApifyApi.credentials.js']);
	assert.deepEqual(pkg.n8n.nodes, ['dist/nodes/Preternix/Preternix.node.js']);
	for (const file of [...pkg.n8n.credentials, ...pkg.n8n.nodes]) assert.ok(existsSync(join(root, file)), `${file} is not built`);
	for (const script of ['build', 'test', 'lint', 'verify:live']) assert.ok(pkg.scripts[script], `missing ${script} script`);
	assert.equal(pkg.dependencies, undefined, 'community nodes must have no runtime dependencies');
	assert.deepEqual(pkg.peerDependencies, { 'n8n-workflow': '*' });
	assert.deepEqual(pkg.author, { name: 'Preternix', email: 'noreply@preternix.com' });
	assert.match(pkg.scripts.prepublishOnly, /process\.exit\(1\)/, 'npm publish must stay locked');
});

test('credential uses a Bearer token and tests against users/me', () => {
	const credential = new PreternixApifyApi();
	assert.equal(credential.name, 'preternixApifyApi');
	assert.equal(credential.displayName, 'Preternix Apify API');
	assert.equal(credential.properties.length, 1);
	const [token] = credential.properties;
	assert.equal(token.name, 'apiToken');
	assert.equal(token.type, 'string');
	assert.equal(token.typeOptions.password, true);
	assert.equal(token.required, true);
	assert.deepEqual(credential.authenticate, {
		type: 'generic',
		properties: { headers: { Authorization: '=Bearer {{$credentials.apiToken}}' } },
	});
	assert.deepEqual(credential.test, { request: { baseURL: 'https://api.apify.com/v2', url: '/users/me', method: 'GET' } });
	for (const icon of Object.values(credential.icon)) {
		assert.ok(existsSync(join(root, 'dist/credentials', icon.replace('file:', ''))), `${icon} missing from dist`);
	}
});

test('node description: name, icon, credential, AI tool use', () => {
	assert.equal(description.displayName, 'Preternix');
	assert.equal(description.name, 'preternix');
	assert.equal(description.version, 1);
	assert.equal(description.usableAsTool, true);
	const subtitle = description.subtitle.match(/^=\{\{ (.*)\[\$parameter/)[1];
	const titles = JSON.parse(subtitle);
	assert.equal(Object.keys(titles).length, 12);
	assert.equal(titles['googleMaps:searchPlaces'], 'Google Maps Search');
	assert.doesNotMatch(description.subtitle, /\}\}.*\}\}/, 'no early expression close');
	assert.deepEqual(description.credentials, [{ name: 'preternixApifyApi', required: true }]);
	assert.deepEqual(description.inputs, ['main']);
	assert.deepEqual(description.outputs, ['main']);
	for (const icon of Object.values(description.icon)) {
		const file = join(root, 'dist/nodes/Preternix', icon.replace('file:', ''));
		assert.ok(existsSync(file), `${icon} missing from dist`);
		assert.match(readFileSync(file, 'utf8'), /^<svg [^>]*viewBox="0 0 60 60"/);
	}
	const codex = JSON.parse(readFileSync(join(root, 'dist/nodes/Preternix/Preternix.node.json'), 'utf8'));
	assert.equal(codex.node, 'n8n-nodes-preternix.preternix');
	assert.ok(codex.alias.includes('Apify'));
});

test('resources and operations: 9 resources, 12 curated operations', () => {
	const resource = props.find((prop) => prop.name === 'resource');
	assert.deepEqual(resource.options.map((option) => option.name), [
		'Amazon', 'Google Maps', 'Google Search', 'Instagram', 'LinkedIn Jobs', 'Meta Ads', 'Reddit', 'TikTok', 'YouTube',
	]);
	assert.equal(resource.noDataExpression, true);
	const operations = props.filter((prop) => prop.name === 'operation');
	assert.equal(operations.length, 9);
	const pairs = operations.flatMap((prop) => prop.options.map((option) => `${prop.displayOptions.show.resource[0]}:${option.value}`));
	assert.equal(pairs.length, 12);
	assert.deepEqual(new Set(pairs), new Set(catalog.tools.map((tool) => `${tool.resource}:${tool.operation}`)));
	assert.deepEqual(catalog.tools.map((tool) => tool.name).sort(), [
		'amazon_products', 'google_maps_search', 'google_search', 'instagram_reels_search', 'instagram_scrape', 'linkedin_jobs_search',
		'meta_ads_search', 'reddit_search', 'tiktok_scrape', 'tiktok_search', 'youtube_scrape', 'youtube_transcripts',
	]);
	for (const prop of operations) {
		assert.equal(prop.noDataExpression, true);
		assert.ok(prop.options.some((option) => option.value === prop.default), 'operation default must be one of its options');
		for (const option of prop.options) assert.ok(option.action && option.description, `${option.value} needs an action and description`);
	}
});

for (const tool of catalog.tools) {
	test(`form for ${tool.title}: every curated field, safe default limit, choices match`, () => {
		const shown = shownFor(tool);
		const filters = shown.find((prop) => prop.name === 'filters');
		for (const [name, param] of Object.entries(tool.params)) {
			const field = param.main ? shown.find((prop) => prop.name === name) : filters?.options.find((prop) => prop.name === name);
			assert.ok(field, `${name} is not on the form`);
			assert.equal(field.displayName, param.label);
			const type = { string: 'string', list: 'string', integer: 'number', boolean: 'boolean', choice: 'options' }[param.kind];
			assert.equal(field.type, type, `${name} type`);
			if (param.choices) assert.deepEqual(field.options.map((option) => option.value), param.choices.map(([value]) => value));
			if (tool.required?.includes(name)) assert.equal(field.required, true, `${name} must be required`);
		}
		const mainCount = Object.values(tool.params).filter((param) => param.main).length;
		assert.ok(mainCount >= 1 && mainCount <= 3, 'one to three main fields');
		const limit = shown.find((prop) => prop.name === 'maxResults');
		assert.ok(limit.default >= 5 && limit.default <= 25, 'default limit stays small');
		assert.equal(limit.typeOptions.maxValue, tool.limit.max);
		assert.equal(limit.typeOptions.minValue, 1);
	});
}

test('common fields: spend cap $1, compact on, fast mode, raw fields optional', () => {
	const byName = (name) => props.find((prop) => prop.name === name && !prop.displayOptions);
	const cap = byName('maxTotalChargeUsd');
	assert.equal(cap.displayName, 'Spend Cap (USD)');
	assert.equal(cap.default, 1);
	assert.equal(cap.typeOptions.minValue, 0.01);
	assert.equal(byName('compactOutput').default, true);
	assert.equal(byName('compactOutput').displayName, 'Compact Output');
	const mode = byName('runMode');
	assert.equal(mode.default, 'fast');
	assert.deepEqual(mode.options.map((option) => option.value), ['fast', 'long']);
	const options = byName('options');
	const names = options.options.map((option) => option.displayName);
	assert.deepEqual(names, [...names].sort(), 'options are alphabetical');
	const raw = options.options.find((option) => option.name === 'returnAllFields');
	assert.equal(raw.displayName, 'Return All Raw Fields');
	assert.equal(raw.default, false);
	assert.equal(options.options.find((option) => option.name === 'timeoutSeconds').typeOptions.maxValue, 240);
});

test('parameter names never clash with a different type across operations', () => {
	const types = new Map();
	for (const prop of props) {
		if (['resource', 'operation'].includes(prop.name)) continue;
		const seen = types.get(prop.name);
		if (seen && seen !== prop.type) {
			// Same name with another type is fine only when n8n can never show both at once.
			assert.ok(prop.displayOptions, `${prop.name} has conflicting types`);
		}
		types.set(prop.name, prop.type);
	}
});

// Copy rules: no em or en dashes, no bare brand prose for the Actor publisher (slugs only),
// no personal emails or local paths anywhere in the shipped package or its sources.
const SKIP = new Set(['node_modules', '.git', 'package-lock.json']);
function files(dir) {
	return readdirSync(dir).flatMap((name) => {
		if (SKIP.has(name) || name.endsWith('.tgz')) return [];
		const path = join(dir, name);
		return statSync(path).isDirectory() ? files(path) : [path];
	});
}
const DASHES = new RegExp('[\\u2013\\u2014]');
const PUBLISHER = new RegExp(`${'deep'}${'mine'}(?!/)`, 'i');
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ALLOWED_EMAILS = new Set(['noreply@preternix.com', 'enterprise@preternix.com']);
const LOCAL_PATH = new RegExp([['/ho', 'me/'], ['/Us', 'ers/'], ['[A-Z]:\\\\', 'Users']].map((parts) => parts.join('')).join('|'));

test('zero em dashes, zero publisher prose, zero personal emails or paths', () => {
	const checked = files(root);
	assert.ok(checked.length > 15);
	for (const file of checked) {
		const text = readFileSync(file, 'utf8');
		const where = relative(root, file);
		assert.doesNotMatch(text, DASHES, `${where} has an em or en dash`);
		for (const line of text.split('\n')) {
			const prose = line
				.replace(/https:\/\/github\.com\/Deep[M]ine-Research\/n8n-nodes-preternix(?:\.git|\/issues)(?=")/g, '')
				.replace(/deep[m]ine[/~][a-z0-9-]+/g, '');
			assert.doesNotMatch(prose, PUBLISHER, `${where}: bare publisher name in "${line.trim().slice(0, 80)}"`);
		}
		for (const email of text.match(EMAIL) ?? []) {
			assert.ok(ALLOWED_EMAILS.has(email) || /\.(svg|png)$/.test(email), `${where} has email ${email}`);
		}
		assert.doesNotMatch(text, LOCAL_PATH, `${where} has a local path`);
	}
});

test('README operations table quotes the saved live prices, real form labels and defaults for every operation', () => {
	const readme = readFileSync(join(root, 'README.md'), 'utf8');
	const money = (usd) => `$${(usd * 1000).toFixed(3).replace(/(\.\d\d)0$/, '$1')}`;
	for (const tool of catalog.tools) {
		const row = readme.split('\n').find((line) => line.startsWith('| ') && line.includes(`| ${tool.operationName} |`)
			&& line.startsWith(`| ${catalog.resources.find(([value]) => value === tool.resource)[1]} |`));
		assert.ok(row, `${tool.name}: README row missing`);
		const cells = row.split(' | ').map((cell) => cell.replace(/^\| |\s\|$/g, ''));
		const { freeUsd, businessUsd } = snapshot[tool.actor];
		assert.equal(cells[5], `${money(freeUsd)} / ${money(businessUsd)}`, `${tool.name}: README price is stale`);
		assert.equal(cells[4], `${tool.limit.default} / ${tool.limit.max}`, `${tool.name}: README limits differ`);
		const labels = (cell) => cell.split(', ').filter(Boolean);
		const main = Object.values(tool.params).filter((param) => param.main).map((param) => param.label);
		const filters = Object.values(tool.params).filter((param) => !param.main).map((param) => param.label);
		assert.deepEqual(labels(cells[2]).sort(), main.sort(), `${tool.name}: README fields differ from the form`);
		assert.deepEqual(labels(cells[3]).sort(), filters.sort(), `${tool.name}: README filters differ from the form`);
	}
	assert.match(readme, /enterprise@preternix\.com/);
	assert.doesNotMatch(readme, /[‐-―−]/, 'no en or em dashes');
	assert.doesNotMatch(readme, /\b(?:myceli(?:um|a)|rust|found(?:er|ers)|margins?|co(?:gs|st of goods sold)|crown jewel)\b|\bT-\d{4}\b/i, 'no internal wording');
});

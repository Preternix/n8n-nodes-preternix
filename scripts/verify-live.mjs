// Live parity check for the twelve curated operations. Needs a build first (it reads dist/).
//   node scripts/verify-live.mjs           check the saved snapshot and every curated mapping against the live Actors
//   node scripts/verify-live.mjs --write   refresh nodes/Preternix/snapshot.ts from the public Apify API
// Only public, read-only Apify API GETs. No token, no Actor runs, no spend.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { Ajv } from 'ajv';

const require = createRequire(import.meta.url);
const { tools } = require('../dist/nodes/Preternix/catalog.js');
const { snapshot: saved } = require('../dist/nodes/Preternix/snapshot.js');
const { Preternix } = require('../dist/nodes/Preternix/Preternix.node.js');

const RESULT_EVENT = 'apify-default-dataset-item';
const MEMORY_MB = 512;
const snapshotFile = new URL('../nodes/Preternix/snapshot.ts', import.meta.url);

// Input schema keywords that matter for validation. Titles, descriptions and editor hints stay out.
const supported = new Set([
	'type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'pattern',
	'minimum', 'maximum', 'minItems', 'maxItems', 'uniqueItems', 'minLength', 'maxLength', 'nullable',
]);

function project(field) {
	const result = {};
	for (const [key, value] of Object.entries(field)) {
		if (!supported.has(key)) continue;
		if (key === 'properties') result[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, project(child)]));
		else if (key === 'items') result[key] = project(value);
		else result[key] = value;
	}
	if (field.type === 'array' && !result.items) {
		if (field.editor === 'stringList') result.items = { type: 'string' };
		if (field.editor === 'requestListSources') result.items = { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] };
	}
	return result;
}

async function getData(url) {
	let response;
	for (let attempt = 0; attempt < 6; attempt += 1) {
		response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
		if (response.status !== 429 && response.status < 500) break;
		await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt + Math.random() * 500)); // the public API limits bursts
	}
	if (!response.ok) throw new Error(`Apify returned HTTP ${response.status} for ${url}`);
	return (await response.json()).data;
}

function currentPrice(actor) {
	const price = actor.pricingInfos.filter((entry) => Date.parse(entry.startedAt) <= Date.now())
		.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0];
	assert.equal(price?.pricingModel, 'PAY_PER_EVENT', `${actor.name}: unsupported pricing model`);
	const event = price.pricingPerEvent.actorChargeEvents[RESULT_EVENT];
	assert.ok(event, `${actor.name}: no per-result event`);
	const tier = (name) => event.eventPriceUsd ?? event.eventTieredPricingUsd?.[name]?.tieredEventPriceUsd;
	const freeUsd = tier('FREE');
	const businessUsd = tier('GOLD');
	assert.ok(typeof freeUsd === 'number' && freeUsd > 0, `${actor.name}: no Free plan price`);
	assert.ok(typeof businessUsd === 'number' && businessUsd > 0, `${actor.name}: no Business plan price`);
	return { freeUsd, businessUsd, effectiveAt: price.startedAt };
}

/** Reads one Actor by its pinned Actor ID. A Store username or slug change fails loudly here, while runs keep working. */
export async function fetchActor([id, actorId]) {
	const api = `https://api.apify.com/v2/acts/${actorId}`;
	const [actor, build] = await Promise.all([getData(api), getData(`${api}/builds/default`)]);
	assert.equal(actor.id, actorId);
	assert.equal(`${actor.username}/${actor.name}`, id,
		`${actorId} is now ${actor.username}/${actor.name} on Apify, not ${id}. Runs go by Actor ID and still work; update the Store name in nodes/Preternix/catalog.ts, then run npm run update:snapshot.`);
	assert.equal(actor.isPublic, true, `${id}: not public`);
	assert.equal(actor.isDeprecated, false, `${id}: deprecated`);
	assert.equal(build.id, actor.taggedBuilds.latest.buildId, `${id}: default build is not latest`);
	assert.ok(build.actorDefinition.minMemoryMbytes <= MEMORY_MB, `${id}: requires over ${MEMORY_MB} MB`);
	const source = typeof build.inputSchema === 'string' ? JSON.parse(build.inputSchema) : build.inputSchema;
	assert.equal(source.type, 'object');
	const suggested = Object.fromEntries(Object.entries(source.properties)
		.map(([field, spec]) => [field, spec.enumSuggestedValues ?? spec.items?.enumSuggestedValues])
		.filter(([, values]) => Array.isArray(values)));
	const storage = build.actorDefinition.storages?.datasets?.default ?? build.actorDefinition.storages?.dataset ?? {};
	const outputFields = new Set(Object.keys(storage.fields?.properties ?? {}));
	for (const view of Object.values(storage.views ?? {})) {
		for (const field of view.transformation?.fields ?? []) outputFields.add(field.split('.')[0]);
	}
	assert.ok(outputFields.size, `${id}: no dataset fields or views`);
	return {
		id,
		snapshot: {
			id: actorId,
			title: actor.title,
			...currentPrice(actor),
			inputFields: Object.keys(source.properties).sort(),
			outputFields: [...outputFields].sort(),
		},
		inputSchema: {
			type: 'object',
			properties: Object.fromEntries(Object.entries(source.properties).map(([field, spec]) => [field, project(spec)])),
			...(source.required?.length ? { required: source.required } : {}),
			additionalProperties: false,
		},
		suggested,
	};
}

export function renderSnapshot(entries) {
	const body = JSON.stringify(entries, null, '\t').replace(/"([A-Za-z_][A-Za-z0-9_]*)":/g, '$1:').replace(/"/g, "'");
	return [
		'// Generated by scripts/verify-live.mjs --write from the public Apify API. Do not edit by hand.',
		'// Prices are USD per result. freeUsd (the highest plan price) drives the spend cap guard.',
		'',
		'export interface ActorSnapshot {',
		'\t/** Apify Actor ID; the node runs this ID. */',
		'\tid: string;',
		'\ttitle: string;',
		'\tfreeUsd: number;',
		'\tbusinessUsd: number;',
		'\teffectiveAt: string;',
		'\tinputFields: string[];',
		'\toutputFields: string[];',
		'}',
		'',
		`export const snapshot: Record<string, ActorSnapshot> = ${body};`,
		'',
	].join('\n');
}

/** The example and samples, plus one copy per choice, so every field and choice is exercised. */
export function coverage(tool) {
	const bases = [tool.example, ...(tool.samples ?? [])];
	const cases = [...bases];
	for (const base of bases) {
		for (const [name, param] of Object.entries(tool.params)) {
			for (const [value] of param.choices ?? []) cases.push({ ...base, [name]: value });
		}
	}
	for (const name of Object.keys(tool.params)) {
		assert.ok(bases.some((args) => args[name] !== undefined), `${tool.name}: no example or sample uses ${name}`);
	}
	return cases;
}

/** Every value a curated mapping writes must be valid for the Actor and inside its suggested choices. */
export function checkTool(tool, live) {
	const validate = new Ajv({ strict: true, allowUnionTypes: true }).compile(live.inputSchema);
	for (const field of tool.owns) assert.ok(Object.hasOwn(live.inputSchema.properties, field), `${tool.name}: Actor has no ${field} input`);
	const cases = coverage(tool);
	for (const args of cases) {
		const limit = args.limit ?? tool.limit.default;
		const input = tool.build(args, limit);
		assert.ok(validate(input), `${tool.name} ${JSON.stringify(args)}: ${JSON.stringify(validate.errors?.[0])}`);
		for (const [field, value] of Object.entries(input)) {
			const allowed = live.suggested[field];
			if (!allowed) continue;
			for (const entry of [value].flat()) assert.ok(allowed.includes(entry), `${tool.name}: ${field}=${entry} is not an Actor choice`);
		}
		for (const field of tool.fields(args)) assert.ok(live.snapshot.outputFields.includes(field), `${tool.name}: Actor output has no ${field}`);
	}
	return cases.length;
}

/** Every curated field must appear on the n8n form for its operation, with the same choices. */
function checkForm(tool) {
	const { properties } = new Preternix().description;
	const shows = (prop) => prop.displayOptions?.show?.resource?.includes(tool.resource)
		&& prop.displayOptions?.show?.operation?.includes(tool.operation);
	const visible = properties.filter(shows);
	const filters = visible.find((prop) => prop.name === 'filters')?.options ?? [];
	for (const [name, param] of Object.entries(tool.params)) {
		const field = param.main ? visible.find((prop) => prop.name === name) : filters.find((prop) => prop.name === name);
		assert.ok(field, `${tool.name}: n8n form has no ${name} field`);
		if (param.choices) {
			assert.deepEqual(field.options.map((option) => option.value).sort(), param.choices.map(([value]) => value).sort(), `${tool.name}: ${name} choices differ`);
		}
	}
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href) {
	const ids = [...new Set(tools.map((tool) => tool.actor))];
	const pinned = [...new Map(tools.map((tool) => [tool.actor, tool.actorId]))];
	const live = Object.fromEntries((await Promise.all(pinned.map(fetchActor))).map((entry) => [entry.id, entry]));
	const liveSnapshot = Object.fromEntries(ids.map((id) => [id, live[id].snapshot]));
	if (process.argv[2] === '--write') {
		await writeFile(snapshotFile, renderSnapshot(liveSnapshot));
		console.log(`Wrote snapshot for ${ids.length} Actors. Rebuild before checking again.`);
	} else {
		for (const id of ids) {
			assert.deepEqual(saved[id], live[id].snapshot, `${id}: live contract drift (review, then run npm run update:snapshot)`);
		}
		assert.deepEqual(Object.keys(saved).sort(), [...ids].sort(), 'snapshot Actors differ from the catalog');
		assert.equal(await readFile(snapshotFile, 'utf8'), renderSnapshot(liveSnapshot), 'snapshot.ts formatting drift (run npm run update:snapshot)');
	}
	let cases = 0;
	for (const tool of tools) {
		cases += checkTool(tool, live[tool.actor]);
		checkForm(tool);
	}
	const params = tools.reduce((count, tool) => count + Object.keys(tool.params).length, 0);
	const owned = tools.reduce((count, tool) => count + tool.owns.length, 0);
	console.log(`Verified ${tools.length} operations against ${ids.length} live public Apify Actors: ${params} form fields, ${owned} mapped Actor inputs, ${cases} built inputs, default fields, prices and ${MEMORY_MB} MB fit.`);
}

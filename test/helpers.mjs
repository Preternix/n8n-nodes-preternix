// Shared test helpers: load the built package and run the node against a fake n8n context
// and a fake Apify API. No network.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export const { Preternix } = require('../dist/nodes/Preternix/Preternix.node.js');
export const { PreternixApifyApi } = require('../dist/credentials/PreternixApifyApi.credentials.js');
export const catalog = require('../dist/nodes/Preternix/catalog.js');
export const compact = require('../dist/nodes/Preternix/compact.js');
export const planModule = require('../dist/nodes/Preternix/plan.js');
export const apify = require('../dist/nodes/Preternix/apify.js');
export const { snapshot } = require('../dist/nodes/Preternix/snapshot.js');
export const { NodeOperationError } = require('n8n-workflow');

export const TOKEN = 'apify_api_TESTTOKEN1234567890';
export const node = { id: 'n1', name: 'Preternix', type: 'n8n-nodes-preternix.preternix', typeVersion: 1, position: [0, 0], parameters: {} };

export const toolByName = (name) => catalog.tools.find((tool) => tool.name === name);

const description = new Preternix().description;

/** What n8n returns for a parameter the user never touched: its default on the visible form. */
export function defaultsFor(resource, operation) {
	const defaults = {};
	for (const prop of description.properties) {
		const show = prop.displayOptions?.show;
		if (show && !(show.resource?.includes(resource) && (!show.operation || show.operation.includes(operation)))) continue;
		if (!(prop.name in defaults)) defaults[prop.name] = prop.default;
	}
	return defaults;
}

/** Node parameters for a tool call written as curated arguments (lists as arrays). */
export function paramsFor(tool, args = tool.example, extra = {}) {
	const params = { resource: tool.resource, operation: tool.operation, filters: {}, options: {} };
	for (const [name, value] of Object.entries(args)) {
		if (name === 'limit') params.maxResults = value;
		else if (tool.params[name]?.main) params[name] = Array.isArray(value) ? value.join('\n') : value;
		else params.filters[name] = value;
	}
	return { ...params, ...extra, options: { ...params.options, ...(extra.options ?? {}) } };
}

export function json(status, body, headers = {}) {
	return { statusCode: status, body, headers };
}

/**
 * Runs the node once. `api` answers each request: (options) => response | Promise<response>.
 * Returns the output items, every HTTP request the node sent, and the hints it added.
 */
export async function runNode({ params, items = [{ json: {} }], api, continueOnFail = false, token = TOKEN, signal } = {}) {
	const requests = [];
	const hints = [];
	const perItem = Array.isArray(params) ? params : null;
	const context = {
		getInputData: () => items,
		getNode: () => node,
		getCredentials: async () => ({ apiToken: token }),
		continueOnFail: () => continueOnFail,
		getExecutionCancelSignal: () => signal,
		addExecutionHints: (...added) => hints.push(...added),
		getNodeParameter(name, itemIndex, fallback) {
			const source = perItem ? perItem[itemIndex] : params;
			if (Object.hasOwn(source, name)) return source[name];
			const defaults = defaultsFor(source.resource, source.operation);
			if (Object.hasOwn(defaults, name)) return defaults[name];
			if (fallback !== undefined) return fallback;
			throw new Error(`missing parameter ${name}`);
		},
		helpers: {
			async httpRequestWithAuthentication(credential, options) {
				if (credential !== 'preternixApifyApi') throw new Error(`wrong credential ${credential}`);
				// Like n8n's axios helper: an already-aborted signal rejects before anything is sent.
				if (options.abortSignal?.aborted) throw Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' });
				requests.push(options);
				return api(options, requests.length - 1);
			},
		},
	};
	const output = await new Preternix().execute.call(context);
	return { output: output[0], requests, hints };
}

/** A fake fast-mode API that returns the given rows. */
export const rowsApi = (rows, headers = {}) => () => json(201, rows, headers);

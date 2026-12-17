import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	NodeExecutionHint,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { CONSOLE_RUNS, FAST_TIMEOUT_MAX_SECS, runActor, type RunResult, type Transport } from './apify';
import { findTool, tools, type ToolSpec } from './catalog';
import { compactRows } from './compact';
import { FAST_TIMEOUT_DEFAULT_SECS, LONG_WAIT_DEFAULT_MINUTES, LONG_WAIT_MAX_MINUTES, buildProperties } from './description';
import { didYouMean, dollars, normalizeArgs, parseFields, plan, SPEND_CAP, type Plan } from './plan';
import { snapshot } from './snapshot';

export const CREDENTIAL = 'preternixApifyApi';
export const API_BASE = 'https://api.apify.com/v2';

/** Node subtitle: the readable tool title for the chosen Resource and Operation. */
const subtitle = `={{ ${JSON.stringify(Object.fromEntries(tools.map((tool) => [`${tool.resource}:${tool.operation}`, tool.title])))}[$parameter["resource"] + ":" + $parameter["operation"]] }}`;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Reads the curated field values for one item from the form. */
function readValues(context: IExecuteFunctions, tool: ToolSpec, itemIndex: number): Record<string, unknown> {
	const values: Record<string, unknown> = {};
	const filters = context.getNodeParameter('filters', itemIndex, {}) as IDataObject;
	for (const [name, param] of Object.entries(tool.params)) {
		values[name] = param.main ? context.getNodeParameter(name, itemIndex, undefined) : filters[name];
	}
	return values;
}

/** Rows the run billed: every row it saved, including rows past the ones returned. */
const billedRows = (count: number, run: RunResult) => run.total ?? count;

function hintsFor(tool: ToolSpec, call: Plan, rows: Record<string, unknown>[], truncated: boolean, run: RunResult, cap: number) {
	const count = rows.length;
	const cost = billedRows(count, run) * call.price.freeUsd;
	const outputFields = snapshot[tool.actor]?.outputFields ?? [];
	const missing = (call.fields ?? []).filter((field) => !outputFields.includes(field) && !rows.some((row) => Object.hasOwn(row, field)));
	return [
		count === 0 ? 'No results, and nothing was billed. Try a broader search, or a longer Posted Within window if you set one.' : '',
		missing.length ? `${tool.title} rows have no ${missing.map((field) => `${field}${didYouMean(field, outputFields)}`).join(', ')}. Default fields: ${tool.fields(call.args).join(', ')}.` : '',
		run.total ? `The run saved ${run.total} rows; this shows the first ${count}. The rest are in the run's dataset in Apify Console.` : '',
		run.partial ? `The run ended with status ${run.status ?? 'unknown'} before it finished. These are the rows it saved, and they are billed.${run.runId ? ` Log: ${CONSOLE_RUNS}/${run.runId}.` : ''}` : '',
		truncated ? 'Long text and lists were shortened. Turn off Compact Output or use Return All Raw Fields for full rows.' : '',
		cost >= cap * 0.9 ? `Results may have stopped at the Spend Cap ($${cap.toFixed(2)}).` : '',
	].filter(Boolean);
}

export class Preternix implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Preternix',
		name: 'preternix',
		icon: { light: 'file:preternix.svg', dark: 'file:preternix.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle,
		description: 'Search and scrape Google Maps, Google, Instagram, TikTok, YouTube, Reddit, LinkedIn Jobs, Meta Ads and Amazon with curated Apify Actors',
		defaults: {
			name: 'Preternix',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [
			{
				name: CREDENTIAL,
				required: true,
			},
		],
		properties: buildProperties(),
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];
		const hints = new Set<string>();
		const credentials = await this.getCredentials(CREDENTIAL);
		const token = typeof credentials.apiToken === 'string' ? credentials.apiToken.trim() : '';
		const signal = this.getExecutionCancelSignal?.();

		const transport: Transport = async (request) => {
			const options: IHttpRequestOptions = {
				method: request.method,
				url: `${API_BASE}${request.path}`,
				json: true,
				returnFullResponse: true,
				ignoreHttpStatusErrors: true,
				disableFollowRedirect: true,
				timeout: request.timeoutMs,
				headers: { Accept: 'application/json' },
				...(request.qs ? { qs: request.qs } : {}),
				...(request.body === undefined ? {} : { body: request.body as IDataObject }),
				...(signal && !request.ignoreCancel ? { abortSignal: signal } : {}),
			};
			const response = (await this.helpers.httpRequestWithAuthentication.call(this, CREDENTIAL, options)) as {
				statusCode: number; body: unknown; headers?: Record<string, unknown>;
			};
			return { status: response.statusCode, body: response.body, headers: response.headers ?? {} };
		};

		for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
			try {
				if (!token) {
					throw new NodeOperationError(this.getNode(), 'The Preternix Apify API credential has no API token. Paste your token from Apify Console > Settings > API & Integrations.', { itemIndex });
				}
				const resource = this.getNodeParameter('resource', itemIndex) as string;
				const operation = this.getNodeParameter('operation', itemIndex) as string;
				const tool = findTool(resource, operation);
				if (!tool) {
					throw new NodeOperationError(this.getNode(), `Unknown operation ${operation} for ${resource}.`, { itemIndex });
				}
				const options = this.getNodeParameter('options', itemIndex, {}) as IDataObject;
				const cap = this.getNodeParameter('maxTotalChargeUsd', itemIndex, SPEND_CAP.default) as number;
				const call = plan(this.getNode(), itemIndex, tool, {
					args: normalizeArgs(tool, readValues(this, tool, itemIndex)),
					limit: this.getNodeParameter('maxResults', itemIndex, tool.limit.default) as number,
					maxTotalChargeUsd: cap,
					compact: this.getNodeParameter('compactOutput', itemIndex, true) as boolean,
					returnAllFields: options.returnAllFields === true,
					fields: parseFields(options.fields),
					extraInput: options.extraInput,
				});
				const mode = this.getNodeParameter('runMode', itemIndex, 'fast') === 'long' ? 'long' : 'fast';
				const run = await runActor(tool.actorId, call.input, {
					node: this.getNode(),
					itemIndex,
					transport,
					mode,
					maxTotalChargeUsd: cap,
					timeoutSecs: clamp(Number(options.timeoutSeconds ?? FAST_TIMEOUT_DEFAULT_SECS) || FAST_TIMEOUT_DEFAULT_SECS, 10, FAST_TIMEOUT_MAX_SECS),
					maxWaitSecs: 60 * clamp(Number(options.maxWaitMinutes ?? LONG_WAIT_DEFAULT_MINUTES) || LONG_WAIT_DEFAULT_MINUTES, 1, LONG_WAIT_MAX_MINUTES),
					...(call.fields ? { fields: call.fields } : {}),
					limit: call.maxRows,
					...(signal ? { signal } : {}),
					token,
				});
				const { items: rows, truncated } = compactRows(run.items, {
					fields: call.fields, raw: call.raw, ...(tool.longText ? { longText: tool.longText } : {}),
				});
				const notes = hintsFor(tool, call, rows, truncated, run, cap);
				const cost = billedRows(rows.length, run) * call.price.freeUsd;
				const priceNote = `${call.price.free} per 1,000 ${tool.unit} on the Apify Free plan, ${call.price.business} on Business. This run: about ${dollars(cost)}. Spend Cap: $${cap.toFixed(2)}.`;

				if (options.output === 'summary') {
					out.push({
						json: {
							operation: tool.title,
							actor: tool.actor,
							priceNote,
							count: rows.length,
							truncated: truncated || Boolean(run.total) || run.partial === true,
							fields: call.fields ?? 'all',
							items: rows as IDataObject[],
							...(run.runId ? { runId: run.runId, runStatus: run.status } : {}),
							...(notes.length ? { hint: notes.join(' ') } : {}),
						},
						pairedItem: { item: itemIndex },
					});
				} else {
					for (const row of rows) out.push({ json: row as IDataObject, pairedItem: { item: itemIndex } });
					hints.add(`${tool.title}: ${priceNote}`);
					for (const note of notes) hints.add(note);
				}
			} catch (error) {
				// A stopped workflow ends the node, even under Continue On Fail: no more items start runs.
				if (!signal?.aborted && this.continueOnFail()) {
					out.push({ json: { error: (error as Error).message }, pairedItem: { item: itemIndex } });
					continue;
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex });
			}
		}

		if (hints.size && typeof this.addExecutionHints === 'function') {
			this.addExecutionHints(...[...hints].slice(0, 6).map((message): NodeExecutionHint => ({ message, location: 'outputPane' })));
		}
		return [out];
	}
}

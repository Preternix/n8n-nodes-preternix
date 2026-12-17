// Builds the n8n form from the curated catalog, so the form, the input mapping and the live
// check can never disagree about a field or a choice.

import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';
import { resources, tools, type Param, type ToolSpec } from './catalog';
import { FAST_TIMEOUT_MAX_SECS } from './apify';
import { SPEND_CAP } from './plan';

export const FAST_TIMEOUT_DEFAULT_SECS = 120;
export const LONG_WAIT_DEFAULT_MINUTES = 60;
export const LONG_WAIT_MAX_MINUTES = 1440;

/** Values a filter gets when the user adds it. */
const filterDefaults: Record<string, string | number | boolean> = {
	period: 'month',
	minPlays: 1000,
};

const showFor = (tool: ToolSpec) => ({ show: { resource: [tool.resource], operation: [tool.operation] } });

function field(name: string, param: Param, tool: ToolSpec, inCollection: boolean): INodeProperties {
	const base = {
		displayName: param.label,
		name,
		description: param.description,
		...(param.placeholder ? { placeholder: param.placeholder } : {}),
		...(inCollection ? {} : { displayOptions: showFor(tool) }),
		...(!inCollection && tool.required?.includes(name) ? { required: true } : {}),
	};
	switch (param.kind) {
		case 'boolean':
			return { ...base, type: 'boolean', default: inCollection };
		case 'integer':
			return {
				...base,
				type: 'number',
				default: (filterDefaults[name] as number | undefined) ?? param.minimum ?? 0,
				typeOptions: {
					numberPrecision: 0,
					...(param.minimum === undefined ? {} : { minValue: param.minimum }),
					...(param.maximum === undefined ? {} : { maxValue: param.maximum }),
				},
			};
		case 'choice': {
			const choices = param.choices ?? [];
			const preferred = filterDefaults[name];
			const fallback = choices.some(([value]) => value === preferred) ? preferred as string | number : choices[0]?.[0] as string | number;
			return {
				...base,
				type: 'options',
				options: choices.map(([value, label]) => ({ name: label, value })),
				default: param.default ?? fallback,
			};
		}
		default:
			return { ...base, type: 'string', default: '' };
	}
}

function operationProperty(resource: string): INodeProperties {
	const options: INodePropertyOptions[] = tools.filter((tool) => tool.resource === resource).map((tool) => ({
		name: tool.operationName,
		value: tool.operation,
		description: tool.summary,
		action: tool.action,
	}));
	const first = options[0]?.value as string;
	return {
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [resource] } },
		options,
		default: first,
	};
}

function mainFields(tool: ToolSpec): INodeProperties[] {
	const fields = Object.entries(tool.params).filter(([, param]) => param.main).map(([name, param]) => field(name, param, tool, false));
	const limitDefault = tool.limit.default;
	fields.push({
		displayName: 'Max Results',
		name: 'maxResults',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: tool.limit.max, numberPrecision: 0 },
		default: limitDefault,
		description: 'Maximum rows to return for each input item',
		displayOptions: showFor(tool),
	});
	return fields;
}

function filterCollection(tool: ToolSpec): INodeProperties | undefined {
	const options = Object.entries(tool.params).filter(([, param]) => !param.main).map(([name, param]) => field(name, param, tool, true))
		.sort((a, b) => a.displayName.localeCompare(b.displayName));
	if (!options.length) return undefined;
	return {
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: showFor(tool),
		options,
	};
}

const spendCapDefault = SPEND_CAP.default;

const commonFields: INodeProperties[] = [
	{
		displayName: 'Spend Cap (USD)',
		name: 'maxTotalChargeUsd',
		type: 'number',
		typeOptions: { minValue: SPEND_CAP.min, maxValue: SPEND_CAP.max, numberPrecision: 2 },
		default: spendCapDefault,
		description: 'Maximum charge per input item. Each item starts a separate run. Lower Max Results if the estimate exceeds this cap.',
	},
	{
		displayName: 'Compact Output',
		name: 'compactOutput',
		type: 'boolean',
		default: true,
		description: 'Whether to return compact rows: key fields only, empty values dropped, long text and lists shortened',
	},
	{
		displayName: 'Run Mode',
		name: 'runMode',
		type: 'options',
		options: [
			{
				name: 'Fast (Wait for Results)',
				value: 'fast',
				description: `One request that waits for the run, up to Fast Timeout (max ${FAST_TIMEOUT_MAX_SECS} s). Best for small runs.`,
			},
			{
				name: 'Long Run (Start and Poll)',
				value: 'long',
				description: 'Starts the run, then checks on it until it ends. Use for big batches that take over 4 minutes.',
			},
		],
		default: 'fast',
		description: 'How the node waits for Apify',
	},
];

const optionsCollection: INodeProperties = {
	displayName: 'Options',
	name: 'options',
	type: 'collection',
	placeholder: 'Add Option',
	default: {},
	options: [
		{
			displayName: 'Extra Actor Input',
			name: 'extraInput',
			type: 'json',
			default: '{}',
			description: 'Enter a JSON object with additional Actor options. Omit fields already set in the form.',
		},
		{
			displayName: 'Fast Timeout (Seconds)',
			name: 'timeoutSeconds',
			type: 'number',
			typeOptions: { minValue: 10, maxValue: FAST_TIMEOUT_MAX_SECS, numberPrecision: 0 },
			default: FAST_TIMEOUT_DEFAULT_SECS,
			description: `Fast mode only: how long the run may take (max ${FAST_TIMEOUT_MAX_SECS} s)`,
		},
		{
			displayName: 'Fields',
			name: 'fields',
			type: 'string',
			default: '',
			placeholder: 'title, url, phone',
			description: 'Top-level columns to return, separated by commas. For example, title, phone, website.',
		},
		{
			displayName: 'Long Run Max Wait (Minutes)',
			name: 'maxWaitMinutes',
			type: 'number',
			typeOptions: { minValue: 1, maxValue: LONG_WAIT_MAX_MINUTES, numberPrecision: 0 },
			default: LONG_WAIT_DEFAULT_MINUTES,
			description: 'Time limit for Long Run mode. The node returns rows saved before the limit.',
		},
		{
			displayName: 'Output',
			name: 'output',
			type: 'options',
			options: [
				{ name: 'One Item per Result', value: 'items', description: 'Each result row becomes its own n8n item' },
				{ name: 'Single Summary Item', value: 'summary', description: 'One item with rows, count, cost estimate and hints, even for zero matches' },
			],
			default: 'items',
			description: 'Choose whether to return individual rows or a summary, including when no rows match',
		},
		{
			displayName: 'Return All Raw Fields',
			name: 'returnAllFields',
			type: 'boolean',
			default: false,
			description: 'Whether to return every field the Actor saved, untrimmed, instead of the compact defaults',
		},
	],
};

export function buildProperties(): INodeProperties[] {
	const resourceOrder = resources.map(([value]) => value);
	const ordered = [...tools].sort((a, b) => resourceOrder.indexOf(a.resource) - resourceOrder.indexOf(b.resource));
	const properties: INodeProperties[] = [
		{
			displayName: 'Resource',
			name: 'resource',
			type: 'options',
			noDataExpression: true,
			options: resources.map(([value, name, description]) => ({ name, value, description })),
			default: 'googleMaps',
		},
		...resourceOrder.map(operationProperty),
		...ordered.flatMap(mainFields),
		...commonFields,
	];
	for (const tool of ordered) {
		const filters = filterCollection(tool);
		if (filters) properties.push(filters);
	}
	properties.push(optionsCollection);
	return properties;
}

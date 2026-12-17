// Every curated operation: the node form values become exactly the native Actor input,
// run options and default fields, and match hand-checked golden payloads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalog, json, paramsFor, runNode, toolByName } from './helpers.mjs';

const API = 'https://api.apify.com/v2';

async function sent(tool, args, extra = {}) {
	const { requests } = await runNode({ params: paramsFor(tool, args, extra), api: () => json(201, []) });
	assert.equal(requests.length, 1);
	return requests[0];
}

for (const tool of catalog.tools) {
	test(`${tool.title}: example and samples map onto the Actor input`, async () => {
		for (const args of [tool.example, ...(tool.samples ?? [])]) {
			const request = await sent(tool, args);
			const limit = args.limit ?? tool.limit.default;
			assert.equal(request.method, 'POST');
			assert.equal(request.url, `${API}/acts/${tool.actorId}/run-sync-get-dataset-items`);
			assert.doesNotMatch(request.url, /deepmine/);
			assert.equal(request.json, true);
			assert.equal(request.returnFullResponse, true);
			assert.equal(request.disableFollowRedirect, true);
			assert.deepEqual(request.qs, {
				build: 'latest', memory: 512, timeout: 120, maxTotalChargeUsd: 1,
				limit: catalog.rowCap(args, limit), fields: tool.fields(args).join(','),
			});
			const defaults = { type: tool.params.type?.default, period: tool.params.period?.main ? tool.params.period.default : undefined };
			const withDefaults = Object.fromEntries(Object.entries(defaults).filter(([name, value]) => value !== undefined && tool.params[name]));
			assert.deepEqual(request.body, tool.build({ ...withDefaults, ...args }, limit), JSON.stringify(args));
			assert.equal(request.timeout, 135_000);
		}
	});
}

const golden = [
	['google_maps_search', { query: 'dentist', location: 'Boise, ID', minRating: 4.5, onlyWithEmail: true },
		{ searchStringsArray: ['dentist'], locationQuery: 'Boise, ID', maxCrawledPlacesPerSearch: 10, placeMinimumStars: 'fourAndHalf', onlyWithEmail: true }],
	['google_search', { query: 'pricing', country: 'DE', language: 'de', site: 'hubspot.com', period: 'month' },
		{ queries: ['pricing'], maxResults: 10, maxPagesPerQuery: 2, countryCode: 'de', languageCode: 'de', site: 'hubspot.com', dateRange: 'month' }],
	['instagram_reels_search', { query: 'home workout', sort: 'views', period: 'month', limit: 10 },
		{ keywords: ['home workout'], maxResultsPerKeyword: 10, maxResults: 10, sortBy: 'most_viewed', maxAgeDays: 30 }],
	['instagram_scrape', { targets: ['@natgeo', '#travel', 'https://www.instagram.com/p/DLNsnpUTdVS/'], type: 'reels', postedAfter: '7 days' },
		{ usernames: ['natgeo'], hashtags: ['travel'], directUrls: ['https://www.instagram.com/p/DLNsnpUTdVS/'], resultsType: 'reels', resultsLimit: 10, maxResults: 10, onlyPostsNewerThan: '7 days' }],
	['instagram_scrape', { targets: ['glossier'], type: 'profile' },
		{ usernames: ['glossier'], resultsType: 'details', resultsLimit: 10, maxResults: 10 }],
	['tiktok_search', { query: '#booktok', minPlays: 100000, includeTranscript: true },
		{ hashtags: ['booktok'], maxVideosPerKeyword: 10, maxVideosTotal: 10, minPlays: 100000, includeTranscripts: true }],
	['tiktok_search', { query: 'specialty coffee', sort: 'views', period: 'month', limit: 10 },
		{ keywords: ['specialty coffee'], maxVideosPerKeyword: 10, maxVideosTotal: 10, sortOrder: 'mostViews', datePosted: 'thisMonth' }],
	['tiktok_scrape', { targets: ['ryanair', '#booktok', 'https://www.tiktok.com/@zachking'] },
		{ profiles: ['ryanair'], hashtags: ['booktok'], startUrls: ['https://www.tiktok.com/@zachking'], resultsPerInput: 3 }],
	['youtube_scrape', { urls: ['https://www.youtube.com/@TED'], type: 'shorts', sort: 'newest', postedAfter: '30 days' },
		{ startUrls: [{ url: 'https://www.youtube.com/@TED' }], maxResults: 0, maxResultsShorts: 10, maxResultStreams: 0, sortVideosBy: 'NEWEST', oldestPostDate: '30 days' }],
	['youtube_scrape', { query: 'home espresso', sort: 'views', limit: 5 },
		{ searchQueries: ['home espresso'], maxResults: 5, maxResultsShorts: 0, maxResultStreams: 0, sortingOrder: 'views' }],
	['youtube_transcripts', { urls: ['https://www.youtube.com/watch?v=9bZkp7q19f0'], language: 'en' },
		{ urls: ['https://www.youtube.com/watch?v=9bZkp7q19f0'], maxVideos: 5, languages: ['en'], outputFormat: 'text' }],
	['reddit_search', { subreddit: 'r/startups', sort: 'relevance', period: 'week' },
		{ subreddits: ['startups'], sort: 'hot', time: 'week', maxResults: 10, maxItemsPerSource: 10 }],
	['reddit_search', { subreddit: 'python', sort: 'newest' },
		{ subreddits: ['python'], sort: 'new', maxResults: 10, maxItemsPerSource: 10 }],
	['reddit_search', { query: 'pricing', subreddit: 'SaaS', sort: 'comments', period: 'all' },
		{ searches: ['pricing'], withinSubreddit: 'SaaS', searchSort: 'comments', searchTime: 'all', maxResults: 10, maxItemsPerSource: 10 }],
	['linkedin_jobs_search', { query: 'data engineer', location: 'United States', workplace: 'remote', limit: 10 },
		{ keywords: 'data engineer', location: 'United States', postedWithin: 'pastWeek', maxResults: 10, maxTotalResults: 10, workplaceTypes: ['Remote'] }],
	['linkedin_jobs_search', { query: 'nurse', period: 'hour', workplace: 'onsite' },
		{ keywords: 'nurse', postedWithin: 'pastHour', maxResults: 10, maxTotalResults: 10, workplaceTypes: ['On-site'] }],
	['meta_ads_search', { query: 'running shoes', advertiser: '@nike', status: 'all' },
		{ searchQueries: ['running shoes'], advertisers: ['@nike'], activeStatus: 'all', maxAdsPerQuery: 5 }],
	['meta_ads_search', { advertiser: 'Glossier', country: 'us', limit: 5 },
		{ advertisers: ['Glossier'], country: 'US', maxAdsPerQuery: 5 }],
	['amazon_products', { urls: ['https://www.amazon.de/s?k=kopfhoerer', 'https://www.amazon.de/dp/B0DCH8VDXF'], asins: ['B0DCH8VDXF'], marketplace: 'amazon.de' },
		{ categoryOrProductUrls: [{ url: 'https://www.amazon.de/s?k=kopfhoerer' }, { url: 'https://www.amazon.de/dp/B0DCH8VDXF' }], asins: ['B0DCH8VDXF'], domain: 'www.amazon.de', maxItemsPerStartUrl: 4 }],
];

for (const [name, args, input] of golden) {
	test(`golden payload: ${name} ${JSON.stringify(args).slice(0, 60)}`, async () => {
		const request = await sent(toolByName(name), args);
		assert.deepEqual(request.body, input);
	});
}

test('list fields accept commas, spaces, new lines and expression arrays; URL commas survive', async () => {
	assert.deepEqual(catalog.parseList('nasa, natgeo\n#travel  @duolingo'), ['nasa', 'natgeo', '#travel', '@duolingo']);
	assert.deepEqual(catalog.parseList('https://www.amazon.com/s?rh=n:1,p_72:2, B0DCH8VDXF'), ['https://www.amazon.com/s?rh=n:1,p_72:2', 'B0DCH8VDXF']);
	assert.deepEqual(catalog.parseList(['a, b', 'c']), ['a', 'b', 'c']);
	assert.deepEqual(catalog.parseList(''), []);
	const tool = toolByName('instagram_scrape');
	const { requests } = await runNode({
		params: { ...paramsFor(tool), targets: ['nasa', '#space'] },
		api: () => json(201, []),
	});
	assert.deepEqual(requests[0].body.usernames, ['nasa']);
	assert.deepEqual(requests[0].body.hashtags, ['space']);
});

test('user fields and filters: blank strings drop out so Actor defaults apply', async () => {
	const tool = toolByName('google_search');
	const request = await sent(tool, { query: '  crm  ' }, { filters: { country: '', site: '   ' } });
	assert.deepEqual(request.body, { queries: ['crm'], maxResults: 10, maxPagesPerQuery: 2 });
});

test('Fields option and Return All Raw Fields change the dataset fields Apify returns', async () => {
	const tool = toolByName('google_maps_search');
	let request = await sent(tool, tool.example, { options: { fields: 'title, phone ,website' } });
	assert.equal(request.qs.fields, 'title,phone,website');
	request = await sent(tool, tool.example, { options: { returnAllFields: true } });
	assert.equal(request.qs.fields, undefined);
});

// Optional cross-repo parity: point MCP_CATALOG at the MCP server's built dist/catalog.js.
test('parity with the MCP server catalog', { skip: !process.env.MCP_CATALOG && 'set MCP_CATALOG to run' }, async () => {
	const { tools: mcpTools } = await import(process.env.MCP_CATALOG);
	assert.deepEqual(mcpTools.map((tool) => tool.name), catalog.tools.map((tool) => tool.name));
	let cases = 0;
	for (const tool of catalog.tools) {
		const mcp = mcpTools.find((entry) => entry.name === tool.name);
		assert.equal(tool.actor, mcp.actor);
		assert.equal(tool.actorId, mcp.actorId);
		assert.equal(tool.unit, mcp.unit);
		assert.deepEqual(tool.limit, mcp.limit);
		assert.deepEqual(tool.owns, mcp.owns);
		assert.deepEqual(tool.required, mcp.required);
		assert.deepEqual(tool.oneOf, mcp.oneOf);
		assert.deepEqual(tool.longText, mcp.longText);
		assert.deepEqual(Object.keys(tool.params), Object.keys(mcp.params));
		for (const [name, param] of Object.entries(tool.params)) {
			if (param.choices) assert.deepEqual(param.choices.map(([value]) => value), mcp.params[name].enum, `${tool.name}.${name} choices`);
		}
		const bases = [tool.example, ...(tool.samples ?? [])];
		for (const base of bases) {
			const variants = [base];
			for (const [name, param] of Object.entries(tool.params)) for (const [value] of param.choices ?? []) variants.push({ ...base, [name]: value });
			for (const args of variants) {
				const limit = args.limit ?? tool.limit.default;
				assert.deepEqual(tool.build(args, limit), mcp.build(args, limit), `${tool.name} ${JSON.stringify(args)}`);
				assert.deepEqual(tool.fields(args), mcp.fields(args));
				cases += 1;
			}
		}
	}
	assert.ok(cases >= 200, `only ${cases} cases`);
});

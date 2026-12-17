// The twelve curated Preternix tools. Each tool exposes a few plain fields, maps them onto the
// Actor's native Apify input, and names the compact row fields returned by default.
// The mappings match the Preternix MCP server exactly; scripts/verify-live.mjs checks every
// mapping, choice and default field against the live public Apify Actors.

export type Args = Record<string, unknown>;
export type Input = Record<string, unknown>;

export type ParamKind = 'string' | 'list' | 'integer' | 'boolean' | 'choice';

export interface Param {
	kind: ParamKind;
	/** Label in the n8n form. */
	label: string;
	description: string;
	/** Shown on the node form; otherwise the field sits under Filters. */
	main?: boolean;
	placeholder?: string;
	/** Allowed values for a choice, in display order, with their n8n labels. */
	choices?: ReadonlyArray<readonly [value: string | number, label: string]>;
	/** Default for a choice shown on the main form. */
	default?: string | number;
	minimum?: number;
	maximum?: number;
	/** Regular expression a string must match. */
	pattern?: string;
	/** Most entries in a list. */
	maxItems?: number;
}

export interface ToolSpec {
	name: string;
	title: string;
	/** n8n Resource value. */
	resource: string;
	/** n8n Operation value and labels. */
	operation: string;
	operationName: string;
	action: string;
	/** Store name, `deepmine/<slug>`: shown in output and docs. */
	actor: string;
	/** Apify Actor ID. Runs go to this ID, so a Store username or slug change never breaks a workflow. */
	actorId: string;
	/** What one billed result is, plural. */
	unit: string;
	summary: string;
	params: Record<string, Param>;
	required?: string[];
	/** At least one of these fields must be given. */
	oneOf?: string[];
	limit: { default: number; max: number };
	/** Native input fields set from the curated fields; Extra Input cannot change them. */
	owns: string[];
	build(args: Args, limit: number): Input;
	/** Default compact fields for each row. */
	fields(args: Args): string[];
	/** Character caps for long text fields (all other text is capped at TEXT_CAP). */
	longText?: Record<string, number>;
	/** Valid arguments used in the README, tests and the live check. */
	example: Args;
	/** More arguments so the live check covers every field and choice. */
	samples?: Args[];
}

const LIST_MAX = 10;

const str = (label: string, description: string, extra: Partial<Param> = {}): Param => ({ kind: 'string', label, description, ...extra });
const int = (label: string, description: string, minimum: number, maximum?: number): Param => ({
	kind: 'integer', label, description, minimum, ...(maximum === undefined ? {} : { maximum }),
});
const bool = (label: string, description: string): Param => ({ kind: 'boolean', label, description });
const choice = (
	label: string, description: string, choices: ReadonlyArray<readonly [string | number, string]>, extra: Partial<Param> = {},
): Param => ({ kind: 'choice', label, description, choices, ...extra });
const list = (label: string, description: string, extra: Partial<Param> = {}): Param => ({
	kind: 'list', label, description, maxItems: LIST_MAX, ...extra,
});

const text = (value: unknown) => (typeof value === 'string' ? value.trim() || undefined : undefined);
export const texts = (value: unknown) => (Array.isArray(value) ? value.map((entry) => String(entry).trim()).filter(Boolean) : []);
const isUrl = (value: string) => /^https?:\/\//i.test(value);
/** Drop unset values so the Actor keeps its own defaults. */
const clean = (input: Input): Input => Object.fromEntries(Object.entries(input).filter(([, value]) => (
	value !== undefined && !(Array.isArray(value) && value.length === 0)
)));
/** Split a total limit across inputs so the run never bills more than limit (or one per input). */
const share = (limit: number, inputs: number) => Math.max(1, Math.floor(limit / Math.max(1, inputs)));

/** Sort targets into usernames, hashtags and URLs. */
function targets(value: unknown) {
	const urls: string[] = [], tags: string[] = [], users: string[] = [];
	for (const entry of texts(value)) {
		if (isUrl(entry)) urls.push(entry);
		else if (entry.startsWith('#')) tags.push(entry.slice(1));
		else users.push(entry.replace(/^@/, ''));
	}
	return { urls, tags, users };
}

const minStars: Record<number, string> = { 2: 'two', 2.5: 'twoAndHalf', 3: 'three', 3.5: 'threeAndHalf', 4: 'four', 4.5: 'fourAndHalf' };

// One vocabulary across operations, the same as the MCP server: Posted Within (period) is a fixed
// window, Posted After (postedAfter) a free date or age, and Sort By uses the same values everywhere.
const PERIOD_LABELS: Record<string, string> = {
	hour: 'Past Hour', day: 'Past Day', week: 'Past Week', month: 'Past Month', '3months': 'Past 3 Months', '6months': 'Past 6 Months', year: 'Past Year', all: 'All Time',
};
const SORT_LABELS: Record<string, string> = {
	relevance: 'Relevance', hot: 'Hot', newest: 'Newest', top: 'Top', views: 'Most Views', likes: 'Most Likes', comments: 'Most Comments',
};
const periodChoice = (description: string, values: readonly string[], extra: Partial<Param> = {}) => choice(
	'Posted Within', description, values.map((value) => [value, PERIOD_LABELS[value] ?? value] as const), extra,
);
const sortChoice = (values: readonly string[]) => choice('Sort By', 'Result order', values.map((value) => [value, SORT_LABELS[value] ?? value] as const));
const postedAfter = (what: string) => str('Posted After', `Only ${what} after this date or age, e.g. 7 days or 2026-01-31`, { placeholder: '7 days' });
const SOCIAL_PERIODS = ['day', 'week', 'month', '3months', '6months'] as const;
const tiktokPeriod: Record<string, string> = { day: 'today', week: 'thisWeek', month: 'thisMonth', '3months': '3months', '6months': '6months' };
const reelDays: Record<string, number> = { day: 1, week: 7, month: 30, '3months': 90, '6months': 180 };
const videoSort: Record<string, string> = { relevance: 'relevance', newest: 'mostRecent', views: 'mostViews', likes: 'mostLikes' };
const reelSort: Record<string, string> = { relevance: 'relevance', newest: 'newest', views: 'most_viewed', likes: 'most_liked' };
const jobPeriod: Record<string, string> = { hour: 'pastHour', day: 'past24Hours', week: 'pastWeek', month: 'pastMonth', all: 'anyTime' };
const pick = (map: Record<string, string>, value: unknown) => (typeof value === 'string' ? map[value] : undefined);

const igFields = {
	posts: ['url', 'type', 'caption', 'ownerUsername', 'likesCount', 'commentsCount', 'videoPlayCount', 'timestamp', 'hashtags', 'locationName'],
	profile: ['username', 'fullName', 'biography', 'followersCount', 'followsCount', 'postsCount', 'isVerified', 'businessCategoryName', 'externalUrl', 'contactEmail', 'engagementRate', 'profileUrl'],
	comments: ['text', 'ownerUsername', 'likesCount', 'repliesCount', 'timestamp', 'postUrl', 'commentUrl'],
};

export const tools: ToolSpec[] = [
	{
		name: 'google_maps_search',
		title: 'Google Maps Search',
		resource: 'googleMaps',
		operation: 'searchPlaces',
		operationName: 'Search Places',
		action: 'Search places on Google Maps',
		actor: 'deepmine/google-maps-scraper',
		actorId: 'tCSAxbHnQ5BBxJOFK',
		unit: 'places',
		summary: 'Find businesses by name or category and location. Results include ratings and available contact details.',
		params: {
			query: str('Search For', 'Business name or category, such as dentist', { main: true, placeholder: 'coffee shops' }),
			location: str('Location', 'City, region or country, e.g. Austin, TX', { main: true, placeholder: 'Austin, TX, USA' }),
			minRating: choice('Minimum Rating', 'Only places with at least this star rating', [
				[2, '2+ Stars'], [2.5, '2.5+ Stars'], [3, '3+ Stars'], [3.5, '3.5+ Stars'], [4, '4+ Stars'], [4.5, '4.5+ Stars'],
			]),
			onlyWithEmail: bool('Only With Email', 'Whether to keep only places with an email on their website'),
		},
		required: ['query'],
		limit: { default: 10, max: 100 },
		owns: ['searchStringsArray', 'locationQuery', 'maxCrawledPlacesPerSearch', 'placeMinimumStars', 'onlyWithEmail'],
		build: (args, limit) => clean({
			searchStringsArray: [text(args.query)],
			locationQuery: text(args.location),
			maxCrawledPlacesPerSearch: limit,
			placeMinimumStars: typeof args.minRating === 'number' ? minStars[args.minRating] : undefined,
			onlyWithEmail: args.onlyWithEmail,
		}),
		fields: () => ['title', 'categoryName', 'address', 'city', 'phone', 'website', 'emails', 'totalScore', 'reviewsCount', 'url'],
		example: { query: 'coffee shops', location: 'Austin, TX, USA', limit: 5 },
		samples: [{ query: 'dentist', location: 'Boise, ID', minRating: 4.5, onlyWithEmail: true }],
	},
	{
		name: 'google_search',
		title: 'Google Search',
		resource: 'googleSearch',
		operation: 'search',
		operationName: 'Search',
		action: 'Search Google results',
		actor: 'deepmine/google-search-scraper',
		actorId: 'uc5ZtP1Rj3ehlCb5K',
		unit: 'results',
		summary: 'Search Google for organic results (title, URL, snippet, date) plus the AI Overview when shown.',
		params: {
			query: str('Search For', 'Query or search operator, such as site:example.com pricing', { main: true, placeholder: 'best crm for startups' }),
			country: str('Country', 'Two-letter country code, e.g. us', { pattern: '^[A-Za-z]{2}$', placeholder: 'us' }),
			language: str('Language', 'Language code, e.g. en', { placeholder: 'en' }),
			site: str('Site', 'Only results from this domain', { placeholder: 'example.com' }),
			period: periodChoice('Only results from this period', ['hour', 'day', 'week', 'month', 'year']),
		},
		required: ['query'],
		limit: { default: 10, max: 100 },
		owns: ['queries', 'maxResults', 'maxPagesPerQuery', 'countryCode', 'languageCode', 'site', 'dateRange'],
		build: (args, limit) => clean({
			queries: [text(args.query)],
			maxResults: limit,
			maxPagesPerQuery: Math.ceil(limit / 9),
			countryCode: text(args.country)?.toLowerCase(),
			languageCode: text(args.language),
			site: text(args.site),
			dateRange: args.period,
		}),
		fields: () => ['position', 'title', 'url', 'domain', 'description', 'date', 'aiOverview', 'relatedQueries'],
		longText: { aiOverview: 1200 },
		example: { query: 'best crm for startups', limit: 10 },
		samples: [{ query: 'pricing', country: 'DE', language: 'de', site: 'hubspot.com', period: 'month' }],
	},
	{
		name: 'instagram_reels_search',
		title: 'Instagram Reels Search',
		resource: 'instagram',
		operation: 'searchReels',
		operationName: 'Search Reels',
		action: 'Search Instagram reels',
		actor: 'deepmine/instagram-reels-search',
		actorId: 'snzcjRT2aFXVctn7N',
		unit: 'reels',
		summary: 'Discover Instagram Reels on a topic by keyword or #hashtag, with plays, likes, creator, sound and transcript. For known accounts or URLs use Scrape Profiles, Posts or Comments.',
		params: {
			query: str('Search For', 'Keyword, #hashtag or topic', { main: true, placeholder: 'home workout' }),
			sort: sortChoice(Object.keys(reelSort)),
			period: periodChoice('Only reels from this period', SOCIAL_PERIODS),
			minPlays: int('Minimum Plays', 'Only reels with at least this many plays', 0),
			includeTranscript: bool('Include Transcript', 'Whether to include a transcript when available at no extra charge'),
		},
		required: ['query'],
		limit: { default: 10, max: 100 },
		owns: ['keywords', 'maxResultsPerKeyword', 'maxResults', 'sortBy', 'maxAgeDays', 'minPlays', 'includeTranscript'],
		build: (args, limit) => clean({
			keywords: [text(args.query)],
			maxResultsPerKeyword: limit,
			maxResults: limit,
			sortBy: pick(reelSort, args.sort),
			maxAgeDays: typeof args.period === 'string' ? reelDays[args.period] : undefined,
			minPlays: args.minPlays,
			includeTranscript: args.includeTranscript,
		}),
		fields: () => ['reelUrl', 'caption', 'plays', 'likes', 'comments', 'authorUsername', 'authorFollowers', 'audioTitle', 'postedAt', 'transcript'],
		longText: { transcript: 3000 },
		example: { query: 'home workout', sort: 'views', period: 'month', limit: 10 },
		samples: [{ query: '#skincare', minPlays: 10000, includeTranscript: true }],
	},
	{
		name: 'instagram_scrape',
		title: 'Instagram Scrape',
		resource: 'instagram',
		operation: 'scrape',
		operationName: 'Scrape Profiles, Posts or Comments',
		action: 'Scrape Instagram profiles, posts or comments',
		actor: 'deepmine/instagram-scraper',
		actorId: 'wUmOKV5HV0IaQ4r4d',
		unit: 'results',
		summary: 'Read known Instagram accounts, #hashtags or post URLs: posts, reels, profile details or comments. To discover Reels by keyword use Search Reels.',
		params: {
			targets: list('Targets', 'Usernames, #hashtags, or profile, post or reel URLs. Separate entries with commas or new lines.', {
				main: true, placeholder: 'nasa, #travel, https://www.instagram.com/p/...',
			}),
			type: choice('Return', 'What to return; Comments needs post or reel URLs', [
				['posts', 'Posts'], ['reels', 'Reels'], ['profile', 'Profile Details'], ['comments', 'Comments'],
			], { main: true, default: 'posts' }),
			postedAfter: postedAfter('items'),
		},
		required: ['targets'],
		limit: { default: 10, max: 100 },
		owns: ['usernames', 'hashtags', 'directUrls', 'resultsType', 'resultsLimit', 'maxResults', 'onlyPostsNewerThan'],
		build: (args, limit) => {
			const { urls, tags, users } = targets(args.targets);
			const type = String(args.type ?? 'posts');
			return clean({
				usernames: users, hashtags: tags, directUrls: urls,
				resultsType: type === 'profile' ? 'details' : type,
				resultsLimit: limit,
				maxResults: limit,
				onlyPostsNewerThan: text(args.postedAfter),
			});
		},
		fields: (args) => (args.type === 'profile' ? igFields.profile : args.type === 'comments' ? igFields.comments : igFields.posts),
		example: { targets: ['nasa'], type: 'posts', limit: 5 },
		samples: [
			{ targets: ['@natgeo', '#travel', 'https://www.instagram.com/p/DLNsnpUTdVS/'], type: 'reels', postedAfter: '7 days' },
			{ targets: ['glossier'], type: 'profile' },
			{ targets: ['https://www.instagram.com/p/DLNsnpUTdVS/'], type: 'comments' },
		],
	},
	{
		name: 'tiktok_search',
		title: 'TikTok Search',
		resource: 'tiktok',
		operation: 'searchVideos',
		operationName: 'Search Videos',
		action: 'Search TikTok videos',
		actor: 'deepmine/tiktok-search-api',
		actorId: '1SpIR6vF0cL8oUfaU',
		unit: 'videos',
		summary: 'Discover TikTok videos on a topic by keyword or #hashtag, with views, likes, creator, sound and transcript. For known accounts or URLs use Scrape Profiles or Hashtags.',
		params: {
			query: str('Search For', 'Keyword or #hashtag', { main: true, placeholder: 'specialty coffee' }),
			sort: sortChoice(Object.keys(videoSort)),
			period: periodChoice('Only videos from this period', SOCIAL_PERIODS),
			minPlays: int('Minimum Views', 'Only videos with at least this many views', 0),
			includeTranscript: bool('Include Transcript', 'Whether to include available captions as text at no extra charge'),
		},
		required: ['query'],
		limit: { default: 10, max: 100 },
		owns: ['keywords', 'hashtags', 'maxVideosPerKeyword', 'maxVideosTotal', 'sortOrder', 'datePosted', 'minPlays', 'includeTranscripts'],
		build: (args, limit) => {
			const query = text(args.query) ?? '';
			const tag = /^#\S+$/.test(query);
			return clean({
				keywords: tag ? undefined : [query],
				hashtags: tag ? [query.slice(1)] : undefined,
				maxVideosPerKeyword: limit,
				maxVideosTotal: limit,
				sortOrder: pick(videoSort, args.sort),
				datePosted: pick(tiktokPeriod, args.period),
				minPlays: args.minPlays,
				includeTranscripts: args.includeTranscript,
			});
		},
		fields: () => ['url', 'desc', 'author', 'followers', 'plays', 'likes', 'comments', 'shares', 'createdAt', 'musicTitle', 'transcript'],
		longText: { transcript: 3000 },
		example: { query: 'specialty coffee', sort: 'views', period: 'month', limit: 10 },
		samples: [{ query: '#booktok', minPlays: 100000, includeTranscript: true }],
	},
	{
		name: 'tiktok_scrape',
		title: 'TikTok Scrape',
		resource: 'tiktok',
		operation: 'scrape',
		operationName: 'Scrape Profiles or Hashtags',
		action: 'Scrape TikTok profiles, hashtags or videos',
		actor: 'deepmine/tiktok-scraper',
		actorId: 'vWLDh80tLmggRWba3',
		unit: 'videos',
		summary: 'Read videos from known TikTok accounts, #hashtags or video URLs, with plays, likes, creator and music. To discover videos by keyword use Search Videos.',
		params: {
			targets: list('Targets', '@usernames, #hashtags, or TikTok URLs. Separate entries with commas or new lines.', {
				main: true, placeholder: '@duolingo, #booktok',
			}),
			postedAfter: postedAfter('videos from accounts'),
		},
		required: ['targets'],
		limit: { default: 10, max: 100 },
		owns: ['profiles', 'hashtags', 'startUrls', 'resultsPerInput', 'postedAfter'],
		build: (args, limit) => {
			const { urls, tags, users } = targets(args.targets);
			return clean({
				profiles: users, hashtags: tags, startUrls: urls,
				resultsPerInput: share(limit, urls.length + tags.length + users.length),
				postedAfter: text(args.postedAfter),
			});
		},
		fields: () => ['url', 'caption', 'creator', 'followers', 'plays', 'likes', 'comments', 'shares', 'postedAt', 'music'],
		example: { targets: ['@duolingo'], postedAfter: '30 days', limit: 5 },
		samples: [{ targets: ['ryanair', '#booktok', 'https://www.tiktok.com/@zachking'] }],
	},
	{
		name: 'youtube_scrape',
		title: 'YouTube Scrape',
		resource: 'youtube',
		operation: 'scrapeVideos',
		operationName: 'Scrape Videos',
		action: 'Scrape YouTube videos',
		actor: 'deepmine/youtube-scraper',
		actorId: '5VwXmeTWZgeo0fxXf',
		unit: 'videos',
		summary: 'Get YouTube videos, Shorts or streams with views, likes and channel, by search or from channel, playlist or video URLs. For spoken text use Get Transcripts.',
		params: {
			query: str('Search For', 'Topic to search for. Leave blank to use only URLs.', { main: true, placeholder: 'home espresso' }),
			urls: list('URLs', 'Channel, @handle, playlist or video URLs. Separate entries with commas or new lines.', {
				main: true, placeholder: 'https://www.youtube.com/@TED',
			}),
			type: choice('Content Type', 'Which kind of video to return', [
				['videos', 'Videos'], ['shorts', 'Shorts'], ['streams', 'Streams'],
			], { main: true, default: 'videos' }),
			sort: sortChoice(['relevance', 'newest', 'views']),
			postedAfter: postedAfter('videos'),
		},
		oneOf: ['query', 'urls'],
		limit: { default: 10, max: 100 },
		owns: ['searchQueries', 'startUrls', 'maxResults', 'maxResultsShorts', 'maxResultStreams', 'sortingOrder', 'sortVideosBy', 'oldestPostDate'],
		build: (args, limit) => {
			const query = text(args.query);
			const urls = texts(args.urls);
			const each = share(limit, urls.length + (query ? 1 : 0));
			const type = String(args.type ?? 'videos');
			return clean({
				searchQueries: query ? [query] : undefined,
				startUrls: urls.map((url) => ({ url })),
				maxResults: type === 'videos' ? each : 0,
				maxResultsShorts: type === 'shorts' ? each : 0,
				maxResultStreams: type === 'streams' ? each : 0,
				sortingOrder: query ? pick({ newest: 'date', views: 'views' }, args.sort) : undefined,
				sortVideosBy: urls.length ? pick({ newest: 'NEWEST', views: 'POPULAR' }, args.sort) : undefined,
				oldestPostDate: text(args.postedAfter),
			});
		},
		fields: () => ['title', 'url', 'channelName', 'numberOfSubscribers', 'viewCount', 'likes', 'commentsCount', 'date', 'duration', 'text'],
		example: { query: 'home espresso', sort: 'views', limit: 5 },
		samples: [
			{ urls: ['https://www.youtube.com/@TED'], type: 'shorts', sort: 'newest', postedAfter: '30 days' },
			{ query: 'web scraping', urls: ['https://www.youtube.com/@ycombinator'], type: 'streams', sort: 'relevance' },
		],
	},
	{
		name: 'youtube_transcripts',
		title: 'YouTube Transcripts',
		resource: 'youtube',
		operation: 'getTranscripts',
		operationName: 'Get Transcripts',
		action: 'Get YouTube transcripts',
		actor: 'deepmine/youtube-captions-api',
		actorId: 'NT1UycXdUM4S3eSxK',
		unit: 'transcripts',
		summary: 'Read captions from videos, channels, playlists or search results. Turn off Compact Output to keep long transcripts intact.',
		params: {
			urls: list('URLs', 'Video, channel or playlist URLs, or video IDs. Separate entries with commas or new lines.', {
				main: true, placeholder: 'https://www.youtube.com/watch?v=...',
			}),
			query: str('Search For', 'Transcribe the top matches for this query. Leave blank to use only URLs.', { main: true }),
			language: str('Language', 'Language code, e.g. en; translates if needed', { placeholder: 'en' }),
		},
		oneOf: ['urls', 'query'],
		limit: { default: 5, max: 25 },
		owns: ['urls', 'searchQueries', 'maxVideos', 'languages'],
		build: (args, limit) => {
			const urls = texts(args.urls);
			const query = text(args.query);
			const language = text(args.language);
			return clean({
				urls,
				searchQueries: query ? [query] : undefined,
				maxVideos: share(limit, urls.length + (query ? 1 : 0)),
				languages: language ? [language] : undefined,
				outputFormat: 'text',
			});
		},
		fields: () => ['title', 'videoUrl', 'channelName', 'language', 'isAutoGenerated', 'duration', 'viewCount', 'publishedAt', 'wordCount', 'transcriptText'],
		longText: { transcriptText: 15000 },
		example: { urls: ['https://www.youtube.com/watch?v=9bZkp7q19f0'], language: 'en' },
		samples: [{ query: 'python tutorial', urls: ['https://www.youtube.com/@TED'] }],
	},
	{
		name: 'reddit_search',
		title: 'Reddit Search',
		resource: 'reddit',
		operation: 'search',
		operationName: 'Search Posts',
		action: 'Search Reddit posts',
		actor: 'deepmine/reddit-scraper',
		actorId: 'avf0RUdxmNzcfNrQL',
		unit: 'results',
		summary: "Search Reddit posts by keyword, or list a subreddit's posts, with score, comment count and text.",
		params: {
			query: str('Search For', 'Keywords to match. Leave blank to list posts from a subreddit.', { main: true, placeholder: 'best crm for startups' }),
			subreddit: str('Subreddit', 'Limit the search to one community, such as r/startups', { main: true, placeholder: 'r/startups' }),
			sort: sortChoice(['relevance', 'hot', 'newest', 'top', 'comments']),
			period: periodChoice('Only posts from this period', ['hour', 'day', 'week', 'month', 'year', 'all']),
		},
		oneOf: ['query', 'subreddit'],
		limit: { default: 10, max: 100 },
		owns: ['searches', 'subreddits', 'withinSubreddit', 'sort', 'searchSort', 'time', 'searchTime', 'maxResults', 'maxItemsPerSource'],
		build: (args, limit) => {
			const query = text(args.query);
			const subreddit = text(args.subreddit)?.replace(/^\/?r\//i, '');
			const sort = args.sort === 'newest' ? 'new' : text(args.sort);
			return clean(query ? {
				searches: [query], withinSubreddit: subreddit, searchSort: sort, searchTime: args.period,
				maxResults: limit, maxItemsPerSource: limit,
			} : {
				subreddits: [subreddit], sort: sort === 'relevance' ? 'hot' : sort, time: args.period,
				maxResults: limit, maxItemsPerSource: limit,
			});
		},
		fields: () => ['title', 'body', 'communityName', 'username', 'upVotes', 'commentsCount', 'createdAt', 'url'],
		example: { query: 'best crm for startups', sort: 'top', period: 'year', limit: 10 },
		samples: [
			{ subreddit: 'r/startups', sort: 'relevance', period: 'week' },
			{ query: 'pricing', subreddit: 'SaaS', sort: 'comments', period: 'all' },
			{ subreddit: 'python', sort: 'hot', period: 'hour' },
			{ subreddit: 'python', sort: 'newest', period: 'day' },
		],
	},
	{
		name: 'linkedin_jobs_search',
		title: 'LinkedIn Jobs Search',
		resource: 'linkedinJobs',
		operation: 'search',
		operationName: 'Search Jobs',
		action: 'Search LinkedIn jobs',
		actor: 'deepmine/linkedin-jobs-search',
		actorId: '0IXbIKrdAJaQ1rQVM',
		unit: 'jobs',
		summary: 'Find LinkedIn job postings by title or skill and location, with company, salary, seniority, workplace type and description.',
		params: {
			query: str('Search For', 'Job title or skills. Give a search, a location, or both.', { main: true, placeholder: 'data engineer' }),
			location: str('Location', 'Country, state or city', { main: true, placeholder: 'United States' }),
			period: periodChoice('How recent the jobs are', Object.keys(jobPeriod), { main: true, default: 'week' }),
			workplace: choice('Workplace', 'Only this workplace type', [['remote', 'Remote'], ['hybrid', 'Hybrid'], ['onsite', 'On-Site']]),
		},
		oneOf: ['query', 'location'],
		limit: { default: 10, max: 100 },
		owns: ['keywords', 'location', 'postedWithin', 'maxResults', 'maxTotalResults', 'workplaceTypes'],
		build: (args, limit) => clean({
			keywords: text(args.query),
			location: text(args.location),
			postedWithin: pick(jobPeriod, args.period ?? 'week'),
			maxResults: limit,
			maxTotalResults: limit,
			workplaceTypes: args.workplace ? [pick({ remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site' }, args.workplace)] : undefined,
		}),
		fields: () => ['title', 'company', 'location', 'salary', 'workplaceType', 'employmentType', 'seniority', 'postedAt', 'applicantsText', 'jobUrl', 'description'],
		example: { query: 'data engineer', location: 'United States', workplace: 'remote', limit: 10 },
		samples: [
			{ query: 'nurse', period: 'hour', workplace: 'onsite' },
			{ location: 'London, England, United Kingdom', period: 'all', workplace: 'hybrid' },
			{ query: 'python', period: 'day' },
			{ query: 'python', period: 'month' },
		],
	},
	{
		name: 'meta_ads_search',
		title: 'Meta Ads Search',
		resource: 'metaAds',
		operation: 'search',
		operationName: 'Search Ads',
		action: 'Search the Meta Ad Library',
		actor: 'deepmine/meta-ad-library',
		actorId: 'wzZZyjZ3cBiGxpCix',
		unit: 'ads',
		summary: 'Find Facebook and Instagram ads in the Meta Ad Library by keyword or advertiser, with ad text, landing page, platforms and run dates.',
		params: {
			query: str('Search For', 'Words to find in ads. Leave blank to search by advertiser alone.', { main: true, placeholder: 'protein powder' }),
			advertiser: str('Advertiser', 'Advertiser name, page URL or Instagram @handle', { main: true, placeholder: 'Glossier' }),
			country: str('Country', 'Two-letter country code, or ALL (default)', { pattern: '^([A-Za-z]{2}|ALL|all)$', placeholder: 'US' }),
			status: choice('Ad Status', 'Which ads to return (default active)', [['active', 'Active'], ['inactive', 'Inactive'], ['all', 'All']]),
		},
		oneOf: ['query', 'advertiser'],
		limit: { default: 10, max: 100 },
		owns: ['searchQueries', 'advertisers', 'country', 'activeStatus', 'maxAdsPerQuery'],
		build: (args, limit) => {
			const query = text(args.query);
			const advertiser = text(args.advertiser);
			return clean({
				searchQueries: query ? [query] : undefined,
				advertisers: advertiser ? [advertiser] : undefined,
				country: text(args.country)?.toUpperCase(),
				activeStatus: args.status,
				maxAdsPerQuery: share(limit, (query ? 1 : 0) + (advertiser ? 1 : 0)),
			});
		},
		fields: () => ['pageName', 'adText', 'headline', 'ctaText', 'landingUrl', 'format', 'platforms', 'isActive', 'startedAt', 'daysActive', 'adLibraryUrl'],
		example: { advertiser: 'Glossier', country: 'US', limit: 5 },
		samples: [
			{ query: 'protein powder', status: 'inactive', country: 'all' },
			{ query: 'running shoes', advertiser: '@nike', status: 'all' },
			{ query: 'crm', status: 'active' },
		],
	},
	{
		name: 'amazon_products',
		title: 'Amazon Products',
		resource: 'amazon',
		operation: 'getProducts',
		operationName: 'Get Products',
		action: 'Get Amazon products',
		actor: 'deepmine/amazon-scraper',
		actorId: 'GsN8igy4o34xIpKM8',
		unit: 'products',
		summary: 'Get Amazon products by search words, product or Best Sellers URLs, or ASINs, with price, rating, reviews, Best Sellers Rank and stock.',
		params: {
			query: str('Search For', 'Product keywords. Leave blank to use only URLs or ASINs.', { main: true, placeholder: 'wireless earbuds' }),
			urls: list('URLs', 'Product, search or Best Sellers URLs. Separate entries with new lines.', { main: true }),
			asins: list('ASINs', 'Product IDs. Separate entries with commas or new lines.', { main: true, placeholder: 'B0DCH8VDXF' }),
			marketplace: str('Marketplace', 'Amazon site, e.g. amazon.de (default amazon.com)', {
				pattern: '^(www\\.)?amazon\\.[a-z.]{2,8}$', placeholder: 'amazon.com',
			}),
		},
		oneOf: ['query', 'urls', 'asins'],
		limit: { default: 10, max: 100 },
		owns: ['keywords', 'categoryOrProductUrls', 'asins', 'domain', 'maxItemsPerStartUrl'],
		build: (args, limit) => {
			const query = text(args.query);
			const urls = texts(args.urls);
			const asins = texts(args.asins);
			const marketplace = text(args.marketplace);
			return clean({
				keywords: query ? [query] : undefined,
				categoryOrProductUrls: urls.map((url) => ({ url })),
				asins,
				domain: marketplace && !marketplace.startsWith('www.') ? `www.${marketplace}` : marketplace,
				// Each ASIN is one product, so searches share what is left of the limit.
				maxItemsPerStartUrl: share(limit - asins.length, urls.length + (query ? 1 : 0)),
			});
		},
		fields: () => ['title', 'asin', 'brand', 'price', 'stars', 'reviewsCount', 'bestsellerRank', 'inStock', 'monthlyPurchaseVolume', 'url'],
		example: { query: 'wireless earbuds', limit: 5 },
		samples: [{
			urls: ['https://www.amazon.de/s?k=kopfhoerer', 'https://www.amazon.de/dp/B0DCH8VDXF'], asins: ['B0DCH8VDXF'], marketplace: 'amazon.de',
		}],
	},
];

/** n8n Resource values with their labels, in menu order. */
export const resources: ReadonlyArray<readonly [value: string, label: string, description: string]> = [
	['amazon', 'Amazon', 'Products by search, URL or ASIN'],
	['googleMaps', 'Google Maps', 'Businesses with contacts and ratings'],
	['googleSearch', 'Google Search', 'Organic results and AI Overview'],
	['instagram', 'Instagram', 'Reels search, posts, profiles and comments'],
	['linkedinJobs', 'LinkedIn Jobs', 'Public job listings'],
	['metaAds', 'Meta Ads', 'Ads in the public Meta Ad Library'],
	['reddit', 'Reddit', 'Posts by keyword or subreddit'],
	['tiktok', 'TikTok', 'Video search, profiles and hashtags'],
	['youtube', 'YouTube', 'Videos, Shorts, streams and transcripts'],
];

export function findTool(resource: string, operation: string): ToolSpec | undefined {
	return tools.find((tool) => tool.resource === resource && tool.operation === operation);
}

/** True when a field is missing, blank, or a list with no entries. */
export const isBlank = (value: unknown) => value === undefined || value === null
	|| (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && texts(value).length === 0);

/** Most rows a run can bill: the limit, or one per input when a run has more inputs than its limit. */
export function rowCap(args: Args, limit: number): number {
	const inputs = ['targets', 'urls', 'asins'].reduce((count, key) => count + texts(args[key]).length, 0)
		+ ['query', 'advertiser', 'subreddit'].filter((key) => text(args[key])).length;
	return Math.max(limit, inputs);
}

/**
 * Split list text into entries. New lines and spaces always separate entries; commas separate
 * entries too, except inside URLs (Amazon and other sites use commas in their query strings).
 */
export function parseList(value: unknown): string[] {
	if (Array.isArray(value)) return value.flatMap((entry) => parseList(entry));
	if (value === undefined || value === null) return [];
	const out: string[] = [];
	for (const token of String(value).split(/\s+/)) {
		if (!token) continue;
		if (isUrl(token)) out.push(token.replace(/,+$/, ''));
		else out.push(...token.split(',').map((entry) => entry.trim()).filter(Boolean));
	}
	return out;
}

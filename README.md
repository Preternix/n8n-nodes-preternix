<a href="https://preternix.com"><img src="https://preternix.com/apple-touch-icon.png" alt="Preternix" width="56" height="56"></a>

# n8n-nodes-preternix

## Switch from Compass, Clockworks, Streamers or Apify in 10 seconds

**5x to 30x cheaper on the eight jobs below. $0 start fee. No login or cookies for the sites.** Swap one HTTP Request or Apify node for one Preternix node:

| Job | You use today | Node operation | Starter | Business | Cheaper |
|---|---|---|---:|---:|---:|
| Google Maps places | `compass/crawler-google-places` | Google Maps, Search Places | $3.00 to **$0.07** | $1.50 to **$0.05** | **30x** |
| Instagram posts | `apify/instagram-scraper` | Instagram, Scrape Profiles, Posts or Comments | $2.30 to **$0.08** | $1.50 to **$0.08** | **18x** |
| TikTok videos | `clockworks/tiktok-scraper` | TikTok, Scrape Profiles or Hashtags | $3.00 to **$0.17** | $1.70 to **$0.15** | **11x** |
| YouTube videos | `streamers/youtube-scraper` | YouTube, Scrape Videos | $3.00 to **$0.25** | $2.40 to **$0.19** | **11x** |
| LinkedIn jobs | `curious_coder/linkedin-jobs-scraper` | LinkedIn Jobs, Search Jobs | $1.00 to **$0.055** | $1.00 to **$0.049** | **18x** |
| Meta Ad Library ads | `curious_coder/facebook-ads-library-scraper` | Meta Ads, Search Ads | $0.75 to **$0.13** | $0.75 to **$0.10** | **5x** |
| Reddit posts | `automation-lab/reddit-scraper` | Reddit, Search Posts | $1.00 to **$0.07** | $0.60 to **$0.05** | **12x** |
| Amazon products | `junglee/Amazon-crawler` | Amazon, Get Products | $4.00 to **$0.25** | $3.00 to **$0.19** | **15x** |

USD per 1,000 results, Apify Store list prices checked December 24, 2026. "Cheaper" is the smallest gap over the Free, Starter, Scale and Business plans, rounded down, before start fees and add-ons.

Search Google Maps, collect social posts or fetch YouTube transcripts with one n8n node. Select one of 12 operations, set a spend cap and choose the columns you need. Each incoming item starts a separate run on your Apify account.

[n8n](https://n8n.io/) is a fair-code licensed workflow automation platform.

## Install

In n8n, open **Settings > Community Nodes**, select **Install**, and enter `n8n-nodes-preternix`. Then search for **Preternix** in the nodes panel.

See the n8n [community nodes guide](https://docs.n8n.io/integrations/community-nodes/installation/) for self-hosted and queue-mode setups.

## Credentials

Add a **Preternix Apify API** credential and paste your Apify API token from [Apify Console > Settings > API & Integrations](https://console.apify.com/account/integrations). The **Test** button checks the token against the Apify API. Runs bill that Apify account per result.

## First run

Connect **Manual Trigger** to **Preternix**. Select your credential, then **Google Maps** and **Search Places**. Set **Search For** to `dentist`, **Location** to `Austin, TX` and **Max Results** to `1`. Execute the node once. Inspect the place fields before connecting the next step. Choose **Single Summary Item** if the next step also needs to handle zero matches.

## Operations

| Resource | Operation | Fields | Filters | Default / max results | USD per 1,000 (Free / Business) |
| --- | --- | --- | --- | ---: | ---: |
| Google Maps | Search Places | Search For, Location | Minimum Rating, Only With Email | 10 / 100 | $0.07 / $0.05 |
| Google Search | Search | Search For | Country, Language, Site, Posted Within | 10 / 100 | $0.18 / $0.12 |
| Instagram | Search Reels | Search For | Sort By, Posted Within, Minimum Plays, Include Transcript | 10 / 100 | $0.65 / $0.49 |
| Instagram | Scrape Profiles, Posts or Comments | Targets, Return | Posted After | 10 / 100 | $0.08 / $0.08 |
| TikTok | Search Videos | Search For | Sort By, Posted Within, Minimum Views, Include Transcript | 10 / 100 | $0.15 / $0.12 |
| TikTok | Scrape Profiles or Hashtags | Targets | Posted After | 10 / 100 | $0.17 / $0.15 |
| YouTube | Scrape Videos | Search For, URLs, Content Type | Sort By, Posted After | 10 / 100 | $0.25 / $0.19 |
| YouTube | Get Transcripts | URLs, Search For | Language | 5 / 25 | $0.39 / $0.29 |
| Reddit | Search Posts | Search For, Subreddit | Sort By, Posted Within | 10 / 100 | $0.07 / $0.05 |
| LinkedIn Jobs | Search Jobs | Search For, Location, Posted Within | Workplace | 10 / 100 | $0.055 / $0.049 |
| Meta Ads | Search Ads | Search For, Advertiser | Country, Ad Status | 10 / 100 | $0.13 / $0.10 |
| Amazon | Get Products | Search For, URLs, ASINs | Marketplace | 10 / 100 | $0.25 / $0.19 |

Prices come from the Apify Store API on December 24, 2026, and include every feature listed (transcripts and LinkedIn company details too). The Store page of each Actor has the current price.

List fields (Targets, URLs, ASINs) take entries separated by commas, spaces or new lines, or an array from an expression. Commas inside URLs are kept.

The same filter means the same thing in every operation. **Posted Within** is a fixed window such as Past Week. **Posted After** takes a date or an age, such as 2026-01-31 or 7 days. **Sort By** uses Relevance, Newest, Most Views and Most Likes wherever the platform offers them.

**Which operation?** Use Instagram **Search Reels** or TikTok **Search Videos** to discover content on a topic. Use **Scrape Profiles, Posts or Comments** or **Scrape Profiles or Hashtags** for accounts and links you already have. Use YouTube **Get Transcripts** for what is said and **Scrape Videos** for views and likes.

## Common settings

- **Max Results**: the most results one run returns. Start with one row to check the output.
- **Spend Cap (USD)**: $1 by default. Each input item has its own cap. Ten items at the default cap can cost up to 10 USD. Lower **Max Results** if the estimate exceeds the cap.
- **Compact Output**: on by default. Rows keep the key fields only, drop empty values, and shorten long text and lists. Turn it off to keep the same fields untrimmed.
- **Run Mode**:
  - **Fast (Wait for Results)**: one request that waits for the run, up to Fast Timeout (120 s by default, max 240 s). Best for small runs. If the run reaches Fast Timeout, the node still returns the rows it saved, because Apify bills them.
  - **Long Run (Start and Poll)**: starts the run, checks on it until it ends, then pages through all its rows. Use it for big batches that take over 4 minutes. If the run hits Long Run Max Wait, the rows it saved are still returned. Stopping the workflow aborts the Apify run so it stops spending.

**Options**

- **Extra Actor Input**: any other native input field of the Actor, as JSON. Fields the node already sets are refused. An unknown field is refused with the closest valid name and the list of accepted fields.
- **Fields**: comma-separated row fields to return instead of the defaults.
- **Output**: One Item per Result (default), or a Single Summary Item with the rows, count, cost estimate and hints.
- **Return All Raw Fields**: every field the Actor saved, untrimmed.

## Output

Each result row becomes one n8n item, paired with the input item that produced it. The output pane shows the price per 1,000 results, an estimate for the run that counts every row it saved, and hints when rows were shortened, the run saved more rows than it returned, a Fields name does not exist, or nothing matched. Long transcripts share one size budget per run, so a big batch stays readable. With **Continue On Fail** on, an error becomes an item with an `error` field and the next item still runs.

The node also works as a tool for the n8n AI Agent.

## Errors

- **Timeout or lost connection**. Check [Apify runs](https://console.apify.com/actors/runs) for saved rows before retrying. A second run can incur another charge.
- **Token rejected**. Test the credential and check that the token has permission to run the Actor.
- **No items**. Select **Options > Output > Single Summary Item** to see the count and hints.

## Support

For help, bug reports, high-volume or enterprise use, email enterprise@preternix.com.

[Preternix](https://preternix.com). Web data infrastructure and applied compute systems.

## Development

```bash
npm ci
npm run build        # tsc plus icons and node metadata into dist/
npm test             # unit tests, no network
npm run lint         # n8n community node lint rules
npm run verify:live  # public, read-only Apify API checks by Actor ID: Store names, input fields, choices, output fields, prices
npm pack --dry-run   # the published tarball holds dist/ only
```

`npm run update:snapshot` refreshes the saved Actor prices and fields after a reviewed live change. Publishing is locked in `prepublishOnly`: only the `.github/workflows/publish.yml` GitHub Actions workflow can publish, through npm trusted publishing (OIDC, no token). It runs when a `v*` tag matching the package version is pushed.

## License

[MIT](LICENSE)

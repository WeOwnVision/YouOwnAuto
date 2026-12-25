# YourOwnAuto (Two-Origin Open Agentic Web Architecture)

**[Open the live site → youownauto.vercel.app](https://youownauto.vercel.app)**

The second site, [youownauto-audit.vercel.app](https://youownauto-audit.vercel.app), is the VIN audit agent that the main site calls. It is not the page to start from.

A browser-executed Open Agentic Web site for researching vehicle model years, built for Vercel deployment and the **Cognizant Open Agentic Web Challenge**, with reusable MIT-licensed infrastructure (`packages/agentic-claim-audit/`). Pick a brand, model and year to read public NHTSA and EPA data. YourOwnAuto is a hackathon project: every listing it shows is synthetic sample data from a fictional dealer, not a real car for sale. Buyer check adds an optional sample inventory and a dealer connector.

## YourOwnAuto Guide

Open the [YourOwnAuto Guide](https://youownauto.vercel.app/index.html#car-guide) on the live site. To run it on your own computer, run `npm run start:buyer` with Node 24 and go to `http://127.0.0.1:8080/index.html#car-guide`. The bottom bar on Research, All models, Listings, listing and model pages opens the same conversation. The original `buyer.html` link also opens the guide.

Start with something like “I’m learning to drive and parking on my street is tight. Which cars would you recommend?” The guide gives a first pick and alternatives, even before you share a budget or country. Each card explains **Why it fits** and a **Trade-off**. A follow-up question after the cards can help narrow the choices. Replies are in English, and exact US catalog matches link to their research pages. Check local prices, availability and equipment separately.

Before the chat model answers, the code finds up to 12 candidate models for the buyer's needs (`website_match_models`), and the chosen cars are checked live with `website_compare_models`. Under each suggested car the guide shows up to three of the site's synthetic sample listings of that model: no or minor damage, inside the budget and AWD need you stated, best condition first, each linking to its listing page, with a link to all of them on the Listings page. The guide's code makes this read (`website_search_listings`) after the reply, so it adds no model call and the chat model never chooses it. Questions about recalls, problems, safety or mpg, and "RAV4 or CR-V?", are answered from a live NHTSA and EPA read (`website_research_model`, `website_compare_models`), shown as a card under the answer. The code also chooses one of them to look at first, weighing year, mileage, damage, price and the model year's NHTSA recalls and complaints, and says why.

If an older reply only asked a question, select **Suggest cars and explain why** to use the same conversation. When an explicit request produces no usable cards, the guide retries the text once with the selected model. That extra call may incur a charge. It does not repeat photo analysis, VIN lookups or seller requests.

Use the paperclip to attach a VIN, a VIN photo or a drivetrain badge. **Try sample photos** stages both demo images. Sending a photo shares its re-encoded pixels, including any visible VIN, with Qwen via OpenRouter. Review the number and source before a lookup or choose **Skip lookup**. A badge alone cannot confirm AWD. Sample records are fictional.

Use **Chat model** beneath the title to choose Qwen 3.8 Flash, GPT-6 Luna, Claude Haiku 5.5 or Muse Ember 1.1. The selection stays with the tab. Photos always go to Qwen. The selected chat model receives recent messages, buyer preferences, the open vehicle and a brief check result. The guide keeps up to 20 completed turns in session storage, excluding photos, recognized VINs and API keys. **New chat** clears the conversation. The OpenRouter key you type in the guide is kept separately in this tab's session storage, so it survives reloads and page changes but disappears when the tab closes. It is never included in chat history or receipts.

The browser loads the published `carproof_concierge` network when a message is sent. Its runner calls `website_get_site_state` and checks matched recommendations with `website_search_models`. After approval, it loads and runs `carproof_audit_node` in the same browser. Sample checks share only the drive label with `website_compare_drivetrain`. Live checks use `website_batch_audit_vins` with the drivetrain scope. Expand **Agent activity** below a reply to inspect completed calls. **Skip lookup** leaves the partner out of the turn.

Opening the guide makes no model call. Each message can use a chat call and one read per photo. Charges depend on the model. The standalone site accepts an OpenRouter key. A local host can supply `advise(messages, model, maxTokens)` and `readPhoto(image)` to `startBuyerDemo` for server-side inference.

## Seller tools

**Max price (USD)** and **Drivetrain** reflect the chat’s stated budget and AWD requirement. Review or edit them before starting a check. When absent, the defaults are no price cap and any drivetrain. **Use demo criteria** restores the Cleveland scenario under $22,000 with AWD.

Choose **Seller tools** in the guide for the vehicle picker, dealer requests and detailed checks. The hosted buyer defaults to Qwen 3.8 Flash (`qwen/qwen3.8-flash`) when server-side models are enabled. The standalone preview starts with local rules. Select Qwen 3.8 Flash to run it with your own OpenRouter key. **Back to chat** returns to your conversation.

The picker covers the sample used-car market built from the bundled US catalog: 39 makes, 815 models and 9,014 listings from model year 2000 to 2026. Commercial and heavy-duty vehicles, concept cars and model year 2027 are left out because a used-car lot would not sell them. **Year**, **Make**, **Model** and **Engine** are separate. Picking a model from another year selects its nearest available year and shows a notice. Matching model pages preselect the vehicle. Engine options come from the EPA Test Car List. Use **Enter manually…** for missing engines or leave the preference blank. A manual note stays in the local draft and receipt. Confirm the engine with the seller.

The example dealer uses fictional VINs, prices, mileage, cities, damage records and drivetrain outcomes. It compares vehicles in the same body style and, when the seller claims AWD, against other AWD claims. The original seven-vehicle Cleveland scenario is preserved. These examples are for testing and do not describe actual vehicles for sale.

### Sample market data

Every listing is synthetic (`buyer/market.js`, `buyer/damage.js`, `buyer/sample-catalog.js`). Nothing is random: the same car always gets the same price, mileage, city and damage record.

- **Body style** is one of SUV, sedan, hatchback, coupe, convertible, wagon, pickup or minivan. NHTSA only says car, MPV or truck, so each model is mapped by hand.
- **Drivetrain** is mixed (front-wheel, rear-wheel, all-wheel, 4WD) by model. About one in nine AWD or 4WD claims is overstated so the VIN audit has conflicts to find.
- **Price** is a class price today, times a depreciation curve for the model year, adjusted for mileage and damage. A dozen reference models were checked against dealer asking prices and studies from November and December 2026 (CarWhere, iSeeCars, CarGurus, Cox Automotive and KBB), for example the RAV4, CX-5, F-150, Tacoma and 911. All other models follow their class. Prices range from about $2,200 to about $230,000.
- **Cities** are 94 US cities in all 50 states and DC.
- **Damage record** has two fields: `damageLevel` (none, minor, moderate, major) and `bodyWork`, the parts that are repainted or replaced out of 13 body panels. About 60% of cars have no or only minor damage. The listing page draws `bodyWork` as a top-down car diagram; the cards on the Listings page say it in words.

- **Popularity:** a used-car site shows many Camrys and few Maserati Ghiblis, so the number of listings per model year follows how popular the model is (`buyer/popularity.js`): about 40 best-selling used models (iSeeCars' most popular used cars, 2025 sales ranking) get 5 to 8 listings per model year between 2010 and 2025, about 200 other mainstream models get 2 or 3, and the rest get one or none. A shopper can compare several RAV4s of the same year; rare models stay in the market but with few years.
- **Engine, gearbox and fuel:** each listing carries an engine EPA tested for that model year (`data/engines.js`, built by `npm run build:engines` from the bundled EPA Test Car List): size, cylinders, rated horsepower, gearbox, and gasoline, hybrid, plug-in hybrid or electric. About 88% of listings have one; models EPA's list does not cover have none. The engine is a fictional listing attribute, not a VIN decode, and is not tied to the drivetrain claim.
- **Fuel economy:** each gasoline, diesel or hybrid engine carries city, highway and combined mpg, also shown as L/100 km. They come from EPA's own lab results in the Test Car List (median city FTP and highway HWY test of that engine, certification gasoline or diesel), turned into window-sticker figures with EPA's derived 5-cycle equations (40 CFR 600.210, revised for 2017 on). They are estimates, usually within 1–2 mpg of the sticker (2021 Camry 2.5: 28/39/32, the same as the sticker). Plug-in hybrids show their figure on gasoline; electric cars have none. The figures are in the bundled data, so they work while fueleconomy.gov is down. `search_listings` filters with `minMpg` and sorts with `mpg_desc`; the Listings page sorts by "Best fuel economy".
- **Differences between copies:** copies of one model year differ in mileage, city, damage record, price, engine and drivetrain claim.

Each listing is one fictional car. Photos on the cards and the listing page are of the model, from Wikimedia Commons, not of that car. `data/photos.js` comes from `npm run build:photos`; `npm run build:more-photos` fills in the listed models it misses. `npm run build:year-photos` (run last) adds photos by model year, so listings of one model do not all look the same. `npm run build:nhtsa-counts` refreshes the recall and complaint counts on the cards.

The launcher starts the main site, the independent VIN audit site on port 8081 and a sample dealer on port 8082. Run `npm test` for the offline tests. The two static sites can also run without this launcher. They include the same sample dealer in memory. Deploy both sites together for the new drivetrain scope.

1. Choose **Ask the seller** when you have no VIN or photo. **Message for your seller** prepares a request you can copy. Nothing is sent by copying. Select **VIN photo**, **AWD badge** or **No documents** for a dealer check. Qwen 3.8 Flash inspects the requested image. Other planners and **Local rules** use sample transcripts for the example dealer.
2. Choose **Use my evidence** to enter a VIN, add a VIN or badge photo, or combine them. A typed VIN alone requires no model. With permission, the browser re-encodes JPEG, PNG or WebP photos up to 10 MB each and sends them individually to Qwen via OpenRouter. Two distinct VINs in photos stop the lookup. An AWD badge alone cannot confirm the drivetrain.
3. **VIN source** lets you switch between **Sample data** and **Live NHTSA**. Live seller checks need a compatible dealer URL supplying real VINs. Use **Enter a VIN instead** to check your own evidence directly. Sample photos and example VINs belong in **Sample data**. A typed VIN must pass the North American check digit test.
4. The buyer approves each personal VIN lookup and any new seller VIN separately. The audit site checks up to five numbers per batch. **Compare vehicles** shows seller-side results. **Save receipts** exports records, observations and model decisions including VINs, excluding the image bytes. The SHA-256 digest checks VIN audit consistency against the search and receipts.
5. Model calls can incur charges. The static client sends the key directly to OpenRouter for this run. A host can provide server-side `decide` and `readPhoto` callbacks to `startBuyerDemo` in `tools/serve_buyer.mjs`. The former gets structured facts without VINs. The latter receives the selected JPEG including all visible text.

### Connecting a dealer

The optional dealer URL uses HTTPS or local HTTP. Provide CORS access to the buyer origin. The read-only extension expects `agent-manifest.json` with `actions.agentTools` and `actions.read` mapping each tool name to a same-directory JSON POST endpoint. The required `search_listings` receives `{"bodyStyle":"SUV"}` and returns `{ok, results, truncated}`. The optional `request_evidence` receives `{id, document}` and returns `{ok, id, type, transcription?}`. For Qwen photo requests the client adds `format: "image"`. A dealer can return `{ok, id, type: "photo", image}` with an inline JPEG data URL under 600,000 characters. External image URLs are not fetched. Use the listing ID to select a vehicle or leave it blank to target the first eligible SUV. See [the working sample](site-concierge/buyer/demo.js) for listing fields and responses. Only the selected dealer receives these queries.

## Architecture (1 Repo → 2 Vercel Static Projects)

1. **`site-concierge/` (Main research site — Vercel Project #1)**
   - One "Check a car" box on the home page: a model and year, several models to compare, a VIN, or listing text with a VIN to check a seller's claims. 39 brands with logos (Simple Icons) or initials. Models and years come from a bundled catalog (`site-concierge/data/catalog.js`, built from NHTSA vPIC: cars, SUVs/vans, pickups; 2000 to next year), with live vPIC lookup as a fallback. Rebuild it about monthly with `npm run build:catalog` (slow on purpose: NHTSA's CDN blocks bursts).
   - The answer is a short card: NHTSA recalls, owner complaints, 5-star crash rating and EPA mpg. The full report is on the model page. Compare 2–4 model years side by side.
   - Assistant tools: `get_site_state`, `list_models`, `search_models`, `research_model`, `compare_models`, `match_models`, `search_listings`, `get_listing`, `manage_compare`, `inspect_peer_agent`. VIN checks are delegated to `site-audit-node/` via `links.json` + consent card.
   - Offline `localStorage` cache (catalogs 7 days, reports 24 h, compare list, assistant history) and `ProvenanceGuard`.
   - See `site-concierge/FRONTEND_HANDOFF.md` for the HTML/CSS contract and `App.page` API.
2. **`site-audit-node/` (Public NHTSA VIN Audit Node — Vercel Project #2)**
   - Stateless VIN decoder + model-year data + `ClaimDiffEngine` (`audit_vin_live`, `batch_audit_vins`), shared as read-only bridge actions (`callerOrigins: ["*"]`).
3. **`packages/agentic-claim-audit/` (MIT Reusable Library)**
   - `VehicleResearch` (catalog, model-family name matching across NHTSA/EPA, research, compare), `NhtsaAuditor`, `ClaimDiffEngine`, `DynamicPeerResolver`, `ProvenanceGuard`. Edit here, then `npm run sync`.

Agent prompts live in each site's `.hocon`; run `npm run build:networks` after editing one.

## Run Locally (Two Origins on One Machine)

Run in two terminals using separate hostnames (`127.0.0.1` vs `localhost`) so BYOK cookies stay isolated:

```sh
# Terminal 1 — Main Buyer Concierge (http://127.0.0.1:8080/)
npm run start:concierge

# Terminal 2 — Independent NHTSA Audit Node (http://localhost:8081/)
npm run start:audit
```

To verify cross-origin discovery, bridge, and CORS while both are running:

```sh
npm run check:partner
```

After testing with your own key on `127.0.0.1` / `localhost`, select **Delete setup** under **⚙ AI model settings → Advanced settings (optional)** and close the tab.

## Run Tests

```sh
npm test
```

## Deploy to Vercel (2 Projects, 1 Account)

1. Create **Project 1** on Vercel from this repo with Root Directory = `site-audit-node` → e.g. `https://carproof-audit.vercel.app`.
2. Substitute the actual audit and main site origins below. The `--origin` option checks CORS and the bridge before updating the main network and allowed peer.
   ```sh
   npm run link:prod -- https://carproof-audit.vercel.app --origin https://carproof.vercel.app
   ```
   Use your actual two published HTTPS origins. The checked-in loopback configuration is for local development only. A public build with that configuration blocks live VIN checks before contacting the audit node; the Guide’s **Try sample VIN · no key** button still opens the consent step and uses local sample records. Sample results do not verify a real vehicle. Standalone VIN checks do not call the chat model.
3. Commit and create **Project 2** on Vercel from the same repo with Root Directory = `site-concierge` → e.g. `https://carproof.vercel.app`.
4. Ensure Vercel Production **Deployment Protection** is disabled so external browsers can fetch `agent-manifest.json`, `.network.json`, `links.json`, and `bridge/action-bridge.html`.

## Privacy & Data Flow

The standalone guide calls OpenRouter directly. The configured local preview proxies inference and keeps its key on the server. The separate audit origin receives approved VIN lookups. Research pages query public NHTSA and EPA endpoints. Catalogs, reports and the compare list use browser `localStorage`. Chat history uses `sessionStorage`.

## Trademarks

Brand names and logos are trademarks of their respective owners and are used only to identify vehicles. YourOwnAuto is not affiliated with or endorsed by any manufacturer. Logos: [Simple Icons](https://simpleicons.org) 16.40.0.

### Horsepower data
`npm run build:tcl` downloads the EPA Test Car List files (https://www.epa.gov/compliance-and-fuel-economy-data/data-cars-used-testing-fuel-economy, public domain)
into `.cache/epa-tcl/` and writes `site-concierge/data/tcl/<year>.js`, including the median raw lab mpg of each configuration's city and highway tests. Run `npm run build:engines` after it. Run it again when EPA publishes a new model year.

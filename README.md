# Amazon Inventory Updater

A browser-based tool for updating an Amazon inventory template. Source files and generated workbooks are processed locally, and the generated workbook is downloaded without being submitted to Amazon.

## Run the local companion

The two source-download buttons require the Node companion, which serves this page on loopback. You can use it locally or expose it securely through Cloudflare Tunnel and Access.

Requirements: Node.js 20.12 or newer and npm.

1. In this repository, run `npm install`.
2. Copy `.env.example` to `.env` and add the Amazon credentials described below.
3. Ensure the Google Drive folder is shared with anyone who has the link.
4. Start the companion with `npm start`.
5. Open [the local updater](http://127.0.0.1:4177/) in your browser.
6. The first file block automatically loads `~/Downloads/PriceAndQuantity (6).xlsm`. Run either download job; validated files are loaded into their matching slots automatically.
7. Click **Generate Updated File** after all three file slots are ready. This downloads the updated workbook locally.

The service binds only to `127.0.0.1`. The Google Drive job reads the public folder listing and downloads the latest CSV directly over HTTPS without opening a browser, then loads it into the stock-file slot and saves a validated copy to `~/Downloads/Amazon-Inventory-Tool/drive-stock-latest.csv`. The Amazon report is kept in memory only and is never written to disk, including temporary files.

## Dropshipper page

The supplied offline generator is available separately at [http://127.0.0.1:4177/dropshipper](http://127.0.0.1:4177/dropshipper) (also `/dropshipper.html`). The existing automated page remains at `/`. This page requires the user to select all three files manually and generates a local download; it does not use the Amazon/Drive download jobs or upload files.

On Cloudflare Pages, the page is available at `/dropshipper`; the root route continues to serve the existing page.

## Amazon SP-API setup

The Amazon job uses the official Selling Partner API, not Seller Central browser automation. It requests a fresh `GET_MERCHANT_LISTINGS_ALL_DATA` report for India (`A21TJRUUN4KGV`) from the EU endpoint, polls until the report is `DONE`, downloads its document over HTTPS, decompresses GZIP when specified, and validates the SKU and Price columns.

SP-API is not anonymous. Before using the job, you need:

- A registered SP-API application authorized by the seller.
- An LWA client ID and client secret for that app.
- A seller-authorized LWA refresh token.
- A role supported by `GET_MERCHANT_LISTINGS_ALL_DATA`, such as Product Listing or Inventory and Order Tracking, enabled for the app and authorization.

Copy `.env.example` to `.env` and fill in `SP_API_LWA_CLIENT_ID`, `SP_API_LWA_CLIENT_SECRET`, and `SP_API_REFRESH_TOKEN`. The companion reads this local file at startup. `.env` is ignored by Git; do not share these values in chat or commit them. If configuration is missing or Amazon rejects it, the Amazon job reports an actionable error without displaying secrets or access tokens.

The companion itself never collects credentials. It exchanges the local refresh token for a short-lived access token in memory and does not persist the token or report document. Amazon report documents must not be stored on disk. The browser page receives the validated report through the local companion and loads it into the existing listing-file slot.

## Google Drive

The Google Drive job uses the public `embeddedfolderview` listing and direct HTTPS file downloads. It checks Drive's `Last-Modified` dates, selects the uniquely latest CSV, validates SKU and On hand (current), saves a copy to the Downloads subfolder, and loads the file into the stock-file slot. No browser window or Google sign-in session is used; the folder and file must be publicly accessible to anyone with the link.

## Validation and limitations

- Amazon requests a new report for the current job. Google Drive requires readable modified dates, chooses the newest CSV, and rejects future dates or ties rather than guessing.
- Amazon's report must contain compatible SKU and Price columns. The seller app must be authorized for a supported report role and India marketplace.
- Amazon and Google can change API or page behavior. Amazon API errors are reported without exposing response bodies, tokens, or pre-signed document URLs. Google Drive UI changes that make a row or Download action ambiguous stop that job.
- The existing manual file pickers remain available. The Amazon template picker and generator behavior are unchanged.
- The Pages Functions deployment runs the download APIs server-side. Amazon credentials are Pages secrets, the fixed workbook is read from private R2 storage, and downloaded reports/CSVs are validated in the browser before use. The local companion remains available for local workflows.

## Deploy the full app with Cloudflare Pages Functions

Cloudflare Pages can host the pages and their API functions together; a custom domain and always-on Node server are not required. The Pages Functions directory is at the repository root in `functions/`, and `npm run build` creates the static files in `dist/`.

1. Push this repository to GitHub and connect it in **Workers & Pages** → **Create application** → **Pages** → **Connect to Git**.
2. Set the Pages build configuration:
   - **Framework preset:** None
   - **Install command:** `npm ci`
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
3. In the Pages project settings under **Variables and Secrets**, add these encrypted production secrets for Functions:
   - `SP_API_LWA_CLIENT_ID`
   - `SP_API_LWA_CLIENT_SECRET`
   - `SP_API_REFRESH_TOKEN`
   - `APP_PASSWORD` — use a strong ASCII password of at least 20 characters. The site uses browser HTTP Basic authentication; enter `inventory` as the username when prompted.
4. Create a **private** R2 bucket. Add an R2 bucket binding to the Pages project with the binding name `TEMPLATES`, then upload the fixed workbook as `PriceAndQuantity (6).xlsm`. Do not enable public access for the bucket or put the workbook in `dist/`.
5. Deploy the project and open its `*.pages.dev` URL. The browser prompts for the Basic Auth username and password. Both `/` and `/dropshipper` are protected.

The template endpoint only reads that named object from the private R2 binding. If the bucket or object is missing, the automated page reports the setup error and still permits manual template selection. Amazon report IDs are held by the browser during the workflow; the report document is not stored. The Drive CSV is returned to the browser and loaded directly into the stock-file slot; unlike the local companion, Pages cannot save a copy into a server Downloads folder.

The Functions use short requests and browser polling rather than keeping a request open while Amazon generates a report. CSV validation and any needed GZIP decompression happen in the browser to avoid consuming the Workers Free per-invocation CPU budget. Cloudflare Functions usage is subject to the current Workers plan limits; check [Cloudflare's current limits](https://developers.cloudflare.com/workers/platform/pricing/) for your account and expected usage.

`_routes.json` routes all site paths through the authentication middleware, so page and asset requests also use Pages Functions requests from the daily quota. If a deployment returns a configuration error, confirm `APP_PASSWORD` is set in the active Pages environment and the R2 binding is named exactly `TEMPLATES`.

## Alternative: Node companion behind Cloudflare Access

Cloudflare Pages only hosts static files; it cannot run this Node companion. To use the automated Amazon and Google Drive jobs from a hosted URL, run the companion on an always-on server and route a Cloudflare Tunnel to it. The companion continues to bind only to `127.0.0.1`; do not open port 4177 to the public internet.

1. On the server, install Node.js 20.12 or newer, clone this repository, and run `npm ci`.
2. Put the Amazon template at `~/Downloads/PriceAndQuantity (6).xlsm` for the same OS user that runs the companion.
3. Create a private `.env` beside `companion.mjs`. Set the three SP-API credentials and `APP_ORIGIN=https://inventory.example.com`, replacing the example with the exact HTTPS hostname you will publish. Never commit `.env`.
4. Build the pages with `npm run build`, then start the companion with `npm start`. Keep it running with your server's service manager. It listens only on `127.0.0.1:4177`.
5. Install `cloudflared`, then create a named tunnel and DNS route:
   ```sh
   cloudflared tunnel login
   cloudflared tunnel create amazon-inventory
   cloudflared tunnel route dns amazon-inventory inventory.example.com
   ```
6. Configure its public hostname (for example `inventory.example.com`) to route to `http://127.0.0.1:4177`. Set the origin **HTTP Host Header** to that same public hostname so it matches `APP_ORIGIN`.
7. In Cloudflare Zero Trust, create a **self-hosted Access application** for that hostname and allow only your own email/account. Protect the whole hostname, including `/api/*`; do not create a public bypass policy.
8. Open `https://inventory.example.com/` for the automated page or `https://inventory.example.com/dropshipper` for the separate offline page.

Use [cloudflared-config.yml.example](./cloudflared-config.yml.example) as a starting point for the tunnel ingress config. Replace the tunnel UUID, credentials path, and hostname; keep the credentials JSON outside Git. Run `cloudflared tunnel run <TUNNEL-NAME>` as a persistent service alongside `npm start`.

Keep the server's firewall closed to inbound port 4177; Cloudflare Tunnel should be the only public ingress. The Amazon report remains in memory only. The downloaded Drive stock copy is stored on the server in `~/Downloads/Amazon-Inventory-Tool/`. Pages Functions are the recommended Cloudflare-only deployment; this Node/Tunnel setup is an alternative when server-side filesystem access is needed.

## Tests

Run the local unit tests with `npm test`. SP-API tests use mocked responses and make no live API calls.

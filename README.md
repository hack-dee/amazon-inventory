# Amazon Inventory Updater

A browser-based tool for updating an Amazon inventory template. Source files and generated workbooks are processed locally, and the generated workbook is downloaded without being submitted to Amazon.

## Run the local companion

The two source-download buttons require the local companion, which serves this page on loopback.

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
- Cloudflare Pages hosting continues to support manual file selection and generation. Download jobs require the local companion URL.

## Deploy the static generator to Cloudflare Pages

1. Push this repository to GitHub.
2. In the Cloudflare dashboard, go to **Workers & Pages** → **Create application** → **Pages** → **Connect to Git** and select this repository.
3. Use these build settings:
   - **Framework preset:** None
   - **Build command:** leave blank
   - **Build output directory:** `.`
4. Select **Save and Deploy**.

Cloudflare Pages serves `index.html` at the site root. Future pushes to the connected branch trigger a new deployment.

## Tests

Run the local unit tests with `npm test`. SP-API tests use mocked responses and make no live API calls.

# Adaption academic reporting

The historical benchmark page includes a reviewed, saved cloud draft. It also supports optional cloud drafting of the same fixed aggregate numbers using a local companion server. This is not a new evaluation or an operational analysis service.

The companion binds to 127.0.0.1 only; it requires the SDK and ADAPTION_API_KEY in the launching shell. It sends only the server-side allowlisted archived aggregate numbers, not raw data, locations, user prompts or credentials from the browser. No local language model is required. The saved draft is available without the companion. Newly generated drafts are unreviewed.

From the repository root after building the frontend:

    python scripts/academic_report_server.py

Open the printed local address and explicitly choose Generate cloud draft. This can consume API credits. Automatic retries are disabled; there is a 30-second request cooldown. Do not expose the companion on the network.

Verification with a simulated provider (no paid API calls):

    python scripts/check_academic_report_browser.py

The earlier standalone live call was verified separately; live calls through this new browser flow require the user's configured key.

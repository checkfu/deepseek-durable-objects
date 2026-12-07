# DeepSeek approvals on Cloudflare

This Worker returns a simulated refund receipt after approval.

1. Copy this folder into a fresh project and run `npm install @checkfu/deepseek-durable-objects agents@^0.35.0` and `npm install --save-dev wrangler`.
2. Pick an unused Worker name and deploy with `npx wrangler deploy --name "$WORKER_NAME"`. Set `SESSION_TOKEN` first with `npx wrangler secret put SESSION_TOKEN --name "$WORKER_NAME"`. Requests are denied until the token is set.
3. Set `DEEPSEEK_API_KEY` with `npx wrangler secret put DEEPSEEK_API_KEY --name "$WORKER_NAME"`. Use a DeepSeek API key and the default `deepseek-flash` model. For OpenRouter, set `DEEPSEEK_PROVIDER=openrouter` and the model ID as Worker variables and use an OpenRouter key.
4. Set `WORKER_URL` and `SESSION_TOKEN` in your shell. Run `./demo.sh` to pause, redeploy the same Worker and approve. The demo creates a new Durable Object session and expects one model request before approval and two in total.

Deployments keep the SQLite Durable Object and its pending approvals.

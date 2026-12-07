# Run a DeepSeek session Worker

```sh
npm install @checkfu/deepseek-durable-objects
npm install --save-dev wrangler
cp node_modules/@checkfu/deepseek-durable-objects/examples/worker/{worker.mjs,wrangler.jsonc} .
```

Set `DEEPSEEK_API_KEY` and `SESSION_TOKEN` in `.dev.vars`, then run `npx wrangler dev`. For a deployment, set both values as Worker secrets. The starter rejects requests until a session token is configured.

```sh
turn=http://localhost:8787/sessions/example/turns/first
curl -X POST -H "Authorization: Bearer $SESSION_TOKEN" --data 'Explain Durable Objects.' "$turn"
curl -H "Authorization: Bearer $SESSION_TOKEN" "$turn"
```

An alarm processes accepted turns after the caller disconnects. If a restart interrupts a provider request, the alarm reports the interruption without sending the request again.

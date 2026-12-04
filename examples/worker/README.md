# Run a DeepSeek session Worker

Copy the starter out of the installed package and install its build tools.

```sh
cp node_modules/@checkfu/deepseek-durable-objects/examples/worker/{build.mjs,worker.mjs,wrangler.jsonc} .
npm install -D @alchemy.run/cloudflare-runtime@2.0.0-beta.87 rolldown@1.2.16 wrangler
```

Set `DEEPSEEK_API_KEY` and `SESSION_TOKEN` in `.dev.vars`, then run `npx wrangler dev`. A POST queues one turn on a Durable Object. GET returns its pending status or saved result. Use a new turn ID for the next prompt in the same session.

```sh
turn=http://localhost:8787/sessions/example/turns/first
curl -X POST -H "Authorization: Bearer $SESSION_TOKEN" --data 'Explain Durable Objects.' "$turn"
curl -H "Authorization: Bearer $SESSION_TOKEN" "$turn"
```

An alarm processes admitted turns even after the caller disconnects. If a restart interrupts an upstream request, the alarm reads the saved state and reports the interruption without repeating that request.

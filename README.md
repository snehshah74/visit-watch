# Triage desk

Paste a resident's maintenance message and get a trade, an urgency, the right vendor, a dispatch text for the vendor and a reply for the resident. Emergencies are pinned first with the safety instruction to give the resident. Duplicates of open requests and repeat problems are caught.

An AI agent (optional) checks each message with tools: open requests, 90-day history, the vendor roster. It can raise urgency but can never lower an emergency, a gas smell is never dispatched, and the dispatch text and reply are written from the fields, not by the model.

The sample inbox, roster, open requests and history are invented.

## Use it
- Click a message, or paste one. Edit the texts before you copy them. Nothing is sent from this page.
- Upload your own vendor roster (CSV: `vendor, trades, emergency, response_hours, on_time_percent`).
- Live inbox: set `DATA_URL` to a CSV (`from, unit, time, message`) and use "Load latest messages".

## Run and deploy
```
npm test       # 22 rule tests, 16 agent/server tests
npm start      # http://localhost:3000
```
Page: GitHub Pages (`main`, `/docs`). Backend: Cloudflare (`npx wrangler deploy`, then `wrangler secret put GROQ_API_KEY` and `ACCESS_CODE`) or Render (`render.yaml`). Open the page once with `?api=https://your-backend`. Keys live only in the host's secret settings; visitors never bring keys.

## What is not proven
The keyword rules are a first pass written from common maintenance language, not from real resident messages. Anything near safety should still be read by a person. It has not been run on a real inbox or with a real model.

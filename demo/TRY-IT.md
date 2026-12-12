# Try it: Triage desk (Latchel)

Live page: https://latchel-visit-watch.snehshah74.workers.dev

Demo file: vendors-demo.csv + resident-messages.txt

## Steps

1. Open the page. Open the vendor section and upload `vendors-demo.csv` (5 vendors with trades and response times).
2. Paste messages from `resident-messages.txt` into the box, one at a time, and run the agent.
3. Expected: the gas smell goes to an emergency stop with the gas utility and no vendor dispatch; the ceiling leak is an emergency plumbing dispatch; no heat with a baby is urgent HVAC; the dishwasher is routine; the paint and rent question is not a maintenance request and gets a polite reply.
4. Each result has a vendor text and a resident reply you can copy.

## Note

The first live run hit a malformed model reply from Groq. That is fixed: it retries before it falls back to rules.

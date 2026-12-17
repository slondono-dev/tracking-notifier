// Test webhook receiver for local demos. Plain Node, no dependencies.
// It prints every call it receives and answers according to the path:
//   POST /hook   -> always 200
//   POST /fail   -> always 500
//   POST /flaky  -> 500 the first two times it sees an event, then 200
//   POST /slow   -> answers 200 after 10 seconds (longer than the service timeout)
const http = require('node:http');

const port = Number(process.env.PORT ?? 4000);
const callsByEvent = new Map();

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    const eventId = req.headers['x-event-id'] ?? 'unknown';
    const calls = (callsByEvent.get(eventId) ?? 0) + 1;
    callsByEvent.set(eventId, calls);

    let status = 200;
    let delayMs = 0;
    if (req.url === '/fail') status = 500;
    if (req.url === '/flaky' && calls <= 2) status = 500;
    if (req.url === '/slow') delayMs = 10000;

    console.log(JSON.stringify({ path: req.url, eventId, call: calls, answer: status, signature: req.headers['x-signature'], body }));

    setTimeout(() => {
      res.statusCode = status;
      res.end();
    }, delayMs);
  });
});

server.listen(port, () => console.log(`webhook-mock listening on ${port}`));
process.on('SIGTERM', () => process.exit(0));
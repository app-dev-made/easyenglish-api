import fs from 'node:fs';
import { scoreDocumentOutput } from './model-output-evaluator.mjs';

const remoteApiUrl = process.env.EASYENGLISH_API_URL;
let localHandler;
if (!remoteApiUrl) {
  if (!process.env.GEMINI_API_KEY) {
    console.error('Set EASYENGLISH_API_URL to the deployed API, or GEMINI_API_KEY for local execution.');
    process.exit(2);
  }
  const apiSource = fs.readFileSync(new URL('../api/translate.js', import.meta.url), 'utf8');
  const apiModuleUrl = 'data:text/javascript;base64,' + Buffer.from(apiSource).toString('base64');
  ({ default: localHandler } = await import(apiModuleUrl));
}

const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/document-benchmark.json', import.meta.url), 'utf8'));
const requestedIds = new Set(process.argv.slice(2));
const selected = requestedIds.size ? fixtures.filter(item => requestedIds.has(item.id)) : fixtures;
if (requestedIds.size && selected.length !== requestedIds.size) {
  console.error('Unknown fixture ID. Available IDs: ' + fixtures.map(item => item.id).join(', '));
  process.exit(2);
}

async function invokeDocumentAnalysis(fixture) {
  const body = {
    documentAnalysis: true,
    privacyShieldApproved: true,
    language: fixture.language,
    documentText: fixture.text
  };

  let data;
  if (remoteApiUrl) {
    const response = await fetch(remoteApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90000)
    });
    data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error('Deployed API returned HTTP ' + response.status + ': ' + JSON.stringify(data));
    }
  } else {
    const req = { method: 'POST', headers: {}, body };
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      status(code) { this.statusCode = code; return this; },
      json(value) { this.body = value; return this; },
      send(value) { this.body = value; return this; },
      end() { return this; }
    };
    await localHandler(req, res);
    if (res.statusCode !== 200) {
      throw new Error('Local API returned HTTP ' + res.statusCode + ': ' + JSON.stringify(res.body));
    }
    data = res.body;
  }

  const responseText = data?.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('');
  if (!responseText) throw new Error('Gemini returned no candidate text.');
  try {
    return JSON.parse(responseText);
  } catch {
    throw new Error('Gemini response was not valid JSON.');
  }
}

const results = [];
for (const fixture of selected) {
  try {
    const output = await invokeDocumentAnalysis(fixture);
    const score = scoreDocumentOutput(fixture, output);
    results.push({ id: fixture.id, ...score });
  } catch (error) {
    results.push({ id: fixture.id, passed: false, issues: [String(error)], expectedQuoteCount: fixture.expectedQuotes.length, coveredQuoteCount: 0 });
  }
  const current = results[results.length - 1];
  console.log((current.passed ? 'PASS ' : 'FAIL ') + current.id +
    ' — source passages ' + current.coveredQuoteCount + '/' + current.expectedQuoteCount +
    ', semantic checks ' + (current.semanticCheckCount - current.semanticIssueCount) + '/' + current.semanticCheckCount +
    (current.issues.length ? '\n  ' + current.issues.join('\n  ') : ''));
  // The production API allows 30 requests per minute. Space 23 synthetic
  // scenarios out to stay below that shared limit.
  if (remoteApiUrl && fixture !== selected[selected.length - 1]) {
    await new Promise(resolve => setTimeout(resolve, 2200));
  }
}

const passed = results.filter(result => result.passed).length;
console.log('\nLive Gemini benchmark: ' + passed + '/' + results.length + ' passed.');
console.log(remoteApiUrl
  ? 'Requests used synthetic fixtures through the deployed EasyEnglish API and its server-side Gemini credential.'
  : 'This is a synthetic evaluation, not proof of correctness on real documents.');
if (passed !== results.length) process.exitCode = 1;

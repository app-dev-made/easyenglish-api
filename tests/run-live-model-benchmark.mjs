import fs from 'node:fs';
import { scoreDocumentOutput } from './model-output-evaluator.mjs';

if (!process.env.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY is required. Set it in your local environment; do not commit or share it.');
  process.exit(2);
}

const apiSource = fs.readFileSync(new URL('../api/translate.js', import.meta.url), 'utf8');
const apiModuleUrl = 'data:text/javascript;base64,' + Buffer.from(apiSource).toString('base64');
const { default: handler } = await import(apiModuleUrl);
const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/document-benchmark.json', import.meta.url), 'utf8'));
const requestedIds = new Set(process.argv.slice(2));
const selected = requestedIds.size ? fixtures.filter(item => requestedIds.has(item.id)) : fixtures;
if (requestedIds.size && selected.length !== requestedIds.size) {
  console.error('Unknown fixture ID. Available IDs: ' + fixtures.map(item => item.id).join(', '));
  process.exit(2);
}

async function invokeDocumentAnalysis(fixture) {
  const req = {
    method: 'POST',
    headers: {},
    body: {
      documentAnalysis: true,
      privacyShieldApproved: true,
      language: fixture.language,
      documentText: fixture.text
    }
  };
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    send(value) { this.body = value; return this; },
    end() { return this; }
  };
  await handler(req, res);
  if (res.statusCode !== 200) throw new Error('API returned HTTP ' + res.statusCode + ': ' + JSON.stringify(res.body));
  const text = res.body?.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('');
  if (!text) throw new Error('Gemini returned no candidate text.');
  let output;
  try {
    output = JSON.parse(text);
  } catch {
    throw new Error('Gemini response was not valid JSON.');
  }
  return output;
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
}

const passed = results.filter(result => result.passed).length;
console.log('\nLive Gemini benchmark: ' + passed + '/' + results.length + ' passed.');
console.log('This is a synthetic evaluation, not proof of correctness on real documents.');
if (passed !== results.length) process.exitCode = 1;

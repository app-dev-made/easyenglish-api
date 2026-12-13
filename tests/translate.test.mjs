import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../api/translate.js', import.meta.url), 'utf8');
const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const { default: handler } = await import(moduleUrl);

async function invoke(body) {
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
  await handler(req, res);
  return res;
}

process.env.GEMINI_API_KEY = '';
delete process.env.REQUIRE_RATE_LIMIT;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;

test('server-side document analysis schema includes evidence-backed parties', () => {
  assert.match(source, /"parties": \[\{"name":"exact party name as written"/);
  assert.match(source, /Identify named people and organizations that are explicitly parties/);
  assert.match(source, /Every party needs an exact sourceQuote and correct pageNumber/);
});

test('server rejects unredacted names, addresses, identifiers, and birth dates before Gemini', async () => {
  for (const documentText of [
    'Patient Name: Jordan Lee. This is a sample lease document.',
    'Passport number: X12345678. Please review this sample document.',
    'Date of Birth: 03/14/1999. This sample document has enough text.',
    'Mailing address: 123 Main Street. This sample document has enough text.'
  ]) {
    const response = await invoke({ documentAnalysis: true, privacyShieldApproved: true, language: 'English', documentText });
    assert.equal(response.statusCode, 400, documentText);
    assert.match(response.body.error, /personal information/i);
  }
});

test('server rejects additional sensitive healthcare, insurance, tax, and banking identifiers before Gemini', async () => {
  for (const documentText of [
    'Medical Record Number: MRN-847291. This sample document has enough text.',
    'Patient Account Number: PA12345678. This sample document has enough text.',
    'Policy ID: POL-928374. This sample document has enough text.',
    'Claim ID: CLM-123456. This sample document has enough text.',
    'Tax ID: 12-3456789. This sample document has enough text.',
    'IBAN: GB82 WEST 1234 5698 7654 32. This sample document has enough text.',
    'Date of Birth: 1998-04-23. This sample document has enough text.'
  ]) {
    const response = await invoke({ documentAnalysis: true, privacyShieldApproved: true, language: 'English', documentText });
    assert.equal(response.statusCode, 400, documentText);
    assert.match(response.body.error, /personal information/i);
  }
});

test('server does not reject ordinary document references without a sensitive identifier label', async () => {
  for (const documentText of [
    'This is case number 42 in the sample policy review. The document has enough ordinary text.',
    'The policy was updated in April 2026 and applies to all eligible customers.'
  ]) {
    const response = await invoke({ documentAnalysis: true, privacyShieldApproved: true, language: 'English', documentText });
    assert.equal(response.statusCode, 500, documentText);
    assert.match(response.body.error, /not configured/i);
  }
});

test('the expanded identifier checks also protect comparison, follow-up, and saved-translation requests', async () => {
  const comparison = await invoke({
    documentComparison: true, privacyShieldApproved: true, language: 'English',
    olderDocumentText: 'The rent is $1,900 and the term is one year.',
    newerDocumentText: 'Medical Record Number: MRN-847291. The rent is $2,000 and the term is one year.'
  });
  assert.equal(comparison.statusCode, 400);
  assert.match(comparison.body.error, /personal information/i);

  const question = await invoke({
    documentQuestion: true, privacyShieldApproved: true, language: 'English',
    question: 'What does this notice require me to do?',
    documentText: 'Patient Account Number: PA12345678. The notice requires a response within 30 days.'
  });
  assert.equal(question.statusCode, 400);
  assert.match(question.body.error, /personal information/i);

  const translation = await invoke({
    savedResultTranslation: true, privacyShieldApproved: true, language: 'Spanish',
    strings: ['Policy ID: POL-928374. The policy renews each year.']
  });
  assert.equal(translation.statusCode, 400);
  assert.match(translation.body.error, /personal information/i);
});

test('server honors a phrase the user explicitly reviewed as a false positive', async () => {
  const response = await invoke({
    documentAnalysis: true, privacyShieldApproved: true, language: 'English',
    documentText: 'Dear Jordan Lee, your lease renewal date is June 1. Please review the agreement.',
    confirmedFalsePositives: ['Jordan Lee']
  });
  assert.equal(response.statusCode, 500);
  assert.match(response.body.error, /not configured/i);
});

test('server still rejects a detected name when the user has not confirmed it as a false positive', async () => {
  const response = await invoke({
    documentAnalysis: true, privacyShieldApproved: true, language: 'English',
    documentText: 'Dear Jordan Lee, your lease renewal date is June 1. Please review the agreement.'
  });
  assert.equal(response.statusCode, 400);
  assert.match(response.body.error, /personal information/i);
});

test('server accepts reviewed placeholder text and reaches the configured-key check', async () => {
  const response = await invoke({
    documentAnalysis: true, privacyShieldApproved: true, language: 'English',
    documentText: '[NAME_1] must pay rent of $2,000 by May 1. The agreement renews annually.'
  });
  assert.equal(response.statusCode, 500);
  assert.match(response.body.error, /not configured/i);
});

test('server rejects comparison if either reviewed document contains personal information', async () => {
  const response = await invoke({
    documentComparison: true, privacyShieldApproved: true, language: 'English',
    olderDocumentText: 'The monthly rent is $1,900. The agreement lasts one year.',
    newerDocumentText: 'Account number: 123456789. The monthly rent is $2,000.'
  });
  assert.equal(response.statusCode, 400);
  assert.match(response.body.error, /personal information/i);
});

test('server accepts two sanitized documents for comparison', async () => {
  const response = await invoke({
    documentComparison: true, privacyShieldApproved: true, language: 'English',
    olderDocumentText: '[NAME_1] pays rent of $1,900 by the first day of each month.',
    newerDocumentText: '[NAME_1] pays rent of $2,000 by the first day of each month.'
  });
  assert.equal(response.statusCode, 500);
  assert.match(response.body.error, /not configured/i);
});

test('saved-result translation respects explicit false-positive review choices', async () => {
  const response = await invoke({
    savedResultTranslation: true, privacyShieldApproved: true, language: 'Spanish',
    strings: ['Dear Jordan Lee, your lease renewal date is June 1.'],
    confirmedFalsePositives: ['Jordan Lee']
  });
  assert.equal(response.statusCode, 500);
  assert.match(response.body.error, /not configured/i);
});

test('server rejects follow-up questions containing unredacted email addresses', async () => {
  const response = await invoke({
    documentQuestion: true, privacyShieldApproved: true, language: 'English',
    question: 'Can I email jordan.lee@example.com about this?',
    documentText: 'The rent is due on May 1 and the lease lasts one year.'
  });
  assert.equal(response.statusCode, 400);
  assert.match(response.body.error, /personal information/i);
});


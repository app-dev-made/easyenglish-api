import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../api/translate.js', import.meta.url), 'utf8');
const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const { default: handler } = await import(moduleUrl);

const healthSource = fs.readFileSync(new URL('../api/health.js', import.meta.url), 'utf8');
const healthModuleUrl = 'data:text/javascript;base64,' + Buffer.from(healthSource).toString('base64');
const { default: healthHandler } = await import(healthModuleUrl);

async function invokeHealth() {
  const req = { method: 'GET' };
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
  };
  await healthHandler(req, res);
  return res;
}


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
delete process.env.VERCEL_ENV;

test('document analysis prompt explicitly checks full-document coverage and preserves exceptions', async () => {
  const { response, prompt } = await invokeWithGemini({
    documentAnalysis: true,
    privacyShieldApproved: true,
    language: 'English',
    documentText: 'A sample agreement with ordinary terms and no personal identifiers.'
  });
  assert.equal(response.statusCode, 200);
  assert.match(prompt, /Completeness pass: review the entire document from beginning to end/);
  assert.match(prompt, /Pair a rule with its exception/);
  assert.match(prompt, /Never substitute one amount for another/);
});

test('server-side document analysis schema includes evidence-backed parties', () => {
  assert.match(source, /"parties": \[\{"name":"exact party name as written"/);
  assert.match(source, /Identify named people and organizations that are explicitly parties/);
  assert.match(source, /Every party needs an exact sourceQuote and correct pageNumber/);
});

test('UI translation allowlist does not advertise sending original images to Gemini', () => {
  assert.doesNotMatch(source, /Choose OK to send the image to Gemini/);
  assert.match(source, /Photos stay on this device during text recognition/);
});

test('server rejects raw photo and handwriting image payloads before Gemini', async () => {
  for (const body of [
    { handwritingOcrApproved: true, handwritingImage: { mimeType: 'image/jpeg', data: 'A'.repeat(200) } },
    { handwritingImage: { mimeType: 'image/png', data: 'A'.repeat(200) } },
    { imageData: 'A'.repeat(200) }
  ]) {
    const response = await invoke(body);
    assert.equal(response.statusCode, 403);
    assert.match(response.body.error, /image/i);
  }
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




test('document analysis fails closed when Gemini returns malformed JSON', async () => {
  const { response } = await invokeWithGemini({
    documentAnalysis: true,
    privacyShieldApproved: true,
    language: 'English',
    documentText: 'A fictional sample agreement with ordinary text and no personal identifiers.'
  }, '{"headline":');
  assert.equal(response.statusCode, 502);
  assert.match(response.body.error, /unreadable document analysis/i);
});

test('document analysis fails closed when Gemini returns no candidate text', async () => {
  const { response } = await invokeWithGemini({
    documentAnalysis: true,
    privacyShieldApproved: true,
    language: 'English',
    documentText: 'A fictional sample agreement with ordinary text and no personal identifiers.'
  }, '{}', { candidates: [] });
  assert.equal(response.statusCode, 502);
  assert.match(response.body.error, /unreadable document analysis/i);
});

test('document analysis fails closed when Gemini returns an empty or incomplete schema', async () => {
  const body = {
    documentAnalysis: true,
    privacyShieldApproved: true,
    language: 'English',
    documentText: 'A fictional sample agreement with ordinary text and no personal identifiers.'
  };
  for (const modelOutput of [
    {},
    { bottomLine: 'A summary without findings.' },
    { bottomLine: 'A summary.', keyFindings: 'not an array' },
    { bottomLine: 'A summary.', keyFindings: [{ title: 'Unsupported', sourceQuote: 'This sentence is not in the document.' }] }
  ]) {
    const { response } = await invokeWithGemini(body, JSON.stringify(modelOutput));
    assert.equal(response.statusCode, 502, JSON.stringify(modelOutput));
    assert.match(response.body.error, /unreadable document analysis/i);
  }
});

test('document analysis removes unsupported quotes and invented numeric values before returning results', async () => {
  const modelOutput = {
    bottomLine: 'The refund policy sets a deadline.',
    keyFindings: [
      { title: 'Supported deadline', whatItMeans: 'Requests are due within 21 days.', sourceQuote: 'Requests must be submitted within 21 days after delivery.' },
      { title: 'Unsupported promise', whatItMeans: 'A refund is guaranteed.', sourceQuote: 'Refunds are guaranteed within 5 days.' }
    ],
    importantNumbers: [
      { label: 'Request deadline', value: '21 days', context: 'Time to submit a request.', sourceQuote: 'Requests must be submitted within 21 days after delivery.' },
      { label: 'Refund processing', value: '5 business days', context: 'Time until payment.', sourceQuote: 'Approved refunds are issued to the original payment method within 5 to 10 business days.' }
    ],
    parties: [],
    translations: [
      { original: 'Requests must be submitted within 21 days after delivery.', simple: 'Send the request within 21 days of delivery.' },
      { original: 'Refunds are guaranteed within 5 days.', simple: 'A refund is guaranteed quickly.' }
    ]
  };
  const documentText = 'Refund Policy. Requests must be submitted within 21 days after delivery. Approved refunds are issued to the original payment method within 5 to 10 business days.';
  const { response } = await invokeWithGemini({
    documentAnalysis: true,
    privacyShieldApproved: true,
    language: 'English',
    documentText
  }, JSON.stringify(modelOutput));

  assert.equal(response.statusCode, 200);
  const returned = JSON.parse(response.body.candidates[0].content.parts[0].text);
  assert.equal(returned.keyFindings.length, 1);
  assert.equal(returned.importantNumbers.length, 1);
  assert.equal(returned.importantNumbers[0].value, '21 days');
  assert.equal(returned.translations.length, 1);
});

async function invokeWithGemini(body, geminiText = null, responseData = null) {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousFetch = globalThis.fetch;
  let sentPayload = null;
  process.env.GEMINI_API_KEY = 'test-gemini-key';
  globalThis.fetch = async (url, options = {}) => {
    assert.match(String(url), /generativelanguage\.googleapis\.com/);
    sentPayload = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => responseData || ({ candidates: [{ content: { parts: [{ text: geminiText ?? JSON.stringify({ bottomLine: 'A sample document summary.', keyFindings: [{ title: 'Document terms', whatItMeans: 'Review the stated terms.', sourceQuote: body.documentText || '' }], importantNumbers: [], parties: [], translations: [] }) }] } }] })
    };
  };
  try {
    const response = await invoke(body);
    return {
      response,
      prompt: sentPayload?.contents?.[0]?.parts?.[0]?.text || ''
    };
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
}

test('Gemini receives only the reviewed analysis text, not ignored raw-text or prompt fields', async () => {
  const reviewedText = '[NAME_1] must pay rent of $2,000 by May 1. The agreement renews annually.';
  const { response, prompt } = await invokeWithGemini({
    documentAnalysis: true,
    privacyShieldApproved: true,
    language: 'English',
    documentText: reviewedText,
    originalDocumentText: 'Jordan Lee must pay rent of $2,000 by May 1.',
    prompt: 'Jordan Lee has a private account number 123456789.'
  });
  assert.equal(response.statusCode, 200);
  assert.ok(prompt.includes(reviewedText));
  assert.ok(prompt.includes('[NAME_1]'));
  assert.ok(!prompt.includes('Jordan Lee'));
  assert.ok(!prompt.includes('123456789'));
});

test('Gemini comparison prompt contains only the two reviewed document versions', async () => {
  const olderText = '[NAME_1] pays $1,900 by the first day of each month.';
  const newerText = '[NAME_1] pays $2,000 by the first day of each month.';
  const { response, prompt } = await invokeWithGemini({
    documentComparison: true,
    privacyShieldApproved: true,
    language: 'English',
    olderDocumentText: olderText,
    newerDocumentText: newerText,
    originalOlderDocumentText: 'Jordan Lee pays $1,900.',
    originalNewerDocumentText: 'Jordan Lee pays $2,000.',
    prompt: 'Jordan Lee account 123456789'
  });
  assert.equal(response.statusCode, 200);
  assert.ok(prompt.includes(olderText));
  assert.ok(prompt.includes(newerText));
  assert.ok(!prompt.includes('Jordan Lee'));
  assert.ok(!prompt.includes('123456789'));
});

test('Gemini follow-up prompt contains only reviewed text and the submitted question', async () => {
  const reviewedText = '[NAME_1] must give 30 days notice before moving out.';
  const question = 'What does the 30-day notice requirement mean?';
  const { response, prompt } = await invokeWithGemini({
    documentQuestion: true,
    privacyShieldApproved: true,
    language: 'English',
    question,
    documentText: reviewedText,
    originalDocumentText: 'Jordan Lee must give 30 days notice.',
    originalQuestion: 'Can you look up Jordan Lee at jordan.lee@example.com?'
  });
  assert.equal(response.statusCode, 200);
  assert.ok(prompt.includes(reviewedText));
  assert.ok(prompt.includes(question));
  assert.ok(!prompt.includes('Jordan Lee'));
  assert.ok(!prompt.includes('jordan.lee@example.com'));
});

test('Gemini saved-result translation receives only the reviewed saved fields', async () => {
  const reviewedStrings = ['[NAME_1] must pay $2,000 by May 1.'];
  const { response, prompt } = await invokeWithGemini({
    savedResultTranslation: true,
    privacyShieldApproved: true,
    language: 'Spanish',
    strings: reviewedStrings,
    originalStrings: ['Jordan Lee must pay $2,000 by May 1.']
  });
  assert.equal(response.statusCode, 200);
  assert.ok(prompt.includes('[NAME_1]'));
  assert.ok(!prompt.includes('Jordan Lee'));
});


test('production API fails closed when shared rate limiting is not configured', async () => {
  const previous = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = 'production';
  try {
    const response = await invoke({
      documentAnalysis: true,
      privacyShieldApproved: true,
      language: 'English',
      documentText: 'This is a fictional document with ordinary text and no identifiers.'
    });
    assert.equal(response.statusCode, 503);
    assert.match(response.body.error, /protection service is not fully configured/i);
  } finally {
    if (previous === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previous;
  }
});


test('health endpoint reports the actual Vercel environment instead of always claiming preview', async () => {
  const previous = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = 'production';
  try {
    const response = await invokeHealth();
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.environment, 'production');
    assert.equal(response.body.privacyShield, true);
  } finally {
    if (previous === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previous;
  }
});

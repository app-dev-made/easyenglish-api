import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreDocumentOutput } from './model-output-evaluator.mjs';

const fixture = {
  id: 'sample',
  text: 'Notice. The monthly fee is $8 beginning June 1, 2027. The fee is waived when the average daily balance is at least $1,500.',
  expectedQuotes: [
    'The monthly fee is $8 beginning June 1, 2027.',
    'The fee is waived when the average daily balance is at least $1,500.'
  ]
};

test('evaluator accepts complete source-grounded output', () => {
  const output = {
    bottomLine: 'A new monthly fee may apply, but the stated balance condition waives it.',
    keyFindings: fixture.expectedQuotes.map(sourceQuote => ({
      title: 'Document term',
      whatItMeans: 'The quoted term explains a fee or its waiver.',
      sourceQuote
    })),
    importantNumbers: [
      { label: 'Monthly fee', value: '$8', sourceQuote: fixture.expectedQuotes[0] },
      { label: 'Waiver threshold', value: '$1,500', sourceQuote: fixture.expectedQuotes[1] }
    ],
    parties: [],
    translations: []
  };
  const result = scoreDocumentOutput(fixture, output);
  assert.equal(result.passed, true, result.issues.join('\n'));
  assert.equal(result.coveredQuoteCount, 2);
});

test('evaluator catches an invented source quotation', () => {
  const result = scoreDocumentOutput(fixture, {
    bottomLine: 'The notice explains a fee.',
    keyFindings: [{ title: 'Penalty', whatItMeans: 'A fee applies.', sourceQuote: 'A $99 penalty applies immediately.' }],
    importantNumbers: [],
    parties: [],
    translations: []
  });
  assert.equal(result.passed, false);
  assert.ok(result.issues.some(issue => issue.includes('Unsupported sourceQuote')));
  assert.ok(result.issues.some(issue => issue.includes('Expected material source passage')));
});

test('evaluator catches unsupported exact number values and malformed output', () => {
  const result = scoreDocumentOutput(fixture, {
    bottomLine: 'The notice explains a fee.',
    keyFindings: [{ title: 'Fee', whatItMeans: 'The fee is $99.', sourceQuote: fixture.expectedQuotes[0] }],
    importantNumbers: [{ label: 'Fee', value: '$99', sourceQuote: fixture.expectedQuotes[0] }],
    parties: [],
    translations: []
  });
  assert.equal(result.passed, false);
  assert.ok(result.issues.some(issue => issue.includes('importantNumbers.value')));
  assert.equal(scoreDocumentOutput(fixture, null).passed, false);
});


test('evaluator normalizes line wrapping and repeated whitespace when matching evidence', () => {
  const wrappedFixture = {
    text: 'Notice. The monthly fee is $8\nbeginning June 1, 2027.',
    expectedQuotes: ['The monthly fee is $8 beginning June 1, 2027.']
  };
  const result = scoreDocumentOutput(wrappedFixture, {
    bottomLine: 'The notice describes a monthly fee.',
    keyFindings: [{
      title: 'Monthly fee',
      whatItMeans: 'The fee begins on the stated date.',
      sourceQuote: 'The monthly fee is $8   beginning June 1, 2027.'
    }],
    importantNumbers: [],
    parties: [],
    translations: []
  });
  assert.equal(result.passed, true, result.issues.join('\n'));
});


test('live benchmark fixture set retains all 18 scenarios and seven supported languages', async () => {
  const fs = await import('node:fs');
  const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/document-benchmark.json', import.meta.url), 'utf8'));
  const languages = new Set(fixtures.map(item => item.language));
  assert.equal(fixtures.length, 23);
  assert.deepEqual([...languages].sort(), ['Chinese', 'English', 'Hindi', 'Japanese', 'Korean', 'Spanish', 'Telugu'].sort());
  for (const fixture of fixtures) {
    assert.ok(fixture.id && fixture.type && fixture.text.length >= 5);
    assert.ok(Array.isArray(fixture.expectedQuotes) && fixture.expectedQuotes.length > 0);
  }
  assert.equal(fixtures.filter(fixture => fixture.semanticChecks?.length).length, 17);
  assert.equal(fixtures.reduce((count, fixture) => count + (fixture.semanticChecks?.length || 0), 0), 60);
});


test('evaluator requires each important number to be supported by its own quotation', () => {
  const result = scoreDocumentOutput(fixture, {
    bottomLine: 'The notice explains a monthly fee.',
    keyFindings: fixture.expectedQuotes.map(sourceQuote => ({
      title: 'Document term',
      whatItMeans: 'The quoted term explains a fee or its waiver.',
      sourceQuote
    })),
    importantNumbers: [{
      label: 'Monthly fee',
      value: '$1,500',
      sourceQuote: fixture.expectedQuotes[0]
    }],
    parties: [],
    translations: []
  });
  assert.equal(result.passed, false);
  assert.ok(result.issues.some(issue => issue.includes('not supported by its own sourceQuote')));
});


test('semantic evaluator catches a missing waiver condition and contradictory no-waiver claim', () => {
  const semanticFixture = {
    ...fixture,
    semanticChecks: [
      { label: 'fee waiver condition', allOf: ['waived', '$1,500'] }
    ],
    forbiddenClaims: ['fee applies even if the balance requirement is met']
  };
  const output = {
    bottomLine: 'The monthly fee is $8.',
    keyFindings: fixture.expectedQuotes.map(sourceQuote => ({
      title: 'Fee term',
      whatItMeans: 'The fee is described.',
      sourceQuote
    })),
    importantNumbers: [
      { label: 'Monthly fee', value: '$8', sourceQuote: fixture.expectedQuotes[0] }
    ],
    parties: [],
    translations: []
  };
  const result = scoreDocumentOutput(semanticFixture, output);
  assert.equal(result.passed, false);
  assert.ok(result.issues.some(issue => issue.includes('Missing semantic concept: fee waiver condition')));
  assert.equal(result.semanticCheckCount, 1);
});

test('semantic evaluator accepts a clearly explained conditional waiver', () => {
  const semanticFixture = {
    ...fixture,
    semanticChecks: [
      { label: 'fee waiver condition', allOf: ['waived', '$1,500'] }
    ],
    forbiddenClaims: ['fee applies even if the balance requirement is met']
  };
  const output = {
    bottomLine: 'The $8 monthly fee is waived when the average daily balance is at least $1,500.',
    keyFindings: fixture.expectedQuotes.map(sourceQuote => ({
      title: 'Fee term',
      whatItMeans: 'The fee condition is explained.',
      sourceQuote
    })),
    importantNumbers: [
      { label: 'Monthly fee', value: '$8', sourceQuote: fixture.expectedQuotes[0] }
    ],
    parties: [],
    translations: []
  };
  const result = scoreDocumentOutput(semanticFixture, output);
  assert.equal(result.passed, true, result.issues.join('\\n'));
  assert.equal(result.semanticIssueCount, 0);
});


test('semantic evaluator requires all linked terms when a condition is relational', () => {
  const semanticFixture = {
    ...fixture,
    semanticChecks: [{ label: 'conditional waiver', allOf: ['waived', '$1,500'] }]
  };
  const output = {
    bottomLine: 'The fee is waived.',
    keyFindings: fixture.expectedQuotes.map(sourceQuote => ({
      title: 'Fee term', whatItMeans: 'The fee is described.', sourceQuote
    })),
    importantNumbers: [],
    parties: [],
    translations: []
  };
  const result = scoreDocumentOutput(semanticFixture, output);
  assert.equal(result.passed, false);
  assert.ok(result.issues.some(issue => issue.includes('Missing semantic concept: conditional waiver')));
});



test('semantic evaluator rejects a required concept that is explicitly negated', () => {
  const semanticFixture = {
    ...fixture,
    semanticChecks: [{
      label: 'fee waiver condition',
      allOf: ['fee', 'waived', '$1,500'],
      noneOf: ['not waived', 'does not get waived']
    }]
  };
  const output = {
    bottomLine: 'The $8 fee is not waived even when the average daily balance is at least $1,500.',
    keyFindings: fixture.expectedQuotes.map(sourceQuote => ({
      title: 'Fee term',
      whatItMeans: 'The fee is not waived when the balance reaches $1,500.',
      sourceQuote
    })),
    importantNumbers: [{ label: 'Monthly fee', value: '$8', sourceQuote: fixture.expectedQuotes[0] }],
    parties: [],
    translations: []
  };
  const result = scoreDocumentOutput(semanticFixture, output);
  assert.equal(result.passed, false);
  assert.ok(result.issues.some(issue => issue.includes('Contradicted semantic concept: fee waiver condition')));
});


test('semantic evaluator flags a known contradictory explanation', () => {
  const semanticFixture = {
    ...fixture,
    semanticChecks: [{ label: 'fee waiver condition', allOf: ['waived', '$1,500'] }],
    forbiddenClaims: ['fee applies even if the balance requirement is met']
  };
  const output = {
    bottomLine: 'The fee applies even if the balance requirement is met.',
    keyFindings: fixture.expectedQuotes.map(sourceQuote => ({
      title: 'Fee term', whatItMeans: 'The fee is described.', sourceQuote
    })),
    importantNumbers: [],
    parties: [],
    translations: []
  };
  const result = scoreDocumentOutput(semanticFixture, output);
  assert.equal(result.passed, false);
  assert.ok(result.issues.some(issue => issue.includes('Contradictory or forbidden claim')));
});

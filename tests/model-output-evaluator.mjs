export function normalizeEvidence(value) {
  return String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function hasContinuousQuote(source, quote) {
  const normalizedSource = normalizeEvidence(source);
  const normalizedQuote = normalizeEvidence(quote);
  return Boolean(normalizedQuote) && normalizedSource.includes(normalizedQuote);
}

export function scoreDocumentOutput(fixture, output) {
  const issues = [];
  if (!output || typeof output !== 'object' || Array.isArray(output)) {
    return { passed: false, issues: ['Output is not a JSON object.'], expectedQuoteCount: fixture.expectedQuotes.length, coveredQuoteCount: 0 };
  }

  for (const field of ['keyFindings', 'importantNumbers', 'parties', 'translations']) {
    if (output[field] !== undefined && !Array.isArray(output[field])) {
      issues.push(field + ' must be an array when present.');
    }
  }

  const semanticText = [
    output.bottomLine,
    output.headline,
    ...(Array.isArray(output.keyFindings) ? output.keyFindings.flatMap(item => [item?.title, item?.whatItMeans]) : []),
    ...(Array.isArray(output.importantNumbers) ? output.importantNumbers.flatMap(item => [item?.label, item?.context]) : []),
    ...(Array.isArray(output.nextSteps) ? output.nextSteps.flatMap(item => [item?.action, item?.reason]) : []),
    ...(Array.isArray(output.redFlags) ? output.redFlags.flatMap(item => [item?.title, item?.description]) : []),
    ...(Array.isArray(output.translations) ? output.translations.map(item => item?.simple) : [])
  ].filter(value => typeof value === 'string').join(' ').toLowerCase();

  const semanticIssues = [];
  for (const check of fixture.semanticChecks || []) {
    const matches = pattern => normalizeEvidence(semanticText).includes(normalizeEvidence(pattern));
    const matched = Array.isArray(check.allOf) && check.allOf.length
      ? check.allOf.every(matches)
      : (check.anyOf || []).some(matches);
    const contradicted = (check.noneOf || []).some(matches);
    if (!matched || contradicted) {
      semanticIssues.push((contradicted ? 'Contradicted semantic concept: ' : 'Missing semantic concept: ') + check.label);
    }
  }
  for (const claim of fixture.forbiddenClaims || []) {
    if (semanticText.includes(String(claim).toLowerCase())) {
      semanticIssues.push('Contradictory or forbidden claim: ' + claim);
    }
  }
  issues.push(...semanticIssues);

  const evidenceItems = [];
  for (const field of ['keyFindings', 'importantNumbers', 'parties']) {
    if (!Array.isArray(output[field])) continue;
    for (const item of output[field]) {
      if (!item || typeof item !== 'object') continue;
      if (typeof item.sourceQuote === 'string' && item.sourceQuote.trim()) {
        evidenceItems.push({ field, quote: item.sourceQuote });
        if (!hasContinuousQuote(fixture.text, item.sourceQuote)) {
          issues.push('Unsupported sourceQuote in ' + field + ': ' + item.sourceQuote);
        }
      } else {
        issues.push('A ' + field + ' item is missing its sourceQuote.');
      }
    }
  }
  if (Array.isArray(output.translations)) {
    for (const item of output.translations) {
      if (item && typeof item.original === 'string' && item.original.trim()) {
        evidenceItems.push({ field: 'translations', quote: item.original });
        if (!hasContinuousQuote(fixture.text, item.original)) {
          issues.push('Unsupported translations.original: ' + item.original);
        }
      }
    }
  }

  const missingExpectedQuotes = fixture.expectedQuotes.filter(expected => {
    const normalizedExpected = normalizeEvidence(expected);
    if (evidenceItems.some(item => normalizeEvidence(item.quote).includes(normalizedExpected))) return false;
    // Multi-row/table blocks are covered when every source row is independently quoted.
    const rows = String(expected).split(/\r?\n/).map(row => normalizeEvidence(row)).filter(Boolean);
    if (rows.length > 1) {
      return !rows.every(row => evidenceItems.some(item => normalizeEvidence(item.quote).includes(row)));
    }
    return true;
  });
  for (const quote of missingExpectedQuotes) {
    issues.push('Expected material source passage was not cited: ' + quote);
  }

  if (!Array.isArray(output.keyFindings) || output.keyFindings.length === 0) {
    issues.push('No key findings were returned.');
  }
  if (typeof output.bottomLine !== 'string' || !output.bottomLine.trim()) {
    issues.push('The bottomLine is missing or empty.');
  }

  if (Array.isArray(output.importantNumbers)) {
    for (const item of output.importantNumbers) {
      if (!item || typeof item.value !== 'string' || !item.value.trim()) {
        issues.push('An importantNumbers item is missing its exact source value.');
      } else {
        if (!hasContinuousQuote(fixture.text, item.value)) {
          issues.push('importantNumbers.value does not appear verbatim in the source: ' + item.value);
        }
        if (typeof item.sourceQuote === 'string' && item.sourceQuote.trim() &&
            !hasContinuousQuote(item.sourceQuote, item.value)) {
          issues.push('importantNumbers.value is not supported by its own sourceQuote: ' + item.value);
        }
      }
    }
  }

  return {
    passed: issues.length === 0,
    issues,
    expectedQuoteCount: fixture.expectedQuotes.length,
    coveredQuoteCount: fixture.expectedQuotes.length - missingExpectedQuotes.length,
    evidenceQuoteCount: evidenceItems.length,
    semanticCheckCount: (fixture.semanticChecks || []).length,
    semanticIssueCount: semanticIssues.length
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const body = req.body || {};
    const { prompt, imageData, privacyShieldApproved } = body;

    if (imageData) {
      return res.status(403).json({ error: 'Image analysis is disabled until image redaction is supported.' });
    }

    let safePrompt = prompt;
    if (body.uiTranslation === true) {
      const allowedLanguages = ['Spanish', 'Chinese', 'Hindi', 'Telugu', 'Korean', 'Japanese'];
      if (!allowedLanguages.includes(body.language) || !Array.isArray(body.strings) ||
          body.strings.length < 1 || body.strings.length > 40 ||
          body.strings.some(s => typeof s !== 'string' || s.length > 500)) {
        return res.status(400).json({ error: 'Invalid interface translation request.' });
      }
      const stringsText = JSON.stringify(body.strings);
      const piiPatterns = [
        /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
        /\b\d{3}[- ]\d{2}[- ]\d{4}\b/,
        /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\b\d{3}\b)[\s.-]?\d{3}[\s.-]?\d{4}\b/
      ];
      if (piiPatterns.some(pattern => pattern.test(stringsText))) {
        return res.status(400).json({ error: 'Potential personal information is not accepted in interface translation strings.' });
      }
      safePrompt = `Translate these app interface strings into simple, natural ${body.language}. Return ONLY a raw JSON array of exactly ${body.strings.length} strings in the same order (no markdown, no code fences). Keep emoji, numbers, and the names EasyEnglish, Gemini and PDF unchanged.\n\n${stringsText}`;
    } else {
      if (privacyShieldApproved !== true || typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Text requests require Privacy Shield review and approval.' });
      }
      const patterns = [
        /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
        /\b\d{3}[- ]\d{2}[- ]\d{4}\b/,
        /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\b\d{3}\b)[\s.-]?\d{3}[\s.-]?\d{4}\b/,
        /\b(?:\d[ -]?){13,19}\b/,
        /\b(?:DOB|Date of Birth|Birth Date)\s*[:#-]\s*(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|[A-Z][a-z]+\s+\d{1,2},?\s+\d{4})/i,
        /\b(?:account number|account no\.?|routing number|member ID)\s*[:#-]?\s*[A-Z0-9][A-Z0-9 -]{5,19}\b/i,
        /\b\d{1,6}\s+(?:[A-Z0-9][\w.'-]*\s+){0,5}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln)\b/i,
        /\b(?:my name is|I am|I'm|name:)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2}/i
      ];
      if (patterns.some(pattern => pattern.test(prompt))) {
        return res.status(400).json({ error: 'Potential personal identifiers remain in the request text. Review and redact them before retrying.' });
      }
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return res.status(500).json({ error: 'AI service is not configured.' });
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: safePrompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.4 }
        })
      }
    );
    const data = await response.json();
    return res.status(response.status).json(data);
  } catch (error) {
    return res.status(500).json({ error: 'The analysis request could not be completed.' });
  }
}
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const { prompt, imageData, mimeType, privacyShieldApproved } = req.body || {};
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return res.status(500).json({ error: 'AI service is not configured.' });

    // Text analysis is only accepted from the reviewed Privacy Shield flow.
    // Image analysis remains a separate, explicitly unprotected route for now.
    const patterns = [
      /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
      /\b\d{3}[- ]\d{2}[- ]\d{4}\b/,
      /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\b\d{3}\b)[\s.-]?\d{3}[\s.-]?\d{4}\b/,
      /\b(?:\d[ -]?){13,19}\b/
    ];
    if (typeof prompt === 'string' && patterns.some(function (pattern) { return pattern.test(prompt); })) {
      return res.status(400).json({ error: 'Potential personal identifiers remain in the request text. Review and redact them before retrying.' });
    }

    if (!imageData) {
      if (privacyShieldApproved !== true || typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Text requests require Privacy Shield review and approval.' });
      }
    } else if (typeof imageData !== 'string' || typeof mimeType !== 'string' || !mimeType.startsWith('image/')) {
      return res.status(400).json({ error: 'Invalid image payload.' });
    }

    const parts = [];
    if (prompt) parts.push({ text: prompt });
    if (imageData) parts.push({ inlineData: { mimeType, data: imageData } });

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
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

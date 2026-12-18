export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  return res.status(200).json({
    ok: true,
    service: 'easyenglish-api',
    environment: process.env.VERCEL_ENV || 'unknown',
    privacyShield: true,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY)
  });
}

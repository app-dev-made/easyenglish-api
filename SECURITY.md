# EasyEnglish API protection setup

The API uses a shared Upstash Redis REST counter to limit each client network to 30 requests in a 60-second window. The limiter hashes the client IP before storing a counter. It does not store raw IP addresses and is not user authentication.

## Preview configuration

The `privacy-shield-dev` preview currently uses these Preview-only Vercel variables:

- `UPSTASH_REDIS_REST_URL`
- `UPSTASH_REDIS_REST_TOKEN`
- `RATE_LIMIT_HASH_SECRET`
- `REQUIRE_RATE_LIMIT=true`

When `REQUIRE_RATE_LIMIT=true`, the API fails closed with HTTP 503 if Redis is missing or unavailable. Production deployments also fail closed automatically whenever `VERCEL_ENV=production`, even if the flag was accidentally omitted. The preview must be redeployed after changing environment variables.

## Production release requirements

Do not merge the API branch into `main` or switch the production API deployment until all of these are true:

1. Create a dedicated production Upstash database (preferred) or explicitly approve reuse of the preview database.
2. Add the four variables above to the Vercel `easyenglish-api` Production environment. Use the production database URL and token, a separate long random `RATE_LIMIT_HASH_SECRET`, and `REQUIRE_RATE_LIMIT=true`.
3. Rotate any Gemini API key that has ever been embedded in the public frontend. Set the replacement only in the Vercel `GEMINI_API_KEY` environment variable; never put it in frontend source or chat.
4. Redeploy the production API and verify the health endpoint, a normal approved-text request, server-side rejection of unredacted identifiers, and HTTP 429 behavior after the configured limit.
5. Confirm the GitHub Pages Android app is calling `https://easyenglish-api.vercel.app/api/translate`, while the Vercel preview continues using its same-origin proxy.

Do not deploy the production frontend until the production API is ready. A passing unit test suite does not prove that Vercel secrets, Redis connectivity, CORS, or the live Android app path are configured correctly.

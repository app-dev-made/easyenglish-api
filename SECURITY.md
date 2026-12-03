# EasyEnglish API protection setup

The API includes an optional shared rate limiter backed by Upstash Redis REST. It is intentionally fail-open until the required Vercel environment variables are configured, so an unconfigured preview does not unexpectedly stop working.

## Enable rate limiting on the preview deployment

1. Create a Redis database in Upstash for the EasyEnglish preview environment.
2. In the Vercel project that deploys `easyenglish-api`, add these **Preview** environment variables:
   - `UPSTASH_REDIS_REST_URL`: the database REST URL.
   - `UPSTASH_REDIS_REST_TOKEN`: the database REST token.
   - `RATE_LIMIT_HASH_SECRET`: a separate long, random secret used to hash client IP addresses before they become Redis keys.
   - `REQUIRE_RATE_LIMIT`: `true`.
3. Redeploy the `privacy-shield-dev` preview.
4. Verify normal requests work and that repeated requests from the same network receive HTTP 429 after 30 requests in a rolling 60-second counter window.

When `REQUIRE_RATE_LIMIT=true`, the API fails closed with HTTP 503 if Redis is missing or unavailable. Do not set this flag before the other three variables are present and the preview is ready to redeploy.

The limiter stores only a keyed SHA-256 digest of the client IP, not the raw address. The counter expires after 60 seconds. This reduces casual abuse; it is not user authentication and does not guarantee protection against distributed abuse.

## Important deployment boundary

Configure these variables for **Preview only** while validating this branch. Do not change Production environment variables or deploy/merge this branch to production as part of this work.

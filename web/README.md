# Clause web

The customer chat frontend is a Next.js app. It sends browser requests to a same-origin server route, which validates input, rate-limits requests, and forwards them to the FastAPI backend. Backend and provider secrets stay on the server.

## Run locally

1. Use Node.js 22.x and start the API from `api/` using the setup in [`api/README.md`](../api/README.md).
2. In `web/`, copy `.env.example` to `.env.local`. For local development, the API URL defaults to `http://127.0.0.1:8000`; the API key can be left blank.
3. Install and start the frontend:

   ```sh
   npm ci
   npm run dev
   ```

Open [http://localhost:3000](http://localhost:3000). The API allows unauthenticated `/ask` requests only outside Vercel; local rate limits are process-local.

## Deploy to Vercel

Deploy the backend and frontend as separate Vercel projects from the same Git repository:

1. Deploy the API with **Root Directory** `api/` and configure its hosted Qdrant, model-provider and PostgreSQL checkpoint settings using [`api/README.md`](../api/README.md#deploy-to-vercel). Set a long random `RAG_API_KEY`.
2. Create a second Vercel project for this frontend and set **Root Directory** to `web/`. Use Node.js **22.x**.
3. Add these environment variables to the frontend project:

   | Variable | Value |
   | --- | --- |
   | `CLAUSE_API_URL` | The deployed API origin, e.g. `https://your-api.vercel.app` |
   | `CLAUSE_API_KEY` | The same secret configured as the API's `RAG_API_KEY` |
   | `UPSTASH_REDIS_REST_URL` | Upstash Redis REST URL |
   | `UPSTASH_REDIS_REST_TOKEN` | Upstash Redis REST token |

4. Deploy. The shared Redis-backed limiter allows 12 messages per IP per minute. Production chat requests fail closed if the API secret or Upstash credentials are missing.

The shared API key protects the backend from direct unauthenticated requests; it is never sent to client-side JavaScript. The browser only communicates with the frontend's `/api/chat` route.

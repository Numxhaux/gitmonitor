# GitHub Monitor frontend

React application built with Vite. The frontend calls the backend API; it does
not contain OAuth client secrets, database credentials, JWT signing keys, or
webhook secrets.

## Setup

From this directory:

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

Set `VITE_API_BASE_URL` in `.env` to the backend API base URL, including `/api`
and without a trailing slash. For local development, use:

```text
VITE_API_BASE_URL=http://localhost:5000/api
```

For deployment, set it to the public HTTPS API URL, for example:

```text
VITE_API_BASE_URL=https://api.example.com/api
```

Vite embeds `VITE_` variables in browser code. They are public configuration,
not secrets. Never put GitHub OAuth secrets, JWT signing keys, database
connection strings, or webhook secrets in this file.

The backend's `FRONTEND_URL` must match the frontend origin (for example
`https://app.example.com`) so OAuth redirects and CORS use the deployed site.
See [the backend setup documentation](../backend/ReadMe.md#local-setup-and-environment-configuration)
for backend variables, OAuth callback configuration, and webhook URL guidance.

## Available scripts

- `npm run dev` — start the Vite development server.
- `npm run build` — create a production build in `dist`.
- `npm run lint` — run ESLint.
- `npm run preview` — preview the production build locally.

Running the desktop app

npm run dev
That's it. It should already be open on your screen — I just launched it. Hot-reloads the UI as you edit.

Other commands:

Command	What it does
npm run dev	Dev mode with hot reload
npm start	Run the built output (production-like)
npm run e2e	287 Playwright tests against the real app
npm test	90 unit tests
npm run typecheck	Both TS projects
npm run dist:win	Build a Windows installer
npm run dist:mac	Build macOS (Apple silicon + Intel)
Running the web app

docker compose up -d      # Postgres, Redis, MinIO
cd web && npm run dev     # http://localhost:3000
Docker is already up; the web dev server is running too.

Remove-Item -Recurse -Force "$env:APPDATA\autosermon"

autosermon+clerk_test@example.com Sermon!Test9421 424242

stripe listen --forward-to localhost:3000/api/webhooks/stripe
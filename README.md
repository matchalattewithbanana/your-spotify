# Your Spotify — Render deployment

A reproducible source patch against [Your Spotify](https://github.com/Yooooomi/your_spotify) revision `fdd81ef89119159eac375fa2422d83e1765cff5e` (1.20.1). GPL-3.0; upstream authorship and license remain intact. This repository contains the exact reliability patch prepared from the uploaded source archive, not the entire upstream tree.

Run `sh prepare-source.sh` to fetch the pinned upstream source, verify the SHA-256 of the compressed patch, and apply it into `source/`. The resulting directory includes source code, the upstream license, modified code and seven isolated tests. Alternatively, `cat patches/patch-* | gzip -dc > importer.patch` reconstructs the readable unified diff.

`docker build -f Dockerfile.render -t your-spotify-render .` builds a single-port image. Full typecheck and build are enforced. Local isolated tests passed before packaging; cloud build and end-to-end tests are still required.

## Deploy
Use a free Render Git-backed Docker web service, Singapore, Dockerfile path ./Dockerfile.render and PORT=10000. Test with an isolated database first. Configure APP_URL to the exact service origin, SPOTIFY_PUBLIC, SPOTIFY_SECRET, MONGO_ENDPOINT, MONGO_NO_ADMIN_RIGHTS=true and TZ=Asia/Kolkata in Render, never in Git. Register the corresponding /api/oauth/spotify/callback URI. Do not start a second tracker against production data before stopping the previous tracker.

The patch adds bounded HTTP timeouts, controlled 429 handling, batch checkpoints after writes, actual listening duration, metadata reuse and safer deduplication. It does not yet provide a durable upload store or SQLite cache. See RENDER-IMPORT-PATCH.md in the reconstructed source for details.

No personal exports or credentials are included. Keep this repository separate from Tempo and Serenity-Core.

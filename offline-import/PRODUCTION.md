# Production hardening

Extended-history uploads are normalized before being compressed into an owner-scoped MongoDB GridFS bucket. Each source file is loaded independently (maximum 20 MB per upload file); normalized records are processed in 250-row batches. Raw network/device/account fields are stripped. The checkpoint is committed after successful database writes. Interrupted durable jobs resume on startup, successful jobs delete their upload blobs, and failed jobs can be retried or cleaned up. Old ephemeral imports require re-uploading. MongoDB remains the source of truth.

The live Spotify poller respects persisted Retry-After deadlines, avoids ten redundant retries per poll, and accepts TRACKING_ENABLED=0 for testing. SPOTIFY_ALLOWED_USER_ID limits OAuth login to the designated Spotify account. Set SPOTIFY_API_PAUSE_UNTIL only for an established upstream cooldown.

The single-process deployment retains its frontend, backend, same-origin OAuth, secure cookies, migrations, and bounded metadata worker. Production remains one active tracker; keep preview and retired service suspended when not needed. No credentials in Git.

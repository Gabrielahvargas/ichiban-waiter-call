# Pending migrations (not applied)

Preview and the published app share one database, so these files are kept out of
`supabase/migrations/` until the owner authorises applying them.

To activate the "Música por función" pilot:
1. Apply `20261129180000_music_by_function.sql` with the migration tool (byte-for-byte),
   then move it into `supabase/migrations/`.
2. Create a private storage bucket `show-music` (15MB limit, audio/mpeg) with the storage
   tool and add admin-only policies on `storage.objects` for `bucket_id = 'show-music'`.
3. In Settings → "Música por función", choose table, upload MP3, seconds, player screen, save, enable.

Isolated verification: `bash supabase/pending-migrations/test/run.sh` (local throwaway Postgres).

# Music migrations — applied November 29, 2026

The owner authorised activation. Both SQL files were applied byte-for-byte through
the migration tool and are recorded in `drizzle/migrations/0008_music_by_function.sql`
and `0009_music_multi_track.sql`. Do not apply these copies again; they remain here
for the isolated regression tests.

Private bucket `show-music` was created (15MB, audio/mpeg). Admin-only storage
policies are recorded in `drizzle/migrations/0010_show_music_private_storage.sql`.
No rules were enabled during activation.

## Original pilot instructions (historical)

Preview and the published app share one database, so these files are kept out of
`supabase/migrations/` until the owner authorises applying them.

To activate the "Música por función" pilot:
1. Apply `20261129180000_music_by_function.sql` with the migration tool (byte-for-byte),
   (the tool records applied SQL in `drizzle/migrations/`).
2. Create a private storage bucket `show-music` (15MB limit, audio/mpeg) with the storage
   tool and add admin-only policies on `storage.objects` for `bucket_id = 'show-music'`.
3. In Settings → "Música por función", choose table, upload MP3, seconds, player screen, save, enable.

Isolated verification: `bash supabase/pending-migrations/test/run.sh` (local throwaway Postgres).

## v2: song library + many rules (`20261129190000_music_multi_track.sql`)
Apply after the v1 file, byte-for-byte, same authorisation. Adds `music_tracks`, rules keyed by
table + button (1-4) + gesture (single/double, exact), rule removal keeps past orders, songs used
by a rule cannot be deleted, and the enqueue reads any mapped physical event. A saved v1 rule is
converted to a library song + "button 1, double tap" rule and stays in its on/off state.
Storage: same private `show-music` bucket; new uploads go under `tracks/`.

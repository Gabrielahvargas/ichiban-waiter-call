<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Tabit sales access lives only in `src/lib/tabit/adapter.server.ts` (`fetchSalesSince`); sync/ranking code depends on that interface. Why: Tabit has no public API, so the real contract can be dropped in without touching the rest.
- Sales items are classified at read time (`src/modules/sales/classify.ts`), not stored. Why: editing classification rules corrects past data immediately.
- Shared waiter-area bulbs are a list (`app_settings.shared_light_device_ids`) discovered by name; every sync sends the same command to all of them. Why: several SERVER bulbs must stay in lockstep and survive re-pairing in Smart Life.
- Physical button mapping is resolved by the existing per-table database configuration, never by a global bridge renumbering. Why: different physical button layouts must coexist without changing other tables.
- Call ingestion commits before best-effort SERVER dispatch; table SHOW commands remain separate. Mark shared dispatch sent only after every SERVER succeeds, scoped to commands existing at sync start. Why: light quota failures must not lose calls or falsely acknowledge partial dispatches.
- Smart Life local hub scenes (lights reacting offline) are configured and verified separately in Smart Life, never created from this app. Why: Lovable has no reliable official way to author local Zigbee scenes, so the app only handles cloud call/attend logic.
- AI features call Lovable AI Gateway only from `src/lib/ai/*.server.ts`, behind admin-checked server functions. Why: keeps the key server-side and limits cost to admins.
- TV assignment overlays keep their date/shift toolbar sticky within a bounded content scroller and focus the date first. Why: long waiter lists must not push the date and shift outside the TV viewport.
- Show music ("Música por función") lives in `src/modules/music/` (one `ShowEngine` for preview and orders; targets interface, only `screen_local`). Orders are created from `button_events` (outbox) by `music_enqueue_from_event`, never inside `ingest_button_event`. Why: music failures must never touch calls or SERVER lights, and retries stay idempotent.
- Show scheduling derives app receipt from the order's existing ten-second expiry window and uses server time plus monotonic waiting; reserve the screen while preparing and cancel on teardown. Why: the current bridge does not forward physical event time, and TV clock drift or unmounts must not cause duplicate or stale playback.
- Schema for unapproved pilots stays in `supabase/pending-migrations/` with a local throwaway-Postgres test until the owner authorises applying it. Why: preview and production share one database.
- The gateway webhook skips call and SERVER-light side effects when `ingest_button_event` reports `duplicate`; a 503 for a failed music enqueue is therefore safe on any button. Why: redeliveries must only finish the idempotent music enqueue, never repeat call/light work.
- Keep the screen music controller mounted and portal its controls into the audio menu. Why: opening or closing a menu must not stop playback or reset audio activation.
- Direct screen attendance updates only the exact pending call ID after paired-screen scope or team authorization, then reconciles SERVER best-effort; demo never dispatches lights. Why: stale taps must not finish a newer call, and lighting failures must not roll back attendance.
- Pending CallCard uses one full-surface button with non-hit-testing text children and touch-manipulation. Why: every visible region must activate the same attendance action without nested touch targets.
- The table tablet (`/tablet`, `src/modules/tablet/`, `src/lib/tablet.server.ts`) is a paired device that plays SHOW/FUEGO audio itself through `ShowEngine` and the local track cache, reading song and seconds from the matching `music_rules` row; it never creates or claims music orders, and `runAction` only plays audio for origin `tablet`. Why: physical/Tuya events must stay untouched and one press must never produce two playbacks.
- A table is held by one tablet at a time in `tablet_table_claims` (server-only, service role after `screen_state`); every tablet light, call and safety-colour write first checks the claim. Selecting reserves, saves the bulbs' real state, sends the safety colour and only then marks the claim active; deselecting restores before deleting. Why: two tablets must never fight over a table or restore each other's lights.
- Table light state helpers (`restoreCommands`, `hexToHsv`, presets) are pure in `src/modules/tablet/light-state.ts`; `tuya.server.ts` only does the network part. The per-table safety colour is `dining_tables.safety_color`. Why: the restore logic is testable without Tuya and the colour is shared by every tablet.
- Tablet button layout, colours, labels and the chosen table number live in the device's localStorage (`ichiban.tablet.config`); the server claim is the authority on whether the table is really held. Why: button looks are per-device preferences, table ownership is not.
- Built-in tablet button and call-screen texts are resolved through `src/modules/tablet/labels.ts` with the shared `translate()`; `src/test/tablet-language.test.ts` fails if the ES/EN tablet keys differ. Why: no tablet label may be fixed to one language.
- Keep the tablet's persisted `reset` action ID for END TABLE; table release stays in the settings sheet. Why: renaming visible labels must preserve saved button layouts and prevent accidental table release.
- Tests that start two server calls at once must not rely on mocked dynamic imports resolving for both (one reached the real backend); simulate the interleaving with a hook instead. Why: preview and production share one database.
- Tablet light commands count a bulb as answered only from explicit positive accepted counts from Tuya. Selection and effects accept a partial answer; unlinking a table always frees it and reports partial/failed restoration; RESTORE keeps the table and fails only when no bulb answers; physical flows stay strict. Why: a bulb Tuya refuses must neither trap a tablet on a table nor be reported as fully restored.

# Show-music browser harness (local fixtures, no Lovable Cloud)

Renders the real Settings library card and the real `ShowEngine` in headless Chromium,
backed by a fake in-browser store (localStorage). It does NOT touch the shared database,
storage, webhook, Railway or Smart Life. Matching on the server is proven separately by
`supabase/pending-migrations/test/run.sh`.

    mkdir -p /tmp/music-fixtures && cd /tmp/music-fixtures
    ffmpeg -f lavfi -i "sine=frequency=440:duration=4" -ac 1 -b:a 64k song-a.mp3
    ffmpeg -f lavfi -i "sine=frequency=880:duration=6" -ac 1 -b:a 64k song-b.mp3
    mkdir -p /tmp/browser/music-h && cp tests/music-harness/* /tmp/browser/music-h/
    bun /tmp/browser/music-h/build.ts
    (cd /tmp/browser/music-h && python3 -m http.server 8091 &) ; python3 /tmp/browser/music-h/music_check.py

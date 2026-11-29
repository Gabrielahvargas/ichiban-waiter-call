import asyncio, json
from playwright.async_api import async_playwright, expect

URL = "http://localhost:8091/index.html"
SCREEN = "11111111-1111-1111-1111-111111111111"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True, args=["--autoplay-policy=no-user-gesture-required"])
        page = await (await b.new_context(viewport={"width": 1280, "height": 1800})).new_page()
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        page.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
        try:
            await page.goto(URL)
            await page.evaluate("localStorage.setItem('ichiban.language','es')")
            await page.reload()
            await expect(page.get_by_text("Aún no hay canciones")).to_be_visible()
            # upload A then B, one at a time
            for f in ["song-a.mp3", "song-b.mp3"]:
                await page.get_by_test_id("music-file").set_input_files(f"/tmp/music-fixtures/{f}")
                await expect(page.get_by_test_id("music-track").filter(has_text=f)).to_be_visible()
            await expect(page.get_by_test_id("music-track")).to_have_count(2)
            print("check 1 ok: two MP3s in library:", await page.get_by_test_id("music-track").all_inner_texts())
            # invalid file rejected, library kept
            open("/tmp/music-fixtures/fake.mp3","wb").write(b"RIFFnotmp3")
            await page.get_by_test_id("music-file").set_input_files("/tmp/music-fixtures/fake.mp3")
            await expect(page.get_by_text("El archivo no es un MP3 válido.")).to_be_visible()
            await expect(page.get_by_test_id("music-track")).to_have_count(2)
            print("check 2 ok: invalid file rejected, both songs kept")

            async def add_rule(table, button_label, gesture_label, song, secs):
                await page.get_by_role("button", name="Agregar regla").click()
                form = page.get_by_role("form")
                await form.get_by_label("Mesa", exact=True).select_option(str(table))
                await form.get_by_label("Botón", exact=True).select_option(label=button_label)
                await form.get_by_label("Gesto", exact=True).select_option(label=gesture_label)
                await form.get_by_label("Canción", exact=True).select_option(label=song)
                await form.get_by_label("Duración (segundos)", exact=True).fill(str(secs))
                await form.get_by_label("Reproductor", exact=True).select_option(SCREEN)
                await form.get_by_role("switch", name="Activada").click()
                await form.get_by_role("button", name="Guardar regla").click()
                await expect(page.get_by_role("form")).to_have_count(0)

            await add_rule(300, "1 Botón de cocinero", "Dos toques", "song-a.mp3", 3)
            await add_rule(300, "2 Botón de meseros / cumpleaños", "Un toque", "song-b.mp3", 2)
            # duplicate slot rejected
            await page.get_by_role("button", name="Agregar regla").click()
            form = page.get_by_role("form")
            await form.get_by_label("Mesa", exact=True).select_option("300")
            await form.get_by_label("Botón", exact=True).select_option(label="1 Botón de cocinero")
            await form.get_by_label("Gesto", exact=True).select_option(label="Dos toques")
            await form.get_by_role("button", name="Guardar regla").click()
            await expect(form.get_by_text("Esta mesa ya tiene una regla para ese botón y gesto.")).to_be_visible()
            await form.get_by_role("button", name="Cancelar").click()
            print("check 3 ok: duplicate table+button+gesture blocked in UI")
            # tooltip/help present
            await page.get_by_role("button", name="Agregar regla").click()
            await expect(page.get_by_text("Asignar audio no configura Smart Life ni crea o atiende una llamada.", exact=False)).to_be_visible()
            await page.get_by_role("form").get_by_role("button", name="Cancelar").click()

            # reload: both persist
            await page.reload()
            rules = page.get_by_test_id("music-rule")
            await expect(rules).to_have_count(2)
            texts = await rules.all_inner_texts()
            print("check 4 ok: after reload rules =", [t.replace("\n"," | ") for t in texts])
            assert "song-a.mp3 · 3 s" in texts[0] and "1 Botón de cocinero" in texts[0] and "Dos toques" in texts[0]
            assert "song-b.mp3 · 2 s" in texts[1] and "2 Botón de meseros" in texts[1] and "Un toque" in texts[1]
            await page.screenshot(path="/tmp/browser/music-h/settings.png")

            press = lambda t,bn,c,s=SCREEN: page.evaluate("([s,t,b,c]) => window.pressButton(s,t,b,c)", [s,t,bn,c])
            ra = await press(300,1,"double_click"); print("check 5 A:", ra)
            assert ra["track"]=="song-a.mp3" and ra["reason"]=="limit" and 2.8 <= ra["wallSeconds"] <= 4.0
            rb = await press(300,2,"single_click"); print("check 6 B:", rb)
            assert rb["track"]=="song-b.mp3" and rb["reason"]=="limit" and 1.8 <= rb["wallSeconds"] <= 3.0
            for args in [(300,1,"single_click"),(300,2,"double_click"),(300,3,"single_click"),(500,1,"double_click"),(300,1,"long_click")]:
                r = await press(*args); assert r["result"]=="no_order", (args, r)
            r = await press(300,1,"double_click","22222222-2222-2222-2222-222222222222"); assert r["result"]=="no_order"
            print("check 7 ok: wrong gesture / other button / other table / long / other screen -> no playback")

            # same track on another button; edit only B; disable; remove
            await add_rule(500, "4 Llamada atendida / botón verde", "Un toque", "song-a.mp3", 2)
            await expect(page.get_by_test_id("music-track").filter(has_text="song-a.mp3")).to_contain_text("usada en 2 regla(s)")
            rg = await press(500,4,"single_click"); assert rg["track"]=="song-a.mp3", rg
            print("check 8 ok: same song on two buttons, green button rule plays", rg["wallSeconds"])
            b_row = page.get_by_test_id("music-rule").filter(has_text="Botón de meseros")
            await b_row.get_by_role("button", name="Editar").click()
            await page.get_by_role("form").get_by_label("Duración (segundos)", exact=True).fill("4")
            await page.get_by_role("form").get_by_role("button", name="Guardar regla").click()
            await page.reload()
            a_row = page.get_by_test_id("music-rule").filter(has_text="Botón de cocinero")
            await expect(a_row).to_contain_text("song-a.mp3 · 3 s")
            await expect(page.get_by_test_id("music-rule").filter(has_text="Botón de meseros")).to_contain_text("song-b.mp3 · 4 s")
            print("check 9 ok: editing B to 4 s left A at 3 s")
            # song in use cannot be removed
            await expect(page.get_by_test_id("music-track").filter(has_text="song-b.mp3").get_by_role("button", name="Quitar canción")).to_be_disabled()
            # disable A via switch
            await a_row.get_by_role("switch").click()
            await expect(a_row).to_contain_text("Apagada")
            r = await press(300,1,"double_click"); assert r["result"]=="no_order"
            rb2 = await press(300,2,"single_click"); assert rb2["track"]=="song-b.mp3" and 3.8 <= rb2["wallSeconds"] <= 5.0, rb2
            print("check 10 ok: A off -> silent; B still plays with new 4 s:", round(rb2["wallSeconds"],2))
            await a_row.get_by_role("button", name="Quitar").click()
            await expect(page.get_by_test_id("music-rule")).to_have_count(2)
            await expect(page.get_by_test_id("music-track")).to_have_count(2)
            print("check 11 ok: removed A rule; other rules and both songs kept")

            # preview / stop
            row = page.get_by_test_id("music-track").filter(has_text="song-b.mp3")
            await row.get_by_role("button", name="Escuchar").click()
            await expect(row.get_by_role("button", name="Detener")).to_be_visible()
            await row.get_by_role("button", name="Detener").click()
            await expect(row.get_by_role("button", name="Escuchar")).to_be_visible()
            print("check 12 ok: preview starts and stops")
            # English labels
            await page.evaluate("localStorage.setItem('ichiban.language','en')"); await page.reload()
            await expect(page.get_by_test_id("music-rule").first).to_contain_text("Table")
            print("check 13 ok: EN:", (await page.get_by_test_id("music-rule").all_inner_texts())[0].replace("\n"," | "))
            print("page errors:", errs)
            assert not errs
        except Exception:
            print(await page.locator("body").aria_snapshot()); await page.screenshot(path="/tmp/browser/music-h/failure.png"); raise
        await b.close()
asyncio.run(main())

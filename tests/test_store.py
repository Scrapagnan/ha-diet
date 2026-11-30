import pytest

from custom_components.shared_diet.store import ConflictError, DietStore


async def test_create_save_and_reload(hass, hass_storage):
    s = DietStore(hass)
    await s.async_load()
    p = await s.async_create_profile("Luca")
    p["name"] = "Luca S."
    saved = await s.async_save_profile(p)
    assert saved["rev"] == 2
    s2 = DietStore(hass)
    await s2.async_load()
    assert s2.profiles[p["id"]]["name"] == "Luca S."


async def test_stale_rev_raises_conflict(hass):
    s = DietStore(hass)
    await s.async_load()
    p = await s.async_create_profile("Anna")
    a, b = dict(p), dict(p)
    await s.async_save_profile(a)
    with pytest.raises(ConflictError):
        await s.async_save_profile(b)


async def test_listener_called_on_change(hass):
    s = DietStore(hass)
    await s.async_load()
    calls = []
    unsub = s.async_add_listener(lambda: calls.append(1))
    await s.async_create_profile("X")
    unsub()
    await s.async_create_profile("Y")
    assert calls == [1]


async def test_mutating_returned_dict_does_not_touch_store(hass):
    s = DietStore(hass)
    await s.async_load()
    p = await s.async_create_profile("Mia")
    p["rev"] = 99
    p["name"] = "Hacked"
    assert s.profiles[p["id"]]["name"] == "Mia"
    assert s.profiles[p["id"]]["rev"] == 1


async def test_save_unknown_id_raises_key_error(hass):
    s = DietStore(hass)
    await s.async_load()
    with pytest.raises(KeyError):
        await s.async_save_profile({"id": "nope", "rev": 1})


async def test_delete_unknown_is_noop_without_notify(hass):
    s = DietStore(hass)
    await s.async_load()
    calls = []
    s.async_add_listener(lambda: calls.append(1))
    await s.async_delete_profile("nope")
    assert calls == []
    p = await s.async_create_profile("Tom")
    await s.async_delete_profile(p["id"])
    assert s.profiles == {}
    assert calls == [1, 1]


async def test_delete_profile_removes_it_from_shared_with(hass):
    s = DietStore(hass)
    await s.async_load()
    gone = await s.async_create_profile("Gone")
    kept = await s.async_create_profile("Kept")
    other = await s.async_create_profile("Other")
    meal = lambda mid, shared: {"id": mid, "name": "Pranzo", "time": None, "options": [], "shared_with": shared}
    kept["week"]["0"] = [meal("a", [gone["id"], other["id"]]), meal("b", None), meal("c", [])]
    kept["exceptions"]["2026-11-18"] = [meal("d", [gone["id"]])]
    kept = await s.async_save_profile(kept)
    await s.async_delete_profile(gone["id"])
    after = s.profiles[kept["id"]]
    assert [m["shared_with"] for m in after["week"]["0"]] == [[other["id"]], None, []]
    assert after["exceptions"]["2026-11-18"][0]["shared_with"] == []
    assert after["rev"] == kept["rev"]  # no rev bump: open drafts keep saving without a conflict


async def test_sharing_change_is_mirrored_on_the_other_profile(hass):
    s = DietStore(hass)
    await s.async_load()
    a = await s.async_create_profile("A")
    b = await s.async_create_profile("B")
    c = await s.async_create_profile("C")
    meal = lambda mid, name, shared=None: {"id": mid, "name": name, "time": None, "options": [], "shared_with": shared}
    a["week"]["0"] = [meal("a1", "Pranzo")]
    a = await s.async_save_profile(a)
    b["week"]["0"] = [meal("b1", "pranzo "), meal("b2", "Cena")]
    b["week"]["1"] = [meal("b3", "Pranzo")]
    b = await s.async_save_profile(b)

    a["week"]["0"][0]["shared_with"] = [c["id"]]  # A stops sharing Monday's Pranzo with B
    a = await s.async_save_profile(a)
    after = s.profiles[b["id"]]
    assert after["week"]["0"][0]["shared_with"] == [c["id"]]  # "everyone" becomes everyone but A
    assert after["week"]["0"][1]["shared_with"] is None  # other meal untouched
    assert after["week"]["1"][0]["shared_with"] is None  # other day untouched
    assert after["rev"] == b["rev"] + 1  # an open draft of B merges instead of overwriting

    a["week"]["0"][0]["shared_with"] = None  # back to everyone: B lists A again
    a = await s.async_save_profile(a)
    assert a["id"] in s.profiles[b["id"]]["week"]["0"][0]["shared_with"]

    rev = s.profiles[b["id"]]["rev"]
    a["name"] = "A2"  # no sharing change: B untouched
    a = await s.async_save_profile(a)
    assert s.profiles[b["id"]]["rev"] == rev

    a["week"]["0"][0]["shared_with"] = []  # A shares with nobody; then C adds a Pranzo: it must exclude A too
    a = await s.async_save_profile(a)
    c["week"]["0"] = [meal("c1", "Pranzo")]
    c = await s.async_save_profile(c)
    assert c["week"]["0"][0]["shared_with"] == [b["id"]]
    assert s.profiles[a["id"]]["week"]["0"][0]["shared_with"] == []

    c["week"]["0"].append(meal("c2", "Cena", []))  # a new meal excluding B: B's Cena excludes C
    await s.async_save_profile(c)
    assert s.profiles[b["id"]]["week"]["0"][1]["shared_with"] == [a["id"]]


async def test_raising_listener_does_not_block_others_or_fail_save(hass):
    s = DietStore(hass)
    await s.async_load()
    calls = []

    def boom():
        raise RuntimeError("listener broke")

    s.async_add_listener(boom)
    s.async_add_listener(lambda: calls.append(1))
    p = await s.async_create_profile("Ola")
    assert calls == [1]
    assert s.profiles[p["id"]]["name"] == "Ola"

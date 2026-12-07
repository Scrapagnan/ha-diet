// Run: node tests/js/resolve.test.mjs. Loads the panel's meal resolution, recipe expansion and read views without a browser.
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadPanel } from "./load.mjs";

const ctx = {
  // The panel constructor calls attachShadow(); a plain stub is enough for rendering helpers.
  // Tests run as an admin (every profile editable) unless they set hass.user themselves.
  HTMLElement: class {
    #hass = { user: { id: "admin", is_admin: true } };
    get _hass() { return this.#hass; }
    set _hass(h) { if (h) h.user ??= { id: "admin", is_admin: true }; this.#hass = h; }
    attachShadow() { this.shadowRoot = { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] }; }
  },
  customElements: { get: () => undefined, define() {} },
  crypto: globalThis.crypto, // uid() in the panel
  CustomEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
};
const { expandItem, fmtItem, resolveMeal, cleanProfile, cleanRecipe, setRecipeQty, matchRecipes, cadenceRange, sumItems, nearestMeal, SharedDietPanel, todoAddHtml, todayPlan } = loadPanel(ctx, [
  "expandItem", "fmtItem", "resolveMeal", "cleanProfile", "cleanRecipe", "setRecipeQty", "matchRecipes", "cadenceRange", "sumItems",
  "nearestMeal", "SharedDietPanel", "todoAddHtml", "todayPlan",
]);
// Recipe draft cleaning: trims, drops alternatives without food and ingredients left without any, keeps ids and rev, rejects negative quantities.
{
  const cleaned = cleanRecipe({ id: "r1", name: "  Pancake ", note: " Mescolare ", rev: 3, ingredients: [
    { id: "i1", alts: [{ id: "a1", food: " Farina ", qty: 60, unit: " g " }, { id: "a9", food: "  ", qty: 1, unit: "pz" }] },
    { id: "i2", alts: [{ id: "a2", food: "  ", qty: 1, unit: "pz" }] },
    { id: "i3", alts: [{ id: "a3", food: "Uova", qty: null, unit: "" }] },
  ] });
  assert.deepEqual(JSON.parse(JSON.stringify(cleaned)), { id: "r1", name: "Pancake", note: "Mescolare", rev: 3, ingredients: [
    { id: "i1", alts: [{ id: "a1", food: "Farina", qty: 60, unit: "g" }] },
    { id: "i3", alts: [{ id: "a3", food: "Uova", qty: null, unit: "" }] },
  ] });
  assert.throws(() => cleanRecipe({ id: "r1", name: " ", note: "", rev: 1, ingredients: [] }), /obbligatorio/);
  assert.throws(() => cleanRecipe({ id: "r1", name: "X", note: "", rev: 1, ingredients: [{ id: "i", alts: [{ id: "a", food: "Sale", qty: -1, unit: "g" }] }] }), /negativa/);
}

const plain = (v) => JSON.parse(JSON.stringify(v));
const RECIPES = {
  r1: {
    id: "r1", name: "Pancake", note: "Mescolare", rev: 1,
    ingredients: [
      { id: "i1", alts: [{ id: "a1", food: "Farina", qty: 60, unit: "g" }] },
      { id: "i2", alts: [{ id: "a2", food: "Uova", qty: 1, unit: "pz" }] },
      { id: "i3", alts: [{ id: "a3", food: "Sale", qty: null, unit: "g" }] },
    ],
  },
  r2: {
    id: "r2", name: "Cappuccino", note: "", rev: 1,
    ingredients: [
      { id: "i4", alts: [{ id: "a4", food: "Latte", qty: 100, unit: "ml" }, { id: "a5", food: "Soia", qty: 120, unit: "ml" }] },
      { id: "i5", alts: [{ id: "a6", food: "Caffè", qty: null, unit: "" }] },
    ],
  },
};

// expandItem: defaults, profile overrides, override on a null default, missing recipe.
{
  const e = plain(expandItem({ recipe: "r1" }, {}, RECIPES));
  assert.equal(e.food, "Pancake");
  assert.equal(e.note, "Mescolare");
  assert.equal(e.missing, false);
  assert.deepStrictEqual(e.ingredients.map((i) => i.qty), [60, 1, null]);
}
{
  const p = { recipe_qty: { r1: { a1: 40, a3: 2 } } };
  const e = plain(expandItem({ recipe: "r1" }, p, RECIPES));
  assert.deepStrictEqual(e.ingredients.map((i) => i.qty), [40, 1, 2]);
  assert.deepStrictEqual(e.ingredients.map((i) => i.unit), ["g", "pz", "g"]);
}
{
  const e = plain(expandItem({ recipe: "nope" }, {}, RECIPES));
  assert.deepStrictEqual(e, { recipe: "nope", food: "Ricetta mancante", note: "", ingredients: [], missing: true, choices: [] });
}

// fmtItem mirrors format_item.
{
  const e = expandItem({ recipe: "r1" }, {}, RECIPES);
  assert.equal(fmtItem(e), "Pancake: Farina 60 g, Uova 1 pz, Sale");
  assert.equal(fmtItem(expandItem({ recipe: "nope" }, {}, RECIPES)), "Ricetta mancante");
  assert.equal(fmtItem({ food: "Pasta", qty: 80, unit: "g", note: "" }), "Pasta 80 g");
  assert.equal(fmtItem({ food: "Olio", qty: null, unit: "", note: "q.b." }), "Olio (q.b.)");
}

// resolveMeal expands recipe alternatives with the profile and recipes.
{
  const meal = { id: "m1", name: "Colazione", time: "08:00", options: [[{ alts: [{ recipe: "r1" }, { food: "Latte", qty: 200, unit: "ml", note: "" }] }]] };
  const r = plain(resolveMeal(meal, { option: 0, lines: {} }, { recipe_qty: { r1: { a1: 40 } } }, RECIPES));
  assert.equal(r.items[0].food, "Pancake");
  assert.equal(r.items[0].ingredients[0].qty, 40);
  const alt = plain(resolveMeal(meal, { option: 0, lines: { 0: 1 } }, {}, RECIPES));
  assert.equal(fmtItem(alt.items[0]), "Latte 200 ml");
}

// M3: a line with no alternative is dropped instead of throwing.
{
  const meal = { id: "m1", name: "Colazione", time: null, options: [[{ alts: [] }, { alts: [{ food: "Latte", qty: 200, unit: "ml", note: "" }] }]] };
  const r = plain(resolveMeal(meal, { option: 0, lines: {} }, {}, RECIPES));
  assert.deepEqual(r.items.map(fmtItem), ["Latte 200 ml"]);
}

// I1: a draft on a recipe deleted by another user is dropped and announced; our own delete (pushed before its reply) is not.
{
  const p = new SharedDietPanel();
  const flashes = [];
  p._flash = (t) => flashes.push(t);
  p._recipes = {};
  p._rDrafts = { r1: { id: "r1", name: "Pancake" }, r2: { id: "r2", name: "Caffè" } };
  p._deletingId = "r2";
  p._syncRecipe();
  assert.deepEqual(flashes, ["Ricetta «Pancake» eliminata da un altro utente: modifiche scartate"]);
  assert.deepEqual(Object.keys(p._rDrafts), []);
}

// I2: an edit in one meal's grams field is copied into the same ingredient elsewhere, and only its reset button is toggled.
{
  const fakeRow = (rid, iid) => {
    const reset = { hidden: true };
    const ing = { querySelector: () => reset };
    return { dataset: { ch: "rqty", rid, iid }, value: "", closest: () => ing, reset };
  };
  const a = fakeRow("r1", "i1"), b = fakeRow("r1", "i1"), other = fakeRow("r1", "i2");
  const p = new SharedDietPanel();
  p.shadowRoot = { querySelectorAll: () => [a, b, other] };
  a.value = "40";
  p._syncRecipeQty(a, 40);
  assert.equal(String(b.value), "40");
  assert.equal(other.value, "");
  assert.equal(a.reset.hidden, false);
  assert.equal(b.reset.hidden, false);
  assert.equal(other.reset.hidden, true);
  p._syncRecipeQty(a, null);
  assert.equal(b.value, "");
  assert.equal(b.reset.hidden, true);
}

// cleanProfile keeps {recipe} items (drops only empty simple items) and carries recipe_qty.
{
  const draft = {
    id: "p1", name: " Luca ", person: null, reminder: { enabled: false, minutes: 15, notify: null },
    week: { 0: [{ id: "m1", name: "Colazione", time: null, options: [[{ alts: [{ recipe: "r1" }, { food: "  ", qty: null, unit: "g", note: "" }] }]] }],
      1: [], 2: [], 3: [], 4: [], 5: [], 6: [] },
    exceptions: {}, choices: { defaults: {}, dates: {} }, rev: 3,
    recipe_qty: { r1: { a1: 80 } },
  };
  const c = plain(cleanProfile(draft));
  assert.deepStrictEqual(c.week[0][0].options, [[{ alts: [{ recipe: "r1" }] }]]);
  assert.deepStrictEqual(c.recipe_qty, { r1: { a1: 80 } });
  assert.deepStrictEqual(plain(cleanProfile({ ...draft, recipe_qty: undefined })).recipe_qty, {});
  assert.throws(() => cleanProfile({ ...draft, recipe_qty: { r1: { i1: -1 } } }), /negativa/);
}

// setRecipeQty: sets, clears (dropping emptied recipe maps), keeps negatives for the save check, never mutates.
{
  const m = plain(setRecipeQty({}, "r1", "i1", 40));
  assert.deepStrictEqual(m, { r1: { i1: 40 } });
  assert.deepStrictEqual(plain(setRecipeQty(m, "r1", "i2", 0)), { r1: { i1: 40, i2: 0 } });
  assert.deepStrictEqual(plain(setRecipeQty(m, "r1", "i1", null)), {});
  assert.deepStrictEqual(plain(setRecipeQty({ r1: { i1: 40 }, r2: { i3: 2 } }, "r2", "i3", null)), { r1: { i1: 40 } });
  assert.deepStrictEqual(plain(setRecipeQty({ r1: { i1: 40 } }, "r1", "i1", -5)), { r1: { i1: -5 } });
  const orig = { r1: { i1: 40 } };
  setRecipeQty(orig, "r1", "i1", 9);
  assert.equal(orig.r1.i1, 40);
}

// matchRecipes: folded substring match, prefix matches first, no match is empty.
{
  const recipes = { a: { id: "a", name: "Pancake" }, b: { id: "b", name: "Lasagne al pancake" }, c: { id: "c", name: "Minestra" } };
  assert.deepStrictEqual(plain(matchRecipes("pan", recipes)).map((r) => r.id), ["a", "b"]);
  assert.deepStrictEqual(plain(matchRecipes("lasagne", recipes)).map((r) => r.id), ["b"]);
  assert.deepStrictEqual(plain(matchRecipes("zz", recipes)), []);
}

// Read views: Oggi shows recipe name, grams, collapsible note; editor and alternatives never crash on {recipe} items.
{
  const recipeMeal = { id: "m1", name: "Colazione", time: "08:00", options: [[{ alts: [{ recipe: "r1" }, { food: "Latte", qty: 200, unit: "ml", note: "" }] }]] };
  const week = {}; for (let d = 0; d < 7; d++) week[d] = [recipeMeal];
  const profile = { id: "p1", name: "Luca", person: null, reminder: { enabled: false, minutes: 15, notify: null },
    week, exceptions: {}, choices: { defaults: {}, dates: {} }, rev: 1, recipe_qty: { r1: { a1: 40 } } };
  const panelEl = new SharedDietPanel();
  panelEl._recipes = RECIPES;
  panelEl._profiles = { p1: profile };
  panelEl._profileId = "p1";
  panelEl._draft = JSON.parse(JSON.stringify(profile));
  const today = new Date(); const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  panelEl._view = "today";
  const oggi = panelEl._body();
  assert.match(oggi, /<strong>Pancake<\/strong>/);
  assert.match(oggi, /Farina 40 g/);
  assert.match(oggi, /<details><summary>Preparazione<\/summary><p>Mescolare<\/p><\/details>/);
  assert.doesNotMatch(oggi, /undefined|NaN/);

  panelEl._showAlts = true;
  assert.match(panelEl._today(iso, "00:00", true), /class="alts"[\s\S]*Pancake/);

  panelEl._view = "week";
  panelEl._foldToggled.add(`w${panelEl._wday}:m1`); // unfold the meal editor
  const editor = panelEl._body();
  // Recipe row: name, per-person grams in the input (override 40, default 60), reset button, note, simple-food button.
  assert.match(editor, /<strong>Pancake<\/strong><span class="tag">Ricetta<\/span>/);
  assert.match(editor, /value="40" placeholder="60"/);
  assert.match(editor, /placeholder="1"\s+aria-label="Quantità di Uova"/);
  const resetButtons = editor.match(/<button data-act="rreset"[^>]*>/g) ?? [];
  assert.equal(resetButtons.length, 3); // one per ingredient; only the overridden one is visible
  assert.equal(resetButtons.filter((b) => !b.includes(" hidden")).length, 1);
  assert.match(editor, /Vale per tutti i pasti di Luca/);
  assert.match(editor, /Usa alimento semplice/);
  assert.doesNotMatch(editor, /undefined|NaN/);
  panelEl._foldToggled.clear();
  assert.match(panelEl._body(), /<p class="muted summary">Pancake \/ Latte<\/p>/);
  assert.match(panelEl._body(), new RegExp(`<section class="card" data-act="fold" data-key="w${panelEl._wday}:m1">`)); // tap anywhere opens

  panelEl._view = "choices";
  const choices = panelEl._body();
  assert.match(choices, /<option value="0" selected>Pancake<\/option>/);
  assert.match(choices, /<option value="1">Latte<\/option>/);
  assert.doesNotMatch(choices, /undefined|NaN/);
}

// Deleted recipe in a meal: "Ricetta mancante" with only the simple-food button; profile name is escaped in the note.
{
  const meal = { id: "m1", name: "Colazione", time: null, options: [[{ alts: [{ recipe: "gone" }] }]] };
  const week = {}; for (let d = 0; d < 7; d++) week[d] = [meal];
  const profile = { id: "p1", name: "<i>Luca</i>", person: null, reminder: { enabled: false, minutes: 15, notify: null },
    week, exceptions: {}, choices: { defaults: {}, dates: {} }, rev: 1, recipe_qty: {} };
  const p = new SharedDietPanel();
  p._recipes = {};
  p._profiles = { p1: profile };
  p._profileId = "p1";
  p._draft = JSON.parse(JSON.stringify(profile));
  p._view = "week";
  p._foldToggled.add(`w${p._wday}:m1`);
  const body = p._body();
  assert.match(body, /Ricetta mancante/);
  assert.match(body, /Usa alimento semplice/);
  assert.doesNotMatch(body, /Ripristina default|Vale per tutti|undefined|NaN/);
  p._foldToggled.clear();
  p._recipes = RECIPES;
  p._draft.recipe_qty = {};
  p._foldToggled.add(`w${p._wday}:m1`);
  p._draft.week[p._wday] = [{ ...meal, options: [[{ alts: [{ recipe: "r1" }] }]] }];
  assert.match(p._body(), /Vale per tutti i pasti di &lt;i&gt;Luca&lt;\/i&gt;/);
  assert.match(p._body(), /data-act="rreset"[^>]* hidden>/); // no override: the reset button is there but hidden
}

// Alternatives (mirror of model.py expand_item): chosen alt per ingredient, fallback to the first, grams per alt, choices for 2+ alts.
{
  const e = plain(expandItem({ recipe: "r2" }, {}, RECIPES));
  assert.equal(fmtItem(e), "Cappuccino: Latte 100 ml, Caffè");
  assert.deepStrictEqual(e.choices, [{ ingredient_id: "i4", alts: [
    { id: "a4", food: "Latte", qty: 100, unit: "ml" }, { id: "a5", food: "Soia", qty: 120, unit: "ml" }], chosen: "a4" }]);
}
{
  const e = plain(expandItem({ recipe: "r2" }, {}, RECIPES, { i4: "a5" }));
  assert.equal(fmtItem(e), "Cappuccino: Soia 120 ml, Caffè");
  assert.equal(e.choices[0].chosen, "a5");
  assert.equal(fmtItem(expandItem({ recipe: "r2" }, {}, RECIPES, { i4: "nope" })), "Cappuccino: Latte 100 ml, Caffè");
}
{
  // Overrides are keyed by alt id and apply to the chosen alt only; choices carry each alt's own grams.
  const p = { recipe_qty: { r2: { a5: 90 } } };
  const e = plain(expandItem({ recipe: "r2" }, p, RECIPES, { i4: "a5" }));
  assert.equal(fmtItem(e), "Cappuccino: Soia 90 ml, Caffè");
  assert.deepStrictEqual(e.choices[0].alts.map((a) => a.qty), [100, 90]);
  assert.equal(expandItem({ recipe: "r2" }, p, RECIPES, { i4: "a4" }).ingredients[0].qty, 100);
}
{
  // resolveMeal hands each recipe its own choice map; another recipe's choices are ignored.
  const meal = { id: "m2", name: "Caffè", time: null, options: [[{ alts: [{ recipe: "r2" }] }]] };
  const pick = (choice) => fmtItem(plain(resolveMeal(meal, choice, {}, RECIPES)).items[0]);
  assert.equal(pick({ option: 0, lines: {}, recipes: { r2: { i4: "a5" } } }), "Cappuccino: Soia 120 ml, Caffè");
  assert.equal(pick({ option: 0, lines: {}, recipes: { r1: { i4: "a5" } } }), "Cappuccino: Latte 100 ml, Caffè");
  assert.equal(pick({ option: 0, lines: {} }), "Cappuccino: Latte 100 ml, Caffè");
}
{
  // cleanRecipe: drops alts with no food, ingredients left without alts; keeps ids.
  const cleaned = plain(cleanRecipe({ id: "r1", name: "Caffè", note: "", rev: 2, ingredients: [
    { id: "i1", alts: [
      { id: "a1", food: " Latte ", qty: 100, unit: " ml " },
      { id: "a2", food: "  ", qty: null, unit: "ml" },
      { id: "a3", food: "Soia", qty: null, unit: "" },
    ] },
    { id: "i2", alts: [{ id: "a4", food: " ", qty: 1, unit: "pz" }] },
    { id: "i3", alts: [{ id: "a5", food: "Zucchero", qty: null, unit: "g" }] },
  ] }));
  assert.deepStrictEqual(cleaned.ingredients, [
    { id: "i1", alts: [{ id: "a1", food: "Latte", qty: 100, unit: "ml" }, { id: "a3", food: "Soia", qty: null, unit: "" }] },
    { id: "i3", alts: [{ id: "a5", food: "Zucchero", qty: null, unit: "g" }] },
  ]);
}
{
  // Ricette tab: "+ Aggiungi ricetta" on top, every recipe a folded card with an editable name and its foods; ▸ opens it.
  const q = new SharedDietPanel();
  q._profiles = {};
  q._recipes = RECIPES;
  q._view = "recipes";
  let html0 = q._body();
  const n = Object.keys(RECIPES).length;
  assert.ok(html0.indexOf('data-act="rcreate"') < html0.indexOf('class="card"'));
  assert.equal(html0.match(/aria-label="Espandi ricetta"/g).length, n);
  assert.equal(html0.match(/<section class="card" data-act="fold" data-key="r:/g).length, n); // tap anywhere opens
  assert.equal(html0.match(/data-ch="rfield" data-f="name"/g).length, n);
  assert.match(html0, /<p class="muted summary">Latte \/ Soia · Caffè<\/p>/);
  assert.doesNotMatch(html0, /data-ch="ring"/);
  // Tap on the folded card opens it; a tap on its name field does not.
  q._render = () => {};
  const card = { dataset: { act: "fold", key: "r:r2" } };
  const FIELDS = "input, select, textarea, label";
  q._onClick({ target: { closest: (sel) => (sel === FIELDS ? {} : card) } });
  assert.ok(!q._foldToggled.has("r:r2"));
  q._onClick({ target: { closest: (sel) => (sel === FIELDS ? null : card) } });
  assert.ok(q._foldToggled.has("r:r2"));
  html0 = q._body();
  assert.equal(html0.match(/aria-label="Espandi ricetta"/g).length, n - 1);
  assert.match(html0, /aria-label="Comprimi ricetta"/);
  // Two recipes edited at once, one of them folded: a draft each; one page-level Salva saves both.
  assert.match(html0, /<div class="savebar"><h2>Ricette<\/h2>\s*<button class="primary" id="rsave" data-act="rsave" hidden>/);
  q.shadowRoot = { getElementById: () => null, querySelector: () => null };
  q._onChange({ target: { value: "Frittelle", type: "text", dataset: { ch: "rfield", f: "name", rid: "r1" } } });
  q._onChange({ target: { value: "Orzo", type: "text", dataset: { ch: "ring", rid: "r2", f: "food", i: "1", a: "0" } } });
  assert.deepStrictEqual(plain(Object.keys(q._rDrafts)), ["r1", "r2"]);
  assert.equal(RECIPES.r1.name, "Pancake");
  html0 = q._body();
  assert.match(html0, /id="rsave" data-act="rsave">Salva/);
  assert.match(html0, /value="Frittelle"/);
  assert.match(html0, /value="Orzo"/);
  q.dispatchEvent = () => {};
  const saved = [];
  q._hass = { callWS: async (m) => { saved.push(m.recipe); return { recipe: { ...m.recipe, rev: m.recipe.rev + 1 } }; } };
  await q._saveRecipes();
  assert.deepStrictEqual(saved.map((r) => r.name), ["Frittelle", "Cappuccino"]);
  assert.equal(saved[1].ingredients[1].alts[0].food, "Orzo");
  assert.deepStrictEqual(plain(q._rDrafts), {});
  assert.equal(q._recipes.r1.name, "Frittelle"); // shown before the push
  q._recipes = RECIPES;
  // Create: first free "Nuova ricetta" name, opened with its name focused.
  q._recipes = { ...RECIPES, x: { id: "x", name: "nuova  RICETTA", note: "", ingredients: [], rev: 1 } };
  q.dispatchEvent = () => {};
  let sent;
  q._hass = { callWS: async (m) => { sent = m; return { recipe: { id: "n", name: m.name, note: "", ingredients: [], rev: 1 } }; } };
  await q._createRecipe();
  assert.equal(sent.name, "Nuova ricetta 2");
  assert.equal(q._recipes.n.name, "Nuova ricetta 2");
  assert.ok(q._foldToggled.has("r:n"));
  assert.equal(q._focus, '[data-ch="rfield"][data-f="name"][data-rid="n"]');
  assert.match(q._body(), /value="Nuova ricetta 2" data-ch="rfield"/); // shown before the push arrives
}
{
  // Ricette tab: each ingredient lists its alternatives with "oppure" between them; "+ OPPURE" adds an alt and focuses it; × removes one.
  const p = new SharedDietPanel();
  p._render = () => {};
  p._profiles = {};
  p._recipes = RECIPES;
  p._foldToggled.add("r:r2");
  p._view = "recipes";
  const html = p._body();
  assert.equal(html.match(/class="food"[^>]*data-i="\d" data-a="\d"/g).length, 3); // one food field per alternative
  assert.equal(html.match(/data-act="raddalt"/g).length, 2);
  assert.equal(html.match(/data-act="rdelalt"/g).length, 2); // × only where there is more than one alternative
  assert.equal(html.match(/<div class="or">oppure<\/div>/g).length, 1);
  assert.doesNotMatch(html, /undefined|NaN/);

  p.shadowRoot = { getElementById: () => null, querySelector: () => null, addEventListener() {} };
  p._onClick({ target: { closest: () => ({ dataset: { act: "raddalt", rid: "r2", i: "1" } }) } });
  const added = p._rDrafts.r2.ingredients[1].alts; // the first edit makes the draft
  assert.equal(added.length, 2);
  assert.equal(added[1].food, "");
  assert.equal(typeof added[1].id, "string");
  assert.notEqual(added[1].id, added[0].id);
  assert.equal(p._focus, '[data-ch="ring"][data-rid="r2"][data-f="food"][data-i="1"][data-a="1"]');
  assert.equal(p._recipeDirty(), true);

  p._onChange({ target: { value: "Zucchero", type: "text", dataset: { ch: "ring", rid: "r2", f: "food", i: "1", a: "1" } } });
  assert.equal(p._rDrafts.r2.ingredients[1].alts[1].food, "Zucchero");
  assert.equal(p._rDrafts.r2.ingredients[1].alts[0].food, "Caffè");

  p._onClick({ target: { closest: () => ({ dataset: { act: "rdelalt", rid: "r2", i: "0", a: "1" } }) } });
  assert.deepStrictEqual(plain(p._rDrafts.r2.ingredients[0].alts.map((a) => a.food)), ["Latte"]);

  p._onClick({ target: { closest: () => ({ dataset: { act: "raddingr", rid: "r2" } }) } });
  assert.equal(p._rDrafts.r2.ingredients.at(-1).alts.length, 1);
  assert.equal(p._focus, '[data-ch="ring"][data-rid="r2"][data-f="food"][data-i="2"][data-a="0"]');
}
{
  // Recipe row in a meal: every alternative of an ingredient has its own grams field (data-iid = alt id) and reset button.
  const meal = { id: "m2", name: "Caffè", time: "08:00", options: [[{ alts: [{ recipe: "r2" }] }]] };
  const week = {}; for (let d = 0; d < 7; d++) week[d] = [meal];
  const profile = { id: "p1", name: "Luca", person: null, reminder: { enabled: false, minutes: 15, notify: null },
    week, exceptions: {}, choices: { defaults: {}, dates: {} }, rev: 1, recipe_qty: { r2: { a5: 90 } } };
  const p = new SharedDietPanel();
  p._recipes = RECIPES;
  p._profiles = { p1: profile };
  p._profileId = "p1";
  p._draft = plain(profile);
  p._view = "week";
  p._foldToggled.add(`w${p._wday}:m2`);
  const body = p._body();
  assert.match(body, /Latte · ml/);
  assert.match(body, /Soia · ml/);
  assert.match(body, /data-rid="r2" data-iid="a4"/);
  assert.match(body, /value="90"[^>]*data-iid="a5"/);
  assert.match(body, /<div class="or">oppure<\/div>/);
  assert.doesNotMatch(body, /undefined|NaN/);
}
{
  // Oggi: the chosen alternative is shown; "Vedi alternative" adds the other alternatives in grey.
  const meal = { id: "m2", name: "Caffè", time: "08:00", options: [[{ alts: [{ recipe: "r2" }] }]] };
  const week = {}; for (let d = 0; d < 7; d++) week[d] = [meal];
  const profile = { id: "p1", name: "Luca", person: null, reminder: { enabled: false, minutes: 15, notify: null },
    week, exceptions: {}, choices: { defaults: {}, dates: {} }, rev: 1, recipe_qty: { r2: { a5: 90 } } };
  const p = new SharedDietPanel();
  p._recipes = RECIPES;
  const today = new Date(); const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  p._profiles = { p1: profile };
  assert.match(p._today(iso, "00:00"), /Latte 100 ml/);
  assert.doesNotMatch(p._today(iso, "00:00"), /Alternativa a/);
  const withChoice = { ...profile, choices: { defaults: { m2: { option: 0, lines: {}, recipes: { r2: { i4: "a5" } } } }, dates: {} } };
  p._profiles = { p1: withChoice };
  assert.match(p._today(iso, "00:00"), /Soia 90 ml/);
  assert.match(p._today(iso, "00:00", true), /<li class="muted">Alternativa a Soia: Latte 100 ml<\/li>/);
}
{
  // Same recipe on two lines of the chosen path: one select per ingredient, not one per line.
  const R = { ...RECIPES, r3: { id: "r3", name: "Caffè freddo", note: "", rev: 1, ingredients: [
    { id: "i8", alts: [{ id: "a8", food: "Zucchero", qty: 10, unit: "g" }, { id: "a9", food: "Miele", qty: 8, unit: "g" }] },
  ] } };
  const meal = { id: "m4", name: "Pausa", time: null, options: [[{ alts: [{ recipe: "r3" }] }, { alts: [{ recipe: "r3" }] }]] };
  const p = new SharedDietPanel();
  p._render = () => {};
  p._recipes = R;
  p._draft = plain({ id: "p1", name: "Luca", person: null, reminder: { enabled: false, minutes: 15, notify: null },
    week: {}, exceptions: {}, choices: { defaults: {}, dates: {} }, rev: 1, recipe_qty: {} });
  const html = p._choiceEditor("", meal, { option: 0, lines: {} });
  assert.equal((html.match(/data-rid="r3" data-iid="i8"/g) ?? []).length, 1);
  assert.equal((html.match(/data-ch="cing"/g) ?? []).length, 1);
}

{
  // Food suggestions include the alternatives of recipe ingredients.
  const p = new SharedDietPanel();
  p._recipes = RECIPES;
  assert.ok(p._foodNames().has("latte") && p._foodNames().has("soia"));
}

{
  // Scelte: a recipe on the chosen path gets one select per ingredient with 2+ alternatives; other recipes get none.
  const R = { ...RECIPES, r3: { id: "r3", name: "Caffè freddo", note: "", rev: 1, ingredients: [
    { id: "i7", alts: [{ id: "a7", food: "Ghiaccio", qty: 5, unit: "pz" }] },
    { id: "i8", alts: [{ id: "a8", food: "Zucchero", qty: 10, unit: "g" }, { id: "a9", food: "Miele", qty: 8, unit: "g" }] },
  ] } };
  const meal = { id: "m3", name: "Colazione", time: null, options: [[{ alts: [{ recipe: "r2" }, { recipe: "r3" }] }]] };
  const profile = { id: "p1", name: "Luca", person: null, reminder: { enabled: false, minutes: 15, notify: null },
    week: {}, exceptions: {}, choices: { defaults: {}, dates: {} }, rev: 1, recipe_qty: { r2: { a5: 90 } } };
  const p = new SharedDietPanel();
  p._render = () => {};
  p._recipes = R;
  p._draft = plain(profile);

  const r2Path = p._choiceEditor("", meal, { option: 0, lines: {} });
  assert.match(r2Path, /data-ch="cing" data-date="" data-mid="m3" data-rid="r2" data-iid="i4"/);
  assert.match(r2Path, /Cappuccino · Ingrediente 1/);
  assert.match(r2Path, /<option value="a4" selected>Latte 100 ml<\/option><option value="a5">Soia 90 ml<\/option>/); // grams of this person
  assert.doesNotMatch(r2Path, /data-rid="r3"/);
  assert.doesNotMatch(r2Path, /undefined|NaN/);

  const r3Path = p._choiceEditor("", meal, { option: 0, lines: { 0: 1 } });
  assert.match(r3Path, /data-rid="r3" data-iid="i8"/);
  assert.match(r3Path, /Caffè freddo · Ingrediente 2/);
  assert.match(r3Path, /<option value="a8" selected>Zucchero 10 g<\/option><option value="a9">Miele 8 g<\/option>/);
  assert.doesNotMatch(r3Path, /data-rid="r2"/);

  // cing writes choices.defaults[mid].recipes[rid][iid]; a per-date override writes into choices.dates[date][mid].
  p._onChange({ target: { value: "a9", type: "select-one", dataset: { ch: "cing", date: "", mid: "m3", rid: "r3", iid: "i8" } } });
  assert.equal(p._draft.choices.defaults.m3.recipes.r3.i8, "a9");
  p._draft.choices.dates["2026-11-10"] = { m3: { option: 0, lines: {} } };
  p._onChange({ target: { value: "a5", type: "select-one", dataset: { ch: "cing", date: "2026-11-10", mid: "m3", rid: "r2", iid: "i4" } } });
  assert.equal(p._draft.choices.dates["2026-11-10"].m3.recipes.r2.i4, "a5");
  assert.equal(p._draft.choices.defaults.m3.recipes.r2, undefined);
  const override = p._choiceEditor("2026-11-10", meal, p._draft.choices.dates["2026-11-10"].m3);
  assert.match(override, /data-date="2026-11-10" data-mid="m3" data-rid="r2" data-iid="i4"/);
  assert.match(override, /<option value="a5" selected>Soia 90 ml<\/option>/);

  // Changing a line alternative re-renders, so the recipe selects follow the chosen path.
  let renders = 0;
  p._render = () => { renders += 1; };
  p._onChange({ target: { value: "1", type: "select-one", dataset: { ch: "cline", date: "", mid: "m3", l: "0" } } });
  assert.equal(renders, 1);
  assert.equal(p._draft.choices.defaults.m3.lines["0"], 1);

  // A meal whose only choice is inside a recipe still gets a card in Scelte.
  p._render = () => {};
  const solo = { ...meal, options: [[{ alts: [{ recipe: "r3" }] }]] };
  const all = {}; for (let d = 0; d < 7; d++) all[d] = [solo];
  p._draft = plain({ ...profile, week: all, choices: { defaults: {}, dates: {} } });
  p._profiles = { p1: p._draft };
  p._profileId = "p1";
  p._view = "choices";
  assert.match(p._body(), /Caffè freddo · Ingrediente 2/);
}

{
  // Settimana: meals sorted by time (no time last); a food line moves up/down within its meal, its chosen alternative with it.
  const p = new SharedDietPanel();
  p._render = () => {};
  p._profiles = {};
  p._recipes = {};
  const f = (food) => ({ food, qty: null, unit: "", note: "" });
  const day = [
    { id: "a", name: "Cena", time: "20:00", options: [[{ alts: [f("Pasta")] }]] },
    { id: "b", name: "Spuntino", time: null, options: [[{ alts: [f("Mela")] }]] },
    { id: "c", name: "Colazione", time: "07:30", options: [[{ alts: [f("Latte"), f("Tè")] }, { alts: [f("Pane")] }]] },
  ];
  const week = {}; for (let d = 0; d < 7; d++) week[d] = d === 0 ? day : [];
  p._draft = { name: "P", week, exceptions: {}, choices: { defaults: { c: { option: 0, lines: { 0: 1 } } }, dates: {} }, recipe_qty: {} };
  p._mealEditor("w0", week[0]);
  assert.deepEqual(week[0].map((m) => m.id), ["c", "a", "b"]);
  p._onClick({ target: { closest: () => ({ dataset: { act: "ldown", ctx: "w0", i: "0", o: "0", l: "0" } }) } });
  assert.deepEqual(week[0][0].options[0].map((l) => l.alts[0].food), ["Pane", "Latte"]);
  assert.deepEqual({ ...p._draft.choices.defaults.c.lines }, { 1: 1 });
  p._onClick({ target: { closest: () => ({ dataset: { act: "lup", ctx: "w0", i: "0", o: "0", l: "0" } }) } }); // already first
  assert.deepEqual(week[0][0].options[0].map((l) => l.alts[0].food), ["Pane", "Latte"]);
}


// A meal id that names an Object.prototype member (stored by another user via raw WS) must resolve like any other id:
// no inherited choice, no crash of the read views, and choice edits land on an own property.
{
  const today = new Date(); const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const week = {};
  for (let d = 0; d < 7; d++) week[d] = ["constructor", "toString", "valueOf"].map((id) => ({ id, name: id, time: "12:00",
    options: [[{ alts: [{ food: "Pasta", qty: 80, unit: "g", note: "" }, { food: "Riso", qty: 70, unit: "g", note: "" }] }]] }));
  const profile = { id: "p1", name: "Luca", person: null, reminder: { enabled: false, minutes: 15, notify: null },
    week, exceptions: {}, choices: { defaults: {}, dates: {} }, rev: 1, recipe_qty: {} };
  const p = new SharedDietPanel();
  p._recipes = {};
  p._profiles = { p1: profile };
  p._profileId = "p1";
  p._draft = plain(profile);
  for (const view of ["today", "choices"]) {
    p._view = view;
    assert.match(p._body(), /Pasta/, view);
  }
  p._choiceSlot("", "constructor", true).option = 0;
  assert.ok(Object.hasOwn(p._draft.choices.defaults, "constructor"));
  assert.equal(typeof ({}).constructor, "function");
}
{
  // Spesa: cadence sets the range from today; Scelte has weekday chips and no per-date override.
  assert.deepEqual(plain(cadenceRange("1w", "2026-11-12")), { from: "2026-11-12", to: "2026-11-18" });
  assert.deepEqual(plain(cadenceRange("2w", "2026-11-12")), { from: "2026-11-12", to: "2026-11-25" });
  assert.deepEqual(plain(cadenceRange("1m", "2026-11-12")), { from: "2026-11-12", to: "2026-12-11" });
  assert.deepEqual(plain(cadenceRange("1m", "2026-12-31")), { from: "2026-12-31", to: "2027-01-30" });
  const meal = { id: "m1", name: "Pranzo", time: "13:00", options: [[{ alts: [{ food: "Pasta", qty: 80, unit: "g", note: "" }, { food: "Riso", qty: 70, unit: "g", note: "" }] }]] };
  const week = {}; for (let d = 0; d < 7; d++) week[d] = d === 2 ? [meal] : [];
  const profile = { id: "p1", name: "Luca", person: null, reminder: { enabled: false, minutes: 15, notify: null },
    week, exceptions: {}, choices: { defaults: {}, dates: {} }, rev: 1, recipe_qty: {} };
  const p = new SharedDietPanel();
  p._recipes = {};
  p._profiles = { p1: profile };
  p._profileId = "p1";
  p._draft = plain(profile);
  p._view = "choices";
  p._wday = 2;
  const html = p._body();
  assert.match(html, /data-act="wday" data-d="6"/);
  assert.match(html, /<h2>Mercoledì<\/h2>/);
  assert.match(html, /data-ch="cline" data-date="" data-mid="m1"/);
  assert.doesNotMatch(html, /Ritocca|type="date"/);
  p._wday = 3;
  assert.match(p._body(), /Nessun pasto con alternative/);
  p._view = "shop";
  p._hass = { states: { "todo.spesa": { attributes: {} } } };
  assert.match(p._body(), /data-ch="cadence"/);
  // Spesa: profile switches, no date range label, preview rows with per-row switches and a 3-state master switch.
  assert.match(p._body(), /role="switch" class="switch" data-ch="sprof"/);
  assert.doesNotMatch(p._body(), /Dal .* al /);
  assert.match(p._body(), /Caricamento/);
  p._categories = [{ id: "pasta_cereali", name: "Pasta e riso" }, { id: "condimenti", name: "Condimenti" }, { id: "altro", name: "Altro" }];
  p._shop.preview = [{ text: "Olio - 10 ml", food: "Olio", category: "condimenti" }, { text: "Pasta - 80 g", food: "Pasta", unit: "g", category: "pasta_cereali" }];
  let html2 = p._body();
  assert.match(html2, /class="page-head"><h2>Lista della spesa<\/h2>\s*<button class="primary" data-act="shop">/);
  assert.match(html2, /aria-checked="true" data-act="shopall"/);
  assert.match(html2, /data-ch="sitem" data-i="1" checked/);
  p._shop.skip.add("pasta|g"); // rowKey: food and unit
  html2 = p._body();
  assert.match(html2, /aria-checked="mixed" data-act="shopall"/);
  assert.match(html2, /data-ch="sitem" data-i="1" aria-label="Pasta">/);
  // Each food is a card: a tap on it ticks its checkbox; name first, then quantity and category; "off" when unticked.
  assert.match(html2, /<div class="scard off" data-act="scard"><input type="checkbox" class="spick" data-ch="sitem" data-i="1"[^>]*><span class="sname">Pasta<\/span>[^]*?data-ch="sqty"[^]*?data-ch="scat"[^]*?<\/div>/);
  {
    let clicked = 0;
    const card = { dataset: { act: "scard" }, querySelector: () => ({ click: () => clicked++ }) };
    p._onClick({ target: { closest: (s) => (s === "input, select" ? null : card) } }); // on the card: ticks
    p._onClick({ target: { closest: (s) => (s === "input, select" ? {} : card) } }); // on its fields: no
    assert.equal(clicked, 1);
  }
  p._onClick({ target: { closest: () => ({ dataset: { act: "shopall" } }) } }); // mixed -> all on
  assert.equal(p._shopAll(), "true");
  p._onClick({ target: { closest: () => ({ dataset: { act: "shopall" } }) } }); // on -> all off
  assert.equal(p._shopAll(), "false");
  assert.match(p._body(), /data-act="shop" disabled/);
  // The add call excludes skipped rows, then the Lista tab shows the family list; without `add` it is a preview.
  assert.doesNotMatch(p._body(), /data-ch="stodo"/); // no todo entity to pick
  const sent = [];
  const OLIO = { text: "Olio - 10 ml", food: "Olio", category: "condimenti" };
  p._hass.callWS = async (m) => { sent.push(m); return { items: [OLIO] }; };
  p._hass.connection = { subscribeMessage: async () => () => {} };
  p._shop.skip = new Set(["pasta|g"]);
  p.dispatchEvent = () => {};
  p._flash = (m) => { throw new Error(m); };
  // Previewed yesterday (panel left open): the add is blocked by the reload dialog, nothing sent.
  {
    const show = p._showReload;
    let shown = 0;
    p._showReload = () => shown++;
    p._shop.range = cadenceRange("1w", "2000-01-01");
    await p._runShop();
    assert.equal(sent.length, 0);
    assert.equal(shown, 1);
    assert.match(p._shop.pending, /cambiato il giorno/);
    p._shop.pending = false;
    p._showReload = show;
  }
  // The add sends the preview's period, not one recomputed at the click.
  p._shop.range = cadenceRange(p._shop.cadence);
  await p._runShop();
  assert.deepEqual(plain(sent[0]).exclude, [{ food: "Pasta", unit: "g" }]); // by food and unit, not text
  assert.equal(sent[0].add, true);
  assert.deepEqual([sent[0].start, sent[0].end], [p._shop.range.from, p._shop.range.to]);
  assert.equal(p._view, "list");
  assert.equal(p._todoList.watch.entity, "todo.lista_della_spesa"); // the integration's own list
  p._view = "shop";
  p._listWatch();
  sent.length = 0;
  await p._loadShop();
  assert.equal("add" in sent[0], false);
  assert.deepEqual(plain(p._shop.preview), [OLIO]);
  assert.equal(sent[1].type, "shared_diet/get_category_order"); // loaded with every preview

  // A push while the preview is on screen: recomputed in the background, never redrawn. Same rows: nothing happens.
  // Changed rows: a dialog asks for the reload and "Aggiungi alla lista" sends nothing until then.
  let dialogs = 0;
  p._showReload = () => dialogs++;
  sent.length = 0;
  await p._checkShop();
  assert.equal(p._shop.pending, false);
  assert.equal(dialogs, 0);
  // An add asked while the check runs waits for it: then it is blocked, not sent with the old rows.
  let answer;
  sent.length = 0;
  p._hass.callWS = (m) => { sent.push(m); return new Promise((r) => { answer = r; }); };
  p._checkShop();
  const adding = p._runShop();
  answer({ items: [{ ...OLIO, text: "Olio - 20 ml" }] });
  await adding;
  assert.equal(sent.length, 1); // the check only
  assert.match(p._shop.pending, /qualcuno ha modificato la sua dieta/);
  assert.equal(dialogs, 2); // shown by the check, again by the blocked add
  assert.equal(p._shop.check, null);
  p._onClick({ target: { closest: () => ({ dataset: { act: "shopreload" } }) } }); // "Ricarica ora"
  assert.equal(p._shop.pending, false);
  // A failed check says so (not that a diet changed).
  p._hass.callWS = async () => { throw new Error("x"); };
  await p._checkShop();
  assert.match(p._shop.pending, /Impossibile verificare/);
  // Another period: the user's edits start over.
  p._shop.qty.set("olio|ml", "5");
  p._shop.skip.add("olio|ml");
  p._hass.callWS = async () => ({ items: [], order: [] });
  p._onChange({ target: { dataset: { ch: "cadence" }, value: "2w" } });
  assert.equal(p._shop.qty.size + p._shop.skip.size, 0);
}
{
  // Spesa grouped by category in the user's order (saved order first, unknown ids dropped, the rest in list order);
  // empty categories hidden; each row has a category select; "altro" cannot be deleted.
  const p = new SharedDietPanel();
  p._render = () => {};
  p._view = "shop";
  p._profiles = {};
  p._hass = { states: {} };
  p._categories = [{ id: "frutta", name: "Frutta" }, { id: "carne", name: "Carne" }, { id: "nuova", name: "Nuova" }, { id: "altro", name: "Altro" }];
  p._shop.order = ["carne", "gone", "frutta", "carne"];
  assert.deepEqual(plain(p._catOrder()), ["carne", "frutta", "nuova", "altro"]);
  p._shop.preview = [
    { text: "Mele - 2 pz", food: "Mele", category: "frutta" },
    { text: "Pollo - 300 g", food: "Pollo", category: "carne" },
    { text: "Zzz", food: "Zzz", category: "altro" },
    { text: "Orata", food: "Orata", category: "deleted" }, // stale preview: shown under Altro
  ];
  const html = p._body();
  const heads = [...html.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1]);
  assert.deepEqual(heads, ["Carne", "Frutta", "Altro"]);
  assert.match(html, /data-ch="sitem" data-i="2"[^]*data-ch="sitem" data-i="3"/); // Orata after Zzz, in Altro
  assert.match(html, /data-ch="scat" data-i="1" aria-label="Categoria di Pollo"><option value="">Automatica<\/option><option value="carne">/);
  p._shop.preview[1].manual = true; // hand-picked: selected by name
  assert.match(p._body(), /aria-label="Categoria di Pollo"><option value="">Automatica<\/option><option value="carne" selected>/);
  // Categorie tab: one row per category in the user's order (grip, name, delete); "altro" keeps an empty delete cell.
  assert.doesNotMatch(html, /data-ch="catname"/); // not in Spesa any more
  const cats = p._vCats();
  assert.deepEqual([...cats.matchAll(/class="catrow" data-cid="([^"]+)"/g)].map((m) => m[1]), ["carne", "frutta", "nuova", "altro"]);
  assert.match(cats, /data-act="catdel" data-cid="nuova"/);
  assert.doesNotMatch(cats, /data-act="catdel" data-cid="altro"/);
  assert.match(cats, /aria-label="Nome categoria">\s*<span><\/span>\s*<\/div>/); // altro: same columns as the others
  assert.match(cats, /class="icon grip" data-cid="carne"/);
  const sent = [];
  p._hass.callWS = async (m) => { sent.push(plain(m)); return m.type === "shared_diet/set_category_order" ? { order: m.order } : {}; };
  const toasts = [];
  p.dispatchEvent = (e) => toasts.push(e.detail.message);
  p._flash = (m) => { throw new Error(m); };
  // Arrow keys on a focused grip move its row (keyboard alternative to dragging); focus stays on the grip.
  let prevented = false;
  p._gripKey({ key: "ArrowUp", target: { closest: () => ({ dataset: { cid: "altro" } }) }, preventDefault: () => { prevented = true; } });
  await new Promise((r) => setTimeout(r));
  assert.equal(prevented, true);
  assert.deepEqual(sent.at(-1), { type: "shared_diet/set_category_order", order: ["carne", "frutta", "altro", "nuova"] });
  assert.deepEqual(plain(p._catOrder()), ["carne", "frutta", "altro", "nuova"]);
  assert.equal(p._focus, '.grip[data-cid="altro"]');
  p._focus = null;
  // A move the server refuses goes back to the saved order.
  const okCall = p._hass.callWS;
  let flashed = "";
  p._flash = (m) => { flashed = m; };
  p._hass.callWS = async () => { throw { message: "Categoria sconosciuta" }; };
  await p._moveCategory("nuova", -1);
  assert.deepEqual(plain(p._catOrder()), ["carne", "frutta", "altro", "nuova"]);
  assert.equal(flashed, "Categoria sconosciuta");
  // A refused new category keeps its typed name; a created one clears it.
  p.shadowRoot.getElementById = (id) => (id === "newcat" ? { value: " carne " } : null);
  await p._addCategory();
  assert.match(p._vCats(), /id="newcat" maxlength="40" placeholder="Nuova categoria" value="carne"/);
  p._hass.callWS = okCall;
  await p._addCategory();
  assert.match(p._vCats(), /placeholder="Nuova categoria" value=""/);
  p.shadowRoot.getElementById = () => null;
  p._flash = (m) => { throw new Error(m); };
  const setAt = sent.length;
  await p._setFoodCategory(0, "altro"); // the food name, not the row text
  assert.deepEqual(sent[setAt], { type: "shared_diet/set_food_category", food: "Mele", category_id: "altro" });
  assert.equal(sent.at(-1).type, "shared_diet/get_category_order"); // own change: the preview reloads, no dialog
  await new Promise((r) => setTimeout(r));
  const before = sent.length;
  await p._setFoodCategory(0, ""); // already automatic: nothing sent
  await p._renameCategory("carne", { value: "  Carne " });
  assert.equal(sent.length, before);
  // A push while typing in a category field does not re-render (it would wipe the text); the next action catches up.
  let renders = 0;
  const realRender = p._render;
  p._render = () => { renders++; };
  p._view = "cats";
  p.shadowRoot.activeElement = { matches: (sel) => sel.includes("#newcat") };
  p._onData({}, {}, p._categories);
  assert.equal(renders, 0);
  assert.equal(p._shop.stale, true);
  p.shadowRoot.activeElement = null;
  await p._run(async () => {});
  assert.equal(p._shop.stale, false);
  assert.ok(renders > 0);
  p._render = realRender;
  p._view = "shop";
  p._shop.preview = [{ text: "Mele - 2 pz", food: "Mele", category: "frutta" }, { text: "Pollo - 300 g", food: "Pollo", category: "carne", manual: true }];
  const backAt = sent.length;
  await p._setFoodCategory(1, ""); // back to automatic
  assert.deepEqual(sent[backAt], { type: "shared_diet/set_food_category", food: "Pollo", category_id: null });
  await p._renameCategory("carne", { value: " Macelleria " });
  assert.deepEqual(sent.at(-1), { type: "shared_diet/rename_category", category_id: "carne", name: "Macelleria" });
  // Toasts carry text only: no toast for a category change, the fixed text for a rename (not the reply object).
  assert.deepEqual(toasts.filter((t) => typeof t !== "string"), []);
  assert.equal(toasts.at(-1), "Categoria rinominata");
}
{
  // Oggi: all profiles, grouped by meal name (case/spaces ignored); totals summed per food+unit and per recipe ingredient;
  // each person's portion under the totals; the next meal from "now" is highlighted.
  const R = { r1: { id: "r1", name: "Pancake", note: "Mescolare", rev: 1, ingredients: [{ id: "i1", alts: [{ id: "a1", food: "Farina", qty: 60, unit: "g" }] }] } };
  const f = (food, qty, unit = "g") => ({ food, qty, unit, note: "" });
  const mk = (id, name, meals) => { const week = {}; for (let d = 0; d < 7; d++) week[d] = meals;
    return { id, name, person: null, reminder: { enabled: false, minutes: 15, notify: null }, week, exceptions: {},
      choices: { defaults: {}, dates: {} }, rev: 1, recipe_qty: {} }; };
  const a = mk("p1", "Anna", [
    { id: "a1", name: "Colazione", time: "07:30", options: [[{ alts: [f("Latte", 100, "ml")] }, { alts: [{ recipe: "r1" }] }]] },
    { id: "a2", name: "Pranzo", time: "13:00", options: [[{ alts: [f("Pasta", 80)] }, { alts: [f("Sale", null)] }]] },
  ]);
  const b = mk("p2", "Bruno", [
    { id: "b1", name: "colazione ", time: "08:00", options: [[{ alts: [f("latte", 150, "ml")] }, { alts: [{ recipe: "r1" }] }]] },
    { id: "b2", name: "Pranzo", time: "12:30", options: [[{ alts: [f("Pasta", 100)] }, { alts: [f("Sale", null)] }]] },
  ]);
  b.recipe_qty = { r1: { a1: 40 } };
  const p = new SharedDietPanel();
  p._recipes = R;
  p._profiles = { p1: a, p2: b };
  const html = p._today("2026-11-12", "10:30"); // Colazione 07:30 is 3h ago, Pranzo 12:30 2h ahead
  const cards = html.split('<section class="card').slice(1);
  assert.equal(cards.length, 2);
  assert.match(cards[0], /Colazione[\s\S]*07:30[\s\S]*Totale[\s\S]*Latte 250 ml[\s\S]*Pancake[\s\S]*Farina 100 g[\s\S]*Anna[\s\S]*Latte 100 ml[\s\S]*Bruno[\s\S]*latte 150 ml/);
  assert.equal((cards[0].match(/Preparazione/g) ?? []).length, 1); // in the totals only
  assert.match(cards[1], /^ next"[\s\S]*Prossimo[\s\S]*12:30[\s\S]*Pasta 180 g/);
  assert.equal((cards[1].match(/<li>Sale<\/li>/g) ?? []).length, 3); // totals once + each person
  assert.match(p._today("2026-11-12", "21:00"), /class="card next"[\s\S]*Pranzo/); // 8h30 ago vs tomorrow 07:30 in 10h30
  assert.doesNotMatch(p._today("2026-11-12", "22:00"), /Prossimo/); // tie 9h30: tomorrow's breakfast wins
  assert.doesNotMatch(html, /undefined|NaN/);
  assert.deepEqual(plain(sumItems([f("Olio", 0.1), f("olio", 0.2)])), [f("Olio", 0.3)]);

  // No totals when the people's meals share no food, nor for a meal of one person; the recipe note then shows per person.
  const c = mk("p3", "Carla", [
    { id: "c1", name: "Colazione", time: "07:00", options: [[{ alts: [f("Tè", 1, "tazza")] }]] },
    { id: "c2", name: "Merenda", time: "17:00", options: [[{ alts: [{ recipe: "r1" }] }]] },
  ]);
  p._profiles = { p1: a, p3: c };
  const [colazione, pranzo, merenda] = p._today("2026-11-12", "09:00").split('<section class="card').slice(1);
  assert.doesNotMatch(colazione, /Totale/); // Latte + Pancake vs Tè
  assert.doesNotMatch(pranzo, /Totale/); // Anna only
  assert.doesNotMatch(merenda, /Totale/); // Carla only
  assert.match(merenda, /Preparazione/);

  // Oggi switches to tomorrow only when tomorrow's first meal is the nearest (clock frozen through the context's Date).
  const RealDate = vm.runInContext("Date", ctx);
  const oggi = (hm) => {
    ctx.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [`2026-11-12T${hm}:00`])); } };
    try { p._view = "today"; return p._body(); } finally { delete ctx.Date; }
  };
  p._profiles = { p1: mk("p1", "Anna", [
    { id: "x", name: "Cena", time: "20:00", options: [[{ alts: [f("Pasta", 80)] }]] },
    { id: "y", name: "Colazione", time: "07:30", options: [[{ alts: [f("Latte", 100, "ml")] }]] },
  ]) };
  assert.match(oggi("21:00"), /<h2>giovedì[\s\S]*class="card next"[\s\S]*Cena/); // 1h ago vs 10h30 ahead
  assert.match(oggi("23:30"), /<h2>giovedì[\s\S]*class="card next"[\s\S]*Cena/); // 3h30 vs 8h
  assert.match(oggi("01:46"), /<h2>giovedì[\s\S]*class="card next"[\s\S]*Colazione/); // after midnight: today's Colazione
  // Without timed meals today Oggi stays on today, nothing highlighted.
  p._profiles = { p1: mk("p1", "Anna", [{ id: "z", name: "Spuntino", time: null, options: [[{ alts: [f("Mela", 1, "pz")] }]] }]) };
  p._profiles.p1.exceptions["2026-11-13"] = [{ id: "y", name: "Colazione", time: "07:30", options: [[{ alts: [f("Latte", 100, "ml")] }]] }];
  assert.doesNotMatch(oggi("23:00"), /Domani|Prossimo/);
  // Last meal of today early enough that the midpoint to tomorrow's first falls before midnight: past it, Oggi shows tomorrow.
  p._profiles = { p1: mk("p1", "Anna", [{ id: "x", name: "Merenda", time: "16:00", options: [[{ alts: [f("Mela", 1, "pz")] }]] }]) };
  p._profiles.p1.exceptions["2026-11-13"] = [{ id: "y", name: "Colazione", time: "07:00", options: [[{ alts: [f("Latte", 100, "ml")] }]] }];
  assert.match(oggi("23:00"), /<h2>giovedì[\s\S]*class="card next"[\s\S]*Merenda/); // 7h ago vs 8h ahead
  assert.match(oggi("23:45"), /<h2>Domani · venerdì[\s\S]*class="card next"[\s\S]*Colazione/); // 7h45 vs 7h15
}

{
  // nearestMeal mirrors model.py nearest_meal: nearest before or after, ties to the future one, tomorrow + 24h.
  const t = (time, tomorrow = false) => ({ time, tomorrow });
  const day = [t("13:00"), t("16:30"), t("07:00", true)];
  const pick = (now) => { const r = nearestMeal(day, now); return r && `${r.time}${r.tomorrow ? "+1" : ""}`; };
  assert.equal(pick("08:00"), "13:00"); // before the first meal
  assert.equal(pick("13:20"), "13:00"); // 20 min ago beats 3h10 ahead
  assert.equal(pick("15:00"), "16:30"); // past the midpoint
  assert.equal(pick("14:45"), "16:30"); // exact tie: the future one
  assert.equal(pick("23:00"), "16:30"); // 6h30 ago vs 8h ahead
  assert.equal(pick("23:50"), "07:00+1"); // 7h20 vs 7h10
  assert.equal(nearestMeal([t("07:00", true)], "12:00").tomorrow, true); // no timed meal today
  assert.equal(nearestMeal([], "12:00"), null);
}

{
  // Profili: one card per profile, no profile select; editing another card switches the draft; delete targets its card.
  const mk = (id, name) => ({ id, name, person: null, reminder: { enabled: false, minutes: 15, notify: null },
    week: { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] }, exceptions: {}, choices: { defaults: {}, dates: {} }, rev: 1, recipe_qty: {} });
  const p = new SharedDietPanel();
  p._render = () => {};
  p._hass = { states: {}, services: {} };
  p._recipes = {};
  p._profiles = { p1: mk("p1", "Anna"), p2: mk("p2", "Bruno") };
  p._profileId = "p1";
  p._draft = plain(p._profiles.p1);
  p._view = "profiles";
  const html = p._body();
  assert.doesNotMatch(html, /data-ch="pick"/);
  assert.equal((html.match(/<section class="card">/g) ?? []).length, 2);
  assert.match(html, /value="Bruno" data-ch="pfield" data-pid="p2"/);
  assert.match(html, /data-act="delprofile" data-pid="p2"/);
  p._onChange({ target: { value: "Bruna", type: "text", dataset: { ch: "pfield", pid: "p2", f: "name" } } });
  assert.equal(p._profileId, "p2");
  assert.equal(p._draft.name, "Bruna");
  assert.equal(p._dirty, true);
}

{
  // Profili: reminder settings only when "Promemoria" is on; per day, one button per timed meal toggles its notification.
  const meals = [
    { id: "m1", name: "Pranzo", time: "13:00", options: [[{ alts: [{ food: "Pasta", qty: 80, unit: "g", note: "" }] }]] },
    { id: "m2", name: "Spuntino", time: null, options: [[{ alts: [{ food: "Mela", qty: 1, unit: "pz", note: "" }] }]] },
  ];
  const week = {}; for (let d = 0; d < 7; d++) week[d] = d === 0 ? meals : [];
  const prof = { id: "p1", name: "Anna", person: null, reminder: { enabled: false, minutes: 15, notify: null },
    week, exceptions: {}, choices: { defaults: {}, dates: {} }, rev: 1, recipe_qty: {} };
  const p = new SharedDietPanel();
  p._render = () => {};
  p._hass = { states: {}, services: {} };
  p._recipes = {};
  p._profiles = { p1: prof };
  p._profileId = "p1";
  p._draft = plain(prof);
  p._view = "profiles";
  assert.doesNotMatch(p._body(), /Minuti prima|Servizio notifica|data-act="remind"/);
  p._onChange({ target: { checked: true, type: "checkbox", dataset: { ch: "pfield", pid: "p1", f: "rem.on" } } });
  let html = p._body();
  assert.match(html, /Minuti prima[\s\S]*Servizio notifica/);
  assert.match(html, /class="chip on" data-act="remind" data-pid="p1" data-d="0" data-mid="m1" aria-pressed="true">Pranzo<\/button>/);
  assert.doesNotMatch(html, /data-mid="m2"/); // no time, never notified
  const click = () => p._onClick({ target: { closest: () => ({ dataset: { act: "remind", pid: "p1", d: "0", mid: "m1" } }) } });
  click();
  assert.equal(p._draft.week[0][0].remind, false);
  assert.match(p._body(), /class="chip" data-act="remind"[^>]*aria-pressed="false"/);
  assert.equal(cleanProfile(p._draft).week[0][0].remind, false);
  click();
  assert.ok(!("remind" in p._draft.week[0][0]));
  assert.ok(!("remind" in cleanProfile(p._draft).week[0][0]));

  // "Tutti i pasti": 3-state switch over the timed meals; all on -> all off, mixed/off -> all on.
  p._draft.week[1] = [{ ...meals[0], id: "m3", name: "Cena", time: "20:00" }];
  const all = () => p._onClick({ target: { closest: () => ({ dataset: { act: "remindall", pid: "p1" } }) } });
  const state = () => p._body().match(/data-act="remindall"/) && p._body().match(/aria-checked="(\w+)" data-act="remindall"/)[1];
  assert.equal(state(), "true");
  click();
  assert.equal(state(), "mixed");
  all();
  assert.equal(state(), "true");
  assert.ok(!("remind" in p._draft.week[0][0]) && !("remind" in p._draft.week[1][0]));
  all();
  assert.equal(state(), "false");
  assert.equal(p._draft.week[0][0].remind, false);
  assert.equal(p._draft.week[1][0].remind, false);
  assert.ok(!("remind" in p._draft.week[0][1])); // untimed meal untouched
  assert.match(p._body(), /role="switch" class="switch" data-ch="pfield" data-pid="p1" data-f="rem.on" checked/);
}
{
  // Review fixes. A push leaves a no-draft card stale while another draft is open: its first edit starts from the copy
  // on screen (DOM indexes match), not the new server copy.
  const p = new SharedDietPanel();
  p._render = () => {};
  p.shadowRoot = { getElementById: () => null, querySelector: () => null };
  p._profiles = {};
  p._recipes = plain(RECIPES);
  p._view = "recipes";
  p._body(); // renders: records the copies on screen
  p._onChange({ target: { value: "Frittelle", type: "text", dataset: { ch: "rfield", f: "name", rid: "r1" } } });
  const pushed = plain(RECIPES);
  pushed.r2.ingredients.shift(); // another user removes r2's first ingredient
  pushed.r2.rev = 2;
  p._onData({}, pushed); // r1 has a draft: notice only, no render
  p._onChange({ target: { value: "Orzo", type: "text", dataset: { ch: "ring", rid: "r2", f: "food", i: "1", a: "0" } } });
  assert.equal(p._rDrafts.r2.ingredients.length, 2);
  assert.equal(p._rDrafts.r2.ingredients[1].alts[0].food, "Orzo");
  assert.equal(p._rDrafts.r2.rev, RECIPES.r2.rev); // stale rev: the save is a conflict, never a misplaced edit

  // A recipe on screen deleted by another user re-renders the view even while drafts are open.
  let rendered = 0;
  p._render = () => { rendered++; };
  p._flash = () => {};
  const { r2, ...rest } = pushed;
  p._onData({}, rest);
  assert.equal(rendered, 1);
  assert.ok(!("r2" in p._rDrafts));

  // A conflict on one recipe is still reported when a later one fails for another reason.
  let flashed = "";
  p._flash = (t) => { flashed = t; };
  p.dispatchEvent = () => {};
  p._recipes = plain(RECIPES);
  p._rDrafts = { r1: plain(RECIPES.r1), r2: plain(RECIPES.r2) };
  p._hass = { callWS: async (m) => { throw m.recipe.id === "r1" ? { code: "conflict" } : { code: "invalid", message: "nome doppio" }; } };
  await p._saveRecipes();
  assert.match(flashed, /^Cappuccino: nome doppio\. Modificate da un altro utente, dati ricaricati: Pancake$/);

  // Spesa: while a preview reloads it is null (button disabled, nothing sent); a failure shows an error, not an empty list;
  // a stale failure is dropped silently.
  const s = new SharedDietPanel();
  s._render = () => {};
  s._view = "shop";
  await s._loadShop(); // no data yet: no throw
  s._profiles = { p1: { id: "p1", name: "Luca", week: {}, exceptions: {} } };
  s._hass = { states: { "todo.spesa": { attributes: {} } }, callWS: async () => ({ items: [{ text: "Pasta - 400 g", food: "Pasta", category: "altro" }] }) };
  s._shop.preview = ["Pasta - 200 g"];
  s._shop.skip.add("Pasta - 200 g");
  const loading = s._loadShop();
  assert.equal(s._shop.preview, null);
  assert.match(s._body(), /data-act="shop" disabled/);
  const sent = [];
  const call = s._hass.callWS;
  s._hass.callWS = async (m) => { sent.push(m); return call(m); };
  await s._runShop();
  assert.equal(sent.length, 0);
  await loading;
  const flashes = [];
  s._flash = (t) => flashes.push(t);
  const fails = [];
  s._hass.callWS = () => new Promise((_, rej) => { fails.push(rej); });
  const stale = s._loadShop();
  s._hass.callWS = async () => { throw { message: "Intervallo non valido" }; };
  await s._loadShop();
  fails.forEach((f) => f({ message: "vecchio" }));
  await stale;
  assert.deepEqual(flashes, ["Intervallo non valido"]);
  assert.match(s._body(), /Impossibile calcolare la spesa\./);
  assert.doesNotMatch(s._body(), /Nessun alimento nell'intervallo/);

  // Folded recipe summary skips blank foods.
  const blank = { id: "rb", name: "Vuota", note: "", rev: 1, ingredients: [
    { id: "i1", alts: [{ id: "a1", food: "Pasta", qty: 1, unit: "g" }] }, { id: "i2", alts: [{ id: "a2", food: " ", qty: null, unit: "g" }] }] };
  assert.match(p._recipeCard(blank), /<p class="muted summary">Pasta<\/p>/);
}
{
  // Per-meal sharing (issue #4): same-name meals group only through mutual sharing, transitively; absent = everyone.
  const f = (food, qty) => ({ food, qty, unit: "g", note: "" });
  const mk = (id, name, shared) => {
    const m = { id: `m${id}`, name: "Pranzo", time: "13:00", options: [[{ alts: [f("Pasta", 80)] }]], ...(shared === undefined ? {} : { shared_with: shared }) };
    const week = {}; for (let d = 0; d < 7; d++) week[d] = [m];
    return { id, name, person: null, reminder: { enabled: false, minutes: 15, notify: null }, week, exceptions: {},
      choices: { defaults: {}, dates: {} }, rev: 1, recipe_qty: {} };
  };
  const p = new SharedDietPanel();
  p._recipes = {};
  const groups = (...profs) => {
    p._profiles = Object.fromEntries(profs.map((x) => [x.id, x]));
    return plain(p._groups("2026-11-12").map((g) => g.rows.map((r) => r.p.name).join("+")));
  };
  const cards = () => p._today("2026-11-12", "13:00").split('<section class="card').slice(1);
  assert.deepEqual(groups(mk("a", "Anna"), mk("b", "Bruno"), mk("c", "Carla")), ["Anna+Bruno+Carla"]); // no field: as before
  assert.deepEqual(groups(mk("a", "Anna", []), mk("b", "Bruno"), mk("c", "Carla")), ["Anna", "Bruno+Carla"]);
  assert.match(cards()[0], /Anna/);
  assert.doesNotMatch(cards()[0], /Totale/); // [] alone: no totals
  assert.match(cards()[1], /Totale[\s\S]*Pasta 160 g/);
  // Partial: A+B mutual, C excluded by both.
  assert.deepEqual(groups(mk("a", "Anna", ["b"]), mk("b", "Bruno", ["a"]), mk("c", "Carla")), ["Anna+Bruno", "Carla"]);
  // Not mutual: A includes B, B excludes A.
  assert.deepEqual(groups(mk("a", "Anna", ["b"]), mk("b", "Bruno", [])), ["Anna", "Bruno"]);
  // Transitive: A-B and B-C linked, A-C not.
  assert.deepEqual(groups(mk("a", "Anna", ["b"]), mk("b", "Bruno"), mk("c", "Carla", ["b"])), ["Anna+Bruno+Carla"]);
  // Unknown ids are ignored.
  assert.deepEqual(groups(mk("a", "Anna", ["gone"]), mk("b", "Bruno")), ["Anna", "Bruno"]);
  // Same name and time: separate cards ordered by profile name.
  assert.deepEqual(groups(mk("z", "Zoe", []), mk("a", "Anna", [])), ["Anna", "Zoe"]);
  // Oggi shows only the current user's meals and those shared with them; no own profile = everything.
  const anna = { ...mk("a", "Anna", ["b"]), user_id: "u1" };
  p._hass = { user: { id: "u1" } };
  assert.deepEqual(groups(anna, mk("b", "Bruno", ["a"]), mk("c", "Carla", [])), ["Anna+Bruno"]);
  assert.deepEqual(groups({ ...anna, week: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, []])) }, mk("b", "Bruno")), []);
  p._hass = { user: { id: "nobody" } };
  assert.deepEqual(groups(anna, mk("b", "Bruno", ["a"]), mk("c", "Carla", [])), ["Anna+Bruno", "Carla"]);
  // Own profile disabled: everyone's meals (the disabled profile itself has none in Oggi).
  p._hass = { user: { id: "u1" } };
  assert.deepEqual(groups({ ...anna, disabled: true }, mk("b", "Bruno", ["a"]), mk("c", "Carla", [])), ["Bruno", "Carla"]);
  p._hass = undefined;
  // Next meal and the switch to tomorrow follow the filter. At 23:00 Carla's unshared 07:00 tomorrow is the nearest
  // overall (Oggi would turn to tomorrow); for Anna it is her own 13:00 today, so Oggi stays on today.
  const carla = mk("c", "Carla", []);
  for (const d in carla.week) carla.week[d] = [{ ...carla.week[d][0], id: "mc", name: "Colazione", time: "07:00" }];
  const profs = { a: anna, b: mk("b", "Bruno", ["a"]), c: carla };
  const late = new Date(2026, 10, 12, 23, 0);
  const mine = todayPlan(profs, {}, late, "a");
  assert.equal(mine.tomorrow, false);
  assert.equal(mine.next.name, "Pranzo");
  assert.equal(mine.next.tomorrow, undefined);
  assert.deepEqual(plain(mine.list.map((g) => g.rows.map((r) => r.p.name).join("+"))), ["Anna+Bruno"]);
  const all = todayPlan(profs, {}, late);
  assert.equal(all.tomorrow, true);
  assert.equal(all.next.name, "Colazione");
  // cleanProfile keeps a list, drops null/absent.
  const draft = mk("a", "Anna", ["b"]);
  draft.week[1] = [{ ...draft.week[1][0], shared_with: null }];
  const c = plain(cleanProfile(draft));
  assert.deepEqual(c.week[0][0].shared_with, ["b"]);
  assert.equal("shared_with" in c.week[1][0], false);
  // Editor: "Tutti" ticked hides the per-profile boxes; unticked shows one per other profile.
  p._profiles = { a: mk("a", "Anna"), b: mk("b", "Bruno"), c: mk("c", "Carla") };
  p._draft = p._profiles.a;
  p._foldToggled = new Set(["w0:ma"]);
  const card = (m) => p._mealCard("w0", m, 0);
  assert.match(card({ ...p._draft.week[0][0] }), /Condiviso con[\s\S]*data-pid="" checked> Tutti/);
  assert.doesNotMatch(card({ ...p._draft.week[0][0] }), /data-pid="b"/);
  const partial = card({ ...p._draft.week[0][0], shared_with: ["c"] });
  assert.match(partial, /data-pid=""> Tutti[\s\S]*data-pid="b"> Bruno[\s\S]*data-pid="c" checked> Carla/);
  assert.doesNotMatch(partial, /data-pid="a"/); // not oneself
  // Alone: no row for "Tutti", but a meal still unshared keeps it so it can be reset.
  p._profiles = { a: p._profiles.a };
  assert.doesNotMatch(card({ ...p._draft.week[0][0] }), /Condiviso con/);
  assert.match(card({ ...p._draft.week[0][0], shared_with: [] }), /Condiviso con[\s\S]*data-pid=""> Tutti/);
  // Change handler: Tutti off -> [], tick/untick a profile, Tutti on -> field removed.
  p._profiles = { a: mk("a", "Anna"), b: mk("b", "Bruno"), c: mk("c", "Carla") };
  p._draft = JSON.parse(JSON.stringify(p._profiles.a));
  p._busy = false;
  p._render = () => {};
  const toggle = (pid, checked) => p._onChange({ target: { checked, dataset: { ch: "share", ctx: "w0", i: "0", pid } } });
  const sw = () => plain(p._draft.week[0][0].shared_with);
  toggle("", false); assert.deepEqual(sw(), []);
  toggle("b", true); toggle("c", true); toggle("b", true); assert.deepEqual(sw(), ["c", "b"]);
  toggle("c", false); assert.deepEqual(sw(), ["b"]);
  toggle("", true); assert.equal("shared_with" in p._draft.week[0][0], false);
}

// Per-user profiles: a non-admin edits only their own profile; the others render read-only (disabled fieldset, no Save
// or Delete), and the editor opens on their own profile.
{
  const meals = { 0: [{ id: "m1", name: "Pranzo", time: "12:00", options: [[{ alts: [{ food: "Riso", qty: 80, unit: "g", note: "" }] }]] }] };
  const mk = (id, name, user_id) => ({ id, name, user_id, person: null, reminder: { enabled: false, minutes: 15, notify: null },
    week: { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], ...meals }, exceptions: {}, choices: { defaults: {}, dates: {} }, recipe_qty: {}, rev: 1 });
  const p = new SharedDietPanel();
  p._hass = { user: { id: "u2", is_admin: false }, states: {}, services: {} };
  p._onData({ a: mk("a", "Anna", "u1"), b: mk("b", "Bea", "u2"), c: mk("c", "Vecchio", null) }, {});
  assert.equal(p._profileId, "b"); // own profile first
  p._wday = 0;

  p._view = "week";
  assert.doesNotMatch(p._body(), /Sola lettura|disabled>/);
  p._selectProfile("a");
  const week = p._body();
  assert.match(week, /<fieldset class="ro" disabled>[\s\S]*value="Pranzo"/);
  assert.doesNotMatch(week, /data-act="save"|data-act="fold"/); // no Save; meals open, no fold button

  p._view = "profiles";
  const profiles = p._body();
  assert.equal((profiles.match(/<fieldset class="ro" disabled>/g) ?? []).length, 2); // Anna and Vecchio
  assert.equal((profiles.match(/data-act="save"/g) ?? []).length, 1); // only Bea's
  assert.doesNotMatch(profiles, /delprofile|Crea profilo/);
  assert.match(profiles, /Nessun utente collegato/);
  assert.equal(p._editCard("a"), false); // edits to another card never switch the draft to it

  p._hass = { user: { id: "u9", is_admin: true }, states: {}, services: {} };
  const admin = p._body();
  assert.doesNotMatch(admin, /class="ro"/);
  assert.equal((admin.match(/data-act="delprofile"/g) ?? []).length, 3);
}
{
  // Disabled profiles: left out of the Profilo select and of "Condiviso con"; a disabled selection moves to an active one.
  const meals = { 0: [{ id: "m1", name: "Pranzo", time: "12:00", shared_with: [], options: [[{ alts: [{ food: "Riso", qty: 80, unit: "g", note: "" }] }]] }] };
  const mk = (id, name, user_id, disabled = false) => ({ id, name, user_id, disabled, person: null, reminder: { enabled: false, minutes: 15, notify: null },
    week: { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], ...meals }, exceptions: {}, choices: { defaults: {}, dates: {} }, recipe_qty: {}, rev: 1 });
  const p = new SharedDietPanel();
  p._hass = { user: { id: "u1", is_admin: true }, states: {}, services: {} };
  p._onData({ a: mk("a", "Anna", "u1", true), b: mk("b", "Bea", "u2"), c: mk("c", "Carlo", null), d: mk("d", "Dario", null, true) }, {});
  assert.equal(p._profileId, "b"); // own profile disabled: first active one
  p._wday = 0;
  p._view = "week";
  p._foldToggled.add("w0:m1");
  const week = p._body();
  const select = week.match(/<select data-ch="pick">[\s\S]*?<\/select>/)[0];
  assert.match(select, /Bea[\s\S]*Carlo/);
  assert.doesNotMatch(select, /Anna|Dario/);
  assert.match(week, /data-pid="c"/);
  assert.doesNotMatch(week, /data-pid="[ad]"/);
}
{
  // Lista: the todo entity's live items grouped by category in the user's order, checkbox or card view; ticking completes
  // the item in the todo entity; ticked items go under Completati.
  const p = new SharedDietPanel();
  p._render = () => {};
  p._flash = (m) => { throw new Error(m); };
  p._profiles = {};
  p._categories = [{ id: "carne", name: "Carne" }, { id: "frutta", name: "Frutta" }, { id: "altro", name: "Altro" }];
  let push, unsubbed = 0;
  const ws = [], services = [];
  p._hass = {
    states: {},
    entities: { "todo.spesa": { entity_id: "todo.spesa", platform: "shared_diet" }, "todo.other": { entity_id: "todo.other", platform: "local_todo" } },
    connection: { subscribeMessage: async (cb, m) => { ws.push(plain(m)); push = cb; return () => { unsubbed++; }; } },
    callWS: async (m) => {
      ws.push(plain(m));
      if (m.type === "shared_diet/get_category_order") return { order: ["frutta"] };
      if (m.type === "frontend/get_user_data") return { value: { listView: "check" } };
      if (m.type === "frontend/set_user_data") return {};
      return { categories: m.texts.map((t) => (t.startsWith("Pollo") ? "carne" : t.startsWith("Mele") ? "frutta" : "altro")) };
    },
    callService: async (...a) => { services.push(plain(a)); },
  };
  p._view = "list";
  p._listWatch();
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(ws.find((m) => m.type === "todo/item/subscribe"), { type: "todo/item/subscribe", entity_id: "todo.spesa" });
  assert.match(p._body(), /Caricamento/);
  await push({ items: [
    { uid: "1", summary: "Pollo - 300 g", status: "needs_action" },
    { uid: "2", summary: "Mele - 2 pz", status: "needs_action" },
    { uid: "3", summary: "Detersivo", status: "needs_action" },
    { uid: "4", summary: "Sale (q.b.)", status: "completed" },
  ] });
  let html = p._body();
  assert.deepEqual([...html.matchAll(/<h3>([^ <]+)/g)].map((m) => m[1]), ["Frutta", "Carne", "Altro"]); // saved order first
  assert.match(html, /<section class="lgroup">/);
  assert.match(html, /<summary>Completati \(1\)<\/summary><label class="check"><input type="checkbox" data-ch="litem" data-uid="4" checked>/);
  assert.match(html, /aria-pressed="true">Checkbox/);
  p._onClick({ target: { closest: () => ({ dataset: { act: "lview", v: "card" } }) } });
  // Saved per HA user (frontend user data, server side), not per browser; read back when the panel loads.
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(ws.at(-1), { type: "frontend/set_user_data", key: "shared_diet", value: { listView: "card" } });
  const q = new SharedDietPanel();
  q._render = () => {};
  q._hass = { callWS: async (m) => (m.type === "frontend/get_user_data" ? { value: { listView: "card" } } : {}) };
  await q._loadPrefs();
  assert.equal(q._todoList.view, "card");
  html = p._body();
  assert.match(html, /class="lcard" data-act="litem" data-uid="2"/);
  // Completed items follow the view too: faded cards that reopen on tap.
  assert.match(html, /<summary>Completati \(1\)<\/summary><div class="lcards"><button class="lcard done" data-act="litem" data-uid="4" aria-label="Riapri Sale/);
  await p._toggleItem("2");
  assert.deepEqual(services.at(-1), ["todo", "update_item", { item: "2", status: "completed" }, { entity_id: "todo.spesa" }]);
  assert.match(p._body(), /Completati \(2\)/);
  // A refused update goes back.
  p._hass.callService = async () => { throw { message: "Non autorizzato" }; };
  let flashed = "";
  p._flash = (m) => { flashed = m; };
  await p._toggleItem("1");
  assert.equal(p._todoList.watch.items[0].status, "needs_action");
  assert.equal(flashed, "Non autorizzato");
  // Only unseen texts are classified; leaving the tab ends the subscription.
  const asked = ws.filter((m) => m.type === "shared_diet/categorize").length;
  await push({ items: [...p._todoList.watch.items, { uid: "5", summary: "Mele - 2 pz", status: "needs_action" }] });
  assert.equal(ws.filter((m) => m.type === "shared_diet/categorize").length, asked);
  p._view = "today";
  p._listWatch();
  await new Promise((r) => setTimeout(r));
  assert.equal(unsubbed, 1);
}
// Lista: the unit is a select (a datalist opens no picker on mobile); the pick is kept across re-renders.
{
  assert.match(todoAddHtml({ newUnit: "kg" }), /<select id="newunit"[^>]*><option value="">Unità<\/option>[^]*<option value="kg" selected>kg</);
  assert.match(todoAddHtml(), /<option value="" selected>Unità</); // no unit by default
  assert.doesNotMatch(todoAddHtml(), /datalist/);
  const p = new SharedDietPanel();
  p._onChange({ target: { id: "newunit", value: "pz", dataset: {} } });
  assert.equal(p._todoList.newUnit, "pz");
}
console.log("resolve.test.mjs: all assertions passed");

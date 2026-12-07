// Run: node tests/js/shopqty.test.mjs. Loads the shopping-text helpers from the panel source without a browser.
import assert from "node:assert/strict";
import { loadPanel } from "./load.mjs";

const ctx = { HTMLElement: class {}, customElements: { get: () => undefined, define() {} } };
const { shopQty, splitQty, shopText } = loadPanel(ctx, ["shopQty", "splitQty", "shopText"]);
const run = (edits, skip = []) => JSON.parse(JSON.stringify(shopQty(rows, new Map(edits), new Set(skip))));

const rows = [
  { text: "Pasta - 80 g", food: "Pasta", qty: 80, unit: "g" },
  { text: "Pollo - 300 g", food: "Pollo", qty: 300, unit: "g" },
  { text: "Sale (q.b.)", food: "Sale", qty: null, unit: "" },
];

// Edits are keyed by food and unit (rowKey), sent with the row's food and unit.
assert.deepEqual(run([]), []);
assert.deepEqual(run([["pasta|g", "250.5"], ["pollo|g", "300"]]), [{ food: "Pasta", unit: "g", qty: 250.5 }]); // unchanged: not sent
assert.deepEqual(run([["pasta|g", " "]]), []); // empty: computed quantity
assert.deepEqual(run([["sale|", "5"]]), []); // no quantity: not editable
assert.deepEqual(run([["pasta|g", "0"]], ["pasta|g"]), []); // skipped rows are not checked
assert.throws(() => run([["pasta|g", "0"]]), /Pasta/);
assert.throws(() => run([["pasta|g", "-1"]]), /Pasta/);
assert.throws(() => run([["pasta|g", "abc"]]), /Pasta/);
assert.throws(() => run([["pasta|g", "?"]]), /Pasta/); // unparsable input (badInput)
assert.throws(() => run([["pasta|g", "100001"]]), /Pasta/);
assert.deepEqual(run([["pasta|g", "100000"]]), [{ food: "Pasta", unit: "g", qty: 100000 }]);
// A diet change recomputes the row (new text): the user's quantity still applies to it.
assert.deepEqual(JSON.parse(JSON.stringify(shopQty([{ text: "Avocado - 140 g", food: "Avocado", qty: 140, unit: "g" }],
  new Map([["avocado|g", "40"]]), new Set()))), [{ food: "Avocado", unit: "g", qty: 40 }]);
console.log("shopqty ok");

const split = (s) => { const m = splitQty(s); return m ? [m[1], m[2]] : null; };
assert.deepEqual(split("Pollo - 1,05 kg"), ["Pollo", "1,05 kg"]);
assert.deepEqual(split("Olio - 70 ml"), ["Olio", "70 ml"]);
assert.deepEqual(split("Sale (q.b.)"), ["Sale", "q.b."]);
assert.equal(split("Detersivo piatti"), null);
assert.equal(split("Pasta - integrale"), null);
console.log("splitqty ok");

// Items typed by hand: same text as the server's rows.
assert.equal(shopText("Latte", 1.5, "l"), "Latte - 1,5 l");
assert.equal(shopText("Farina", 2500, "g"), "Farina - 2,5 kg");
assert.equal(shopText("Farina", 1000, "g"), "Farina - 1000 g");
assert.equal(shopText("Uova", 6, ""), "Uova - 6");
assert.deepEqual(split(shopText("Farina", 1050, "g")), ["Farina", "1,05 kg"]);
console.log("shoptext ok");

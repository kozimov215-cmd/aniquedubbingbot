import { test } from "node:test";
import assert from "node:assert/strict";
import { norm, searchRank } from "../translit.js";
import { parseWhen, localDay, localDayStart, formatLocal } from "../util.js";

test("norm: kirill va lotin bir xil", () => {
  assert.equal(norm("Наруто"), norm("Naruto"));
  assert.equal(norm("НАРУТО"), norm("naruto"));
  assert.equal(norm("Ван Пис"), norm("Van Pis"));
  assert.equal(norm("Қаҳрамон"), norm("Qahramon"));
  assert.equal(norm("Ғалаба"), norm("G'alaba"));
  assert.equal(norm("Ўлим дафтари"), norm("O‘lim daftari"));
  assert.equal(norm("Шиппуден"), norm("Shippuuden"));
  assert.equal(norm("Атака титанов"), norm("Ataka titanov"));
  assert.equal(norm("Shōnen"), norm("shounen"));
  assert.equal(norm("Юки"), norm("Yuki"));
  assert.equal(norm("Хокаге"), norm("Hokage"));
  assert.equal(norm("Евангелион"), norm("Evangelion"));
});

const rows = [
  { id: 1, title: "Naruto", genre: "Action, Shounen", year: 2002 },
  { id: 2, title: "Naruto Shippuden", genre: "Action", year: 2007 },
  { id: 3, title: "Ван Пис", genre: "Приключения", year: 1999 },
  { id: 4, title: "Jujutsu Kaisen", genre: "Action, Fantasy", year: 2020 },
  { id: 5, title: "Boruto: Naruto Next Generations", genre: "Action", year: 2017 },
];
const ids = (q) => searchRank(rows, q).map((r) => r.id);

test("search: kirill so'rov lotin nomni topadi va aksincha", () => {
  assert.deepEqual(ids("Наруто"), [1, 2, 5]);
  assert.deepEqual(ids("naruto"), [1, 2, 5]);
  assert.deepEqual(ids("van pis"), [3]);
  assert.deepEqual(ids("ВАН"), [3]);
  assert.deepEqual(ids("джуджутсу"), [4]);
  assert.deepEqual(ids("Жужутсу"), [4]);
});
test("search: janr va yil bilan filtr", () => {
  assert.deepEqual(ids("naruto 2007"), [2]);
  assert.deepEqual(ids("fantasy"), [4]);
  assert.deepEqual(ids("action 2020"), [4]);
  assert.deepEqual(ids("наруто шиппуден"), [2]);
  assert.deepEqual(ids("narutoshippuden"), [2]);
  assert.deepEqual(ids("   "), []);
});

// 2026-11-30 12:00 Toshkent = 07:00 UTC
const NOW = Date.UTC(2026, 10, 30, 7, 0);
const at = (s) => { const r = parseWhen(s, 5, NOW); return r.date ? formatLocal(r.date, 5) : "ERR:" + r.error; };
test("parseWhen", () => {
  assert.equal(at("20:00"), "30.11.2026 20:00");
  assert.equal(at("09:00"), "01.12.2026 09:00");     // o'tib ketgan -> ertaga
  assert.equal(at("ertaga 20:00"), "01.12.2026 20:00");
  assert.equal(at("Ertaga  9:30"), "01.12.2026 09:30");
  assert.equal(at("indinga 20.00"), "02.12.2026 20:00");
  assert.equal(at("05.12 18:30"), "05.12.2026 18:30");
  assert.equal(at("05.12.2026 18:30"), "05.12.2026 18:30");
  assert.equal(at("2026-12-31 23:59"), "31.12.2026 23:59");
  assert.equal(at("+30 daqiqa"), "30.11.2026 12:30");
  assert.equal(at("+2 soat"), "30.11.2026 14:00");
  assert.equal(at("+45m"), "30.11.2026 12:45");
  assert.match(at("bugun 09:00"), /^ERR:.*o'tib/);
  assert.match(at("31.02 10:00"), /^ERR:/);
  assert.match(at("25:00"), /^ERR:/);
  assert.match(at("salom"), /^ERR:/);
});
test("localDay", () => {
  assert.equal(localDay(5, Date.UTC(2026, 10, 30, 20, 0)), "2026-12-01"); // 01:00 Toshkent
  assert.equal(localDayStart(5, NOW).toISOString(), "2026-11-29T19:00:00.000Z");
});

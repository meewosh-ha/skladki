// Testy rejestru składek: `node --test tests/` (tylko Node, bez instalacji).
// 1) Spójność danych w index.html — pilnuje ręcznych wpisów przed pushem.
// 2) Obliczenia salda i statusów na prawdziwym skrypcie strony.
import { test } from "node:test";
import assert from "node:assert/strict";
import { HTML, parseZl, readData, render, scriptSource, withData } from "./harness.mjs";

const data = readData();
const cents = (x) => Math.round(x * 100);
const sumCents = (list) => list.reduce((a, x) => a + cents(x.amount), 0);
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

// ------------------------------------------------------------------ dane

test("uczniowie: unikalne id i nazwiska", () => {
  const ids = data.STUDENTS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, "powtórzone id ucznia");
  const names = data.STUDENTS.map((s) => s.name);
  assert.equal(new Set(names).size, names.length, "powtórzony uczeń");
  for (const id of ids) assert.match(id, /^s\d+$/);
});

test("kategorie: unikalne id, sensowne progi", () => {
  const ids = data.CATEGORIES.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const c of data.CATEGORIES) {
    assert.ok(c.target > 0 && c.dueNow > 0 && c.dueNow <= c.target, `${c.id}: dueNow/target`);
    if (c.semester1Amount != null) assert.ok(c.semester1Amount > 0 && c.semester1Amount <= c.target, `${c.id}: semester1Amount`);
  }
});

test("wpłaty: znany uczeń i kategoria, kwota > 0 w pełnych groszach, poprawna data", () => {
  const students = new Set(data.STUDENTS.map((s) => s.id));
  const cats = new Set(data.CATEGORIES.map((c) => c.id));
  for (const p of data.PAYMENTS) {
    const label = JSON.stringify(p);
    assert.ok(students.has(p.studentId), `nieznany studentId: ${label}`);
    assert.ok(cats.has(p.categoryId), `nieznana kategoria: ${label}`);
    assert.equal(typeof p.amount, "number", `kwota nie jest liczbą: ${label}`);
    assert.ok(p.amount > 0, `kwota ≤ 0: ${label}`);
    assert.ok(Math.abs(p.amount * 100 - cents(p.amount)) < 1e-6, `ułamek grosza: ${label}`);
    assert.ok(isDay(p.date), `zła data: ${label}`);
  }
});

test("wpłaty: komentarz z nazwiskiem zgadza się z uczniem o tym id", () => {
  // Wpisy mają na końcu `// Nazwisko Imię (dopłata)` — literówka w studentId
  // przypisałaby pieniądze innemu dziecku, a strona tego nie pokaże.
  const names = new Map(data.STUDENTS.map((s) => [s.id, s.name]));
  const src = scriptSource();
  const block = src.slice(src.indexOf("var PAYMENTS"), src.indexOf("var EXPENSES"));
  const lines = block.split("\n").filter((l) => l.includes("studentId:"));
  assert.equal(lines.length, data.PAYMENTS.length);
  for (const line of lines) {
    const id = /studentId:\s*"([^"]+)"/.exec(line)[1];
    const comment = /\/\/\s*(.+)$/.exec(line)?.[1];
    if (!comment) continue;
    assert.ok(comment.startsWith(names.get(id)), `${id} to ${names.get(id)}, a komentarz mówi: ${comment}`);
  }
});

test("wpłaty: brak identycznych duplikatów (ten sam uczeń, kwota, data i notatka)", () => {
  const seen = new Set();
  for (const p of data.PAYMENTS) {
    const key = JSON.stringify([p.studentId, p.categoryId, p.amount, p.date, p.note ?? ""]);
    assert.ok(!seen.has(key), `podwójny wpis: ${key} — jeśli to dwie wpłaty, dodaj note`);
    seen.add(key);
  }
});

test("wydatki: semestr 1 albo 2, kwota > 0 w pełnych groszach, poprawna data, opis", () => {
  for (const e of data.EXPENSES) {
    const label = JSON.stringify(e);
    assert.ok(e.semester === 1 || e.semester === 2, `semester musi być liczbą 1 albo 2: ${label}`);
    assert.equal(typeof e.amount, "number", `kwota nie jest liczbą: ${label}`);
    assert.ok(e.amount > 0, `kwota ≤ 0: ${label}`);
    assert.ok(Math.abs(e.amount * 100 - cents(e.amount)) < 1e-6, `ułamek grosza: ${label}`);
    assert.ok(isDay(e.date), `zła data: ${label}`);
    assert.ok(e.description && e.description.trim(), `brak opisu: ${label}`);
  }
});

test("data aktualizacji w formacie RRRR-MM-DDTHH:MM", () => {
  assert.match(data.CLASS_INFO.updated, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  assert.ok(isDay(data.CLASS_INFO.updated.slice(0, 10)));
});

// ------------------------------------------------------------------ obliczenia na prawdziwych danych

test("saldo w nagłówku = wpłaty − wydatki (w groszach)", () => {
  const page = render();
  assert.equal(cents(parseZl(page.text("currentBalance"))), sumCents(data.PAYMENTS) - sumCents(data.EXPENSES));
});

test("kafelki Wydatków: S1 + S2 = saldo z nagłówka; sumy wpłat i wydatków", () => {
  const page = render({ view: "wydatki" });
  const s1 = cents(parseZl(page.text("balanceS1Value")));
  const s2 = cents(parseZl(page.text("balanceS2Value")));
  assert.equal(s1 + s2, cents(parseZl(page.text("currentBalance"))));
  assert.equal(cents(parseZl(page.text("totalPaidValue"))), sumCents(data.PAYMENTS));
  assert.equal(cents(parseZl(page.text("totalExpensesValue"))), sumCents(data.EXPENSES));
});

test("tabela: każdy uczeń raz, kwota = suma jego wpłat, status względem dueNow", () => {
  const page = render();
  const cat = data.CATEGORIES.find((c) => c.active) ?? data.CATEGORIES[0];
  assert.equal(page.rows.length, data.STUDENTS.length);
  for (const s of data.STUDENTS) {
    const row = page.rows.find((r) => r.name === s.name);
    assert.ok(row, `brak wiersza: ${s.name}`);
    const paid = sumCents(data.PAYMENTS.filter((p) => p.studentId === s.id && p.categoryId === cat.id));
    assert.equal(cents(parseZl(row.amount)), paid, s.name);
    const want = paid <= 0 ? "none" : paid >= cents(cat.dueNow) ? "paid" : "partial";
    assert.equal(row.status, want, s.name);
  }
});

// ------------------------------------------------------------------ obliczenia na zmyślonych danych

const CAT = { id: "k", name: "Składka", target: 300, dueNow: 150, semester1Amount: 150, note: "", active: true };
const fake = (payments, expenses = []) =>
  withData(scriptSource(), {
    STUDENTS: [
      { id: "s1", name: "Alfa Ala" },
      { id: "s2", name: "Beta Bartek" },
      { id: "s3", name: "Gamma Gosia" },
    ],
    CATEGORIES: [CAT],
    PAYMENTS: payments.map(([studentId, amount]) => ({ studentId, categoryId: "k", amount, date: "2026-09-10" })),
    EXPENSES: expenses.map(([amount, semester]) => ({ description: "x", amount, date: "2026-09-11", semester })),
  });

test("podział na semestry: do semester1Amount → S1, nadwyżka → S2", () => {
  const page = render({ src: fake([["s1", 300], ["s2", 200], ["s3", 100]], [[120, 1], [30, 2]]), view: "wydatki" });
  assert.equal(parseZl(page.text("balanceS1Value")), 150 + 150 + 100 - 120);
  assert.equal(parseZl(page.text("balanceS2Value")), 150 + 50 - 30);
  assert.equal(parseZl(page.text("currentBalance")), 600 - 150);
});

test("statusy: brak / częściowo / opłacone (próg dueNow włącznie)", () => {
  const page = render({ src: fake([["s1", 150], ["s2", 149.99]]) });
  const st = Object.fromEntries(page.rows.map((r) => [r.name, r.status]));
  assert.deepEqual(st, { "Alfa Ala": "paid", "Beta Bartek": "partial", "Gamma Gosia": "none" });
});

test("regresja: wpłaty z groszami sumujące się do progu dają „Opłacone”", () => {
  // 78,60 + 56,05 + 15,35 = 150,00, ale w liczbach zmiennoprzecinkowych 149,99999999999997.
  const page = render({ src: fake([["s1", 78.6], ["s1", 56.05], ["s1", 15.35]]) });
  const row = page.rows.find((r) => r.name === "Alfa Ala");
  assert.equal(row.status, "paid");
  assert.equal(parseZl(row.amount), 150);
});

test("regresja: saldo zerowe nie wyświetla się jako „−0,00 zł”", () => {
  // Wpłaty 78,60 + 56,05 + 15,35 minus wydatek 150,00 = −2,8e−14 we floatach.
  const src = fake([["s1", 78.6], ["s2", 56.05], ["s3", 15.35]], [[150, 1]]);
  const page = render({ src, view: "wydatki" });
  for (const id of ["currentBalance", "balanceS1Value", "balanceS2Value"]) {
    assert.doesNotMatch(page.text(id), /^[-−]/, `${id}: ${page.text(id)}`);
    assert.equal(parseZl(page.text(id)), 0, id);
  }
});

test("strona ma jeden skrypt z danymi (harness czyta właściwy)", () => {
  assert.equal(HTML.split("<script>").length - 1, 1);
});

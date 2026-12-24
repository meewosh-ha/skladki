// Uruchamia prawdziwy <script> z index.html na minimalnej atrapie DOM
// (bez zależności — tylko Node). Pozwala podmienić tablice danych, żeby
// sprawdzać obliczenia na zmyślonych przypadkach.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const HTML = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

export function scriptSource(html = HTML) {
  const start = html.lastIndexOf("<script>");
  const end = html.lastIndexOf("</script>");
  return html.slice(start + "<script>".length, end);
}

/** Tablice danych ze strony (CLASS_INFO, STUDENTS, CATEGORIES, PAYMENTS, EXPENSES). */
export function readData(src = scriptSource()) {
  const body = src.slice(src.indexOf('"use strict";') + 13, src.indexOf("var SELECTED_CATEGORY"));
  return new Function(`${body}; return { CLASS_INFO, STUDENTS, CATEGORIES, PAYMENTS, EXPENSES };`)();
}

/** Podmienia `var NAZWA = [...]` (albo `{...}`) w źródle skryptu na podane dane. */
export function withData(src, overrides) {
  let out = src;
  for (const [name, value] of Object.entries(overrides)) {
    const re = new RegExp(`var ${name} = [\\[{][\\s\\S]*?\\n  [\\]}];`);
    if (!re.test(out)) throw new Error(`nie znalazłem var ${name}`);
    out = out.replace(re, () => `var ${name} = ${JSON.stringify(value)};`);
  }
  return out;
}

function el(id) {
  const classes = new Set();
  const node = {
    id,
    hidden: false,
    textContent: "",
    children: [],
    attrs: {},
    listeners: {},
    className: "",
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, on) => (on ?? !classes.has(c) ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    style: {},
    setAttribute(k, v) {
      this.attrs[k] = v;
    },
    getAttribute(k) {
      return this.attrs[k] ?? null;
    },
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
  };
  let html = "";
  Object.defineProperty(node, "innerHTML", {
    get: () => html,
    set: (v) => {
      html = v;
      node.children = [];
    },
  });
  return node;
}

/**
 * Renderuje stronę. `view`: "skladka" | "wydatki". Zwraca elementy po id
 * oraz pomocnicze odczyty (saldo, kafelki, wiersze uczniów).
 */
export function render({ src = scriptSource(), view = "skladka" } = {}) {
  const byId = new Map();
  const document = {
    getElementById(id) {
      if (!byId.has(id)) byId.set(id, el(id));
      return byId.get(id);
    },
    createElement: () => el(null),
    querySelectorAll: () => [],
  };
  const window = { location: { search: view === "wydatki" ? "?view=wydatki" : "" } };
  vm.runInNewContext(src, { document, window, URLSearchParams, console });
  const get = (id) => document.getElementById(id);
  const text = (id) => get(id).textContent;
  // Wiersze uczniów: wrap → [row, detail]; row.innerHTML ma nazwisko, kwotę i status.
  const rows = get("rosterBody")
    .children.filter((c) => c.className === "row-wrap")
    .map((w) => {
      const h = w.children[0].innerHTML;
      return {
        name: /<\/span>([^<]*)<\/div>/.exec(h)[1],
        amount: /class="amount">([^<]*)</.exec(h)[1],
        status: /class="badge ([a-z]+)"/.exec(h)[1],
      };
    });
  return { get, text, rows };
}

/** „1 234,50 zł” (z dowolnymi spacjami) → 1234.5 */
export function parseZl(s) {
  return Number(s.replace(/[\s\u00a0\u202f]|zł/g, "").replace(",", "."));
}

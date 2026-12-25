/**
 * La corda tra PC e iPhone: molle quando non sono collegati, tesa quando lo sono.
 * Durante un trasferimento una perla la percorre, e la sua posizione è l'avanzamento reale.
 */
const NS = "http://www.w3.org/2000/svg";
const A = { x: 82, y: 54 };
const B = { x: 254, y: 54 };
const LENTA = { collegato: 0, cerca: 40, spento: 58 };

function forma(tag, attributi, padre) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attributi)) el.setAttribute(k, v);
  padre?.append(el);
  return el;
}

export class Corda {
  #svg;
  #fili;
  #perla;
  #curva = LENTA.spento;
  #meta = LENTA.spento;
  #spinta = 0;
  #quadro = 0;
  #perlaA = null; // posizione da 0 (PC) a 1 (iPhone)
  #fermo = matchMedia("(prefers-reduced-motion: reduce)");

  constructor(contenitore) {
    const svg = (this.#svg = forma("svg", { viewBox: "0 0 320 104", class: "corda", "aria-hidden": "true" }, contenitore));
    const sfumature = forma("defs", {}, svg);
    const sfuma = (id, tipo, attributi, colori) => {
      const g = forma(tipo, { id, ...attributi }, sfumature);
      colori.forEach(([offset, colore, opacita = 1]) => forma("stop", { offset, "stop-color": colore, "stop-opacity": opacita }, g));
    };
    const giu = { x1: 0, y1: 0, x2: 0, y2: 1 };
    sfuma("telaio", "linearGradient", giu, [[0, "#f7f5ff"], [0.5, "#b9aee6"], [1, "#7567b4"]]);
    sfuma("spento", "linearGradient", { x1: 0, y1: 0, x2: 1, y2: 1 }, [[0, "#3a2d78"], [1, "#130c33"]]);
    sfuma("acceso", "linearGradient", { x1: 0, y1: 0, x2: 1, y2: 1 }, [[0, "#fff0bd"], [0.45, "#ffc531"], [1, "#ee7d2b"]]);
    sfuma("alone", "radialGradient", {}, [[0, "#ffd45c", 0.75], [1, "#ffd45c", 0]]);

    const schermo = (r) => {
      forma("rect", { ...r, fill: "url(#spento)" }, svg);
      forma("rect", { ...r, fill: "url(#acceso)", class: "luce" }, svg);
    };
    // Aloni: la luce degli schermi accesi
    forma("ellipse", { cx: 45, cy: 48, rx: 72, ry: 48, fill: "url(#alone)", class: "luce alone" }, svg);
    forma("ellipse", { cx: 278, cy: 53, rx: 60, ry: 56, fill: "url(#alone)", class: "luce alone" }, svg);
    // PC
    forma("path", { d: "M39 68h12l2.5 12h-17z", fill: "#8073bd" }, svg);
    forma("rect", { x: 28, y: 79, width: 34, height: 3.6, rx: 1.8, fill: "url(#telaio)" }, svg);
    forma("rect", { x: 12, y: 24, width: 66, height: 46, rx: 6, fill: "url(#telaio)" }, svg);
    schermo({ x: 14.5, y: 26.5, width: 61, height: 41, rx: 4 });
    forma("path", { d: "M18.5 26.5h30l-22 41h-8a4 4 0 0 1-4-4v-33a4 4 0 0 1 4-4z", fill: "#fff", opacity: 0.1 }, svg);
    // iPhone
    forma("rect", { x: 259, y: 18, width: 38, height: 70, rx: 10, fill: "url(#telaio)" }, svg);
    schermo({ x: 261.2, y: 20.2, width: 33.6, height: 65.6, rx: 8 });
    forma("rect", { x: 272.5, y: 23.5, width: 11, height: 3.4, rx: 1.7, fill: "#0b0620" }, svg);
    forma("path", { d: "M269 20.2h14l-21.8 44v-36a8 8 0 0 1 7.8-8z", fill: "#fff", opacity: 0.1 }, svg);

    // Il cavo: guaina, anima e la luce che ci corre dentro
    this.#fili = ["guaina", "filo", "corrente"].map((classe) => forma("path", { class: classe }, svg));
    forma("circle", { cx: A.x - 3, cy: A.y, r: 4, class: "nodo" }, svg);
    forma("circle", { cx: B.x + 4, cy: B.y, r: 4, class: "nodo" }, svg);
    this.#perla = forma("g", { class: "perla" }, svg);
    forma("circle", { r: 20, fill: "url(#alone)" }, this.#perla);
    forma("circle", { r: 7, fill: "#fff" }, this.#perla);
    forma("circle", { r: 3.6, fill: "#ffb21f" }, this.#perla);
    this.#perla.style.display = "none";
    this.#disegna();
  }

  /** @param {"collegato"|"cerca"|"spento"} stato */
  stato(stato) {
    this.#svg.dataset.stato = stato;
    if (this.#meta === LENTA[stato]) return;
    this.#meta = LENTA[stato];
    this.#muovi();
  }

  /** Un colpetto alla corda, quando qualcosa parte o arriva. */
  pizzica() {
    this.#spinta += 5;
    this.#muovi();
  }

  /** @param {number|null} avanzamento da 0 a 1  @param {boolean} versoTelefono */
  perla(avanzamento, versoTelefono) {
    this.#perlaA = avanzamento === null ? null : versoTelefono ? avanzamento : 1 - avanzamento;
    this.#perla.style.display = this.#perlaA === null ? "none" : "";
    if (!this.#quadro) this.#disegna();
  }

  #muovi() {
    if (this.#fermo.matches) {
      this.#curva = this.#meta;
      this.#spinta = 0;
      return this.#disegna();
    }
    this.#quadro ||= requestAnimationFrame(() => this.#passo());
  }

  #passo() {
    this.#quadro = 0;
    this.#spinta = (this.#spinta + (this.#meta - this.#curva) * 0.16) * 0.86;
    this.#curva += this.#spinta;
    if (Math.abs(this.#spinta) < 0.04 && Math.abs(this.#meta - this.#curva) < 0.04) this.#curva = this.#meta;
    else this.#muovi();
    this.#disegna();
  }

  #disegna() {
    const cx = (A.x + B.x) / 2;
    const cy = A.y + this.#curva;
    for (const f of this.#fili) f.setAttribute("d", `M${A.x} ${A.y}Q${cx} ${cy.toFixed(2)} ${B.x} ${B.y}`);
    if (this.#perlaA === null) return;
    const t = this.#perlaA, u = 1 - t;
    const x = u * u * A.x + 2 * u * t * cx + t * t * B.x;
    const y = u * u * A.y + 2 * u * t * cy + t * t * B.y;
    this.#perla.setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)})`);
  }
}

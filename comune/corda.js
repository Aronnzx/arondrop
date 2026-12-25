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
  #corda;
  #perla;
  #curva = LENTA.spento;
  #meta = LENTA.spento;
  #spinta = 0;
  #quadro = 0;
  #perlaA = null; // posizione da 0 (PC) a 1 (iPhone)
  #fermo = matchMedia("(prefers-reduced-motion: reduce)");

  constructor(contenitore) {
    const svg = forma("svg", { viewBox: "0 0 320 104", class: "corda", "aria-hidden": "true" }, contenitore);
    // PC
    forma("rect", { x: 14, y: 26, width: 62, height: 42, rx: 5, class: "corpo" }, svg);
    forma("rect", { x: 20, y: 32, width: 50, height: 30, rx: 2, class: "schermo" }, svg);
    forma("path", { d: "M45 68v10M31 80h28", class: "tratto" }, svg);
    // iPhone
    forma("rect", { x: 260, y: 20, width: 36, height: 66, rx: 9, class: "corpo" }, svg);
    forma("rect", { x: 264, y: 24, width: 28, height: 58, rx: 6, class: "schermo" }, svg);
    forma("path", { d: "M274 77h8", class: "tratto sottile" }, svg);

    this.#corda = forma("path", { class: "filo" }, svg);
    forma("circle", { cx: A.x - 4, cy: A.y, r: 4.5, class: "nodo" }, svg);
    forma("circle", { cx: B.x + 4, cy: B.y, r: 4.5, class: "nodo" }, svg);
    this.#perla = forma("circle", { r: 8, class: "perla" }, svg);
    this.#perla.style.display = "none";
    this.#disegna();
  }

  /** @param {"collegato"|"cerca"|"spento"} stato */
  stato(stato) {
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
    this.#corda.setAttribute("d", `M${A.x} ${A.y}Q${cx} ${cy.toFixed(2)} ${B.x} ${B.y}`);
    if (this.#perlaA === null) return;
    const t = this.#perlaA, u = 1 - t;
    this.#perla.setAttribute("cx", (u * u * A.x + 2 * u * t * cx + t * t * B.x).toFixed(2));
    this.#perla.setAttribute("cy", (u * u * A.y + 2 * u * t * cy + t * t * B.y).toFixed(2));
  }
}

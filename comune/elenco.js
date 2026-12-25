import { estensione, link, mancano, misura, orario } from "./formati.js";

export function crea(tag, proprieta = {}, ...figli) {
  const el = Object.assign(document.createElement(tag), proprieta);
  el.append(...figli.filter((f) => f !== null && f !== undefined));
  return el;
}

/**
 * Disegna l'elenco di testi e file toccando solo ciò che cambia, così durante un trasferimento
 * lo scorrimento e la selezione del testo restano fermi.
 */
export class Elenco {
  #lista;
  #vuoto;
  #azioni;
  #righe = new Map();

  /**
   * @param {HTMLElement} lista
   * @param {HTMLElement} vuoto  mostrato quando non c'è niente
   * @param {{mittente: string, pulsanti: (voce) => {testo: string, fai: Function, primo?: boolean}[],
   *          immagine?: (voce) => string|null, togli: (id: string) => void}} azioni
   */
  constructor(lista, vuoto, azioni) {
    this.#lista = lista;
    this.#vuoto = vuoto;
    this.#azioni = azioni;
  }

  mostra(voci) {
    const presenti = new Set(voci.map((v) => v.id));
    for (const [id, riga] of this.#righe) {
      if (presenti.has(id)) continue;
      riga.el.remove();
      this.#righe.delete(id);
    }
    voci.forEach((v, i) => {
      const riga = this.#righe.get(v.id) ?? this.#nuova(v);
      this.#aggiorna(riga, v);
      if (this.#lista.children[i] !== riga.el) this.#lista.insertBefore(riga.el, this.#lista.children[i] ?? null);
    });
    this.#vuoto.hidden = voci.length > 0;
  }

  aggiorna(voce) {
    const riga = this.#righe.get(voce.id);
    if (riga) this.#aggiorna(riga, voce);
  }

  #nuova(v) {
    const titolo = crea("p", { className: v.genere === "testo" ? "voce-testo" : "voce-nome" });
    const dettagli = crea("p", { className: "voce-dettagli" });
    const barra = crea("progress", { max: 1, value: 0, hidden: true });
    barra.setAttribute("aria-label", "Avanzamento");
    const pulsanti = crea("div", { className: "voce-pulsanti" });
    const segno = v.genere === "file" ? crea("div", { className: "voce-segno" }) : null;
    const el = crea("li", { className: "voce" }, segno, crea("div", { className: "voce-corpo" }, titolo, dettagli, barra, pulsanti));
    titolo.textContent = v.genere === "testo" ? v.testo : v.nome;
    const riga = { el, segno, dettagli, barra, pulsanti, firma: "" };
    this.#righe.set(v.id, riga);
    return riga;
  }

  #dettagli(v) {
    const parti = [];
    if (v.stato === "corso" && v.misura) {
      parti.push(`${misura(v.byte)} di ${misura(v.misura)}`);
      if (v.velocita > 0) parti.push(`${misura(v.velocita)}/s`, `ancora ${mancano((v.misura - v.byte) / v.velocita)}`);
      return parti.join(", ");
    }
    const quando = orario(v.quando);
    const grande = v.genere === "file" ? `, ${misura(v.misura)}` : "";
    if (v.stato === "attesa") return v.verso === "su" ? `Parte appena c'è il collegamento${grande}` : `In pausa, riprende da solo${grande}`;
    if (v.stato === "annullato") return `Annullato${grande}`;
    if (v.stato === "errore") return v.nota ?? "Non riuscito";
    return `${v.verso === "su" ? "Inviato" : `Da ${this.#azioni.mittente}`}, ${quando}${grande}`;
  }

  #aggiorna(riga, v) {
    const dettagli = this.#dettagli(v);
    if (riga.dettagli.textContent !== dettagli) riga.dettagli.textContent = dettagli;
    const aperta = v.genere === "file" && (v.stato === "corso" || (v.stato === "attesa" && v.byte > 0));
    riga.barra.hidden = !aperta;
    if (aperta) riga.barra.value = v.misura ? v.byte / v.misura : 0;

    const pulsanti = this.#azioni.pulsanti(v);
    if (v.stato === "attesa" || v.stato === "corso") pulsanti.push({ testo: "Annulla", fai: () => this.#azioni.annulla(v.id) });
    else pulsanti.push({ testo: "Togli", fai: () => this.#azioni.togli(v.id) });
    const immagine = this.#azioni.immagine?.(v) ?? null;
    const firma = [v.stato, immagine, ...pulsanti.map((p) => p.testo)].join("|");
    if (riga.firma === firma) return;
    riga.firma = firma;
    riga.el.dataset.stato = v.stato;
    riga.el.dataset.verso = v.verso;

    riga.pulsanti.replaceChildren(
      ...pulsanti.map((p) => {
        const b = crea("button", { type: "button", textContent: p.testo, className: p.primo ? "primo" : "" });
        b.addEventListener("click", () => p.fai(b));
        return b;
      })
    );
    if (riga.segno) {
      if (immagine) riga.segno.replaceChildren(crea("img", { src: immagine, alt: "" }));
      else riga.segno.textContent = estensione(v.nome);
    }
  }
}

/** Pulsanti comuni a PC e iPhone per un testo. */
export function pulsantiTesto(voce, { copia, apri }) {
  const indirizzo = link(voce.testo);
  return [
    ...(indirizzo ? [{ testo: "Apri", primo: true, fai: () => apri(indirizzo) }] : []),
    { testo: "Copia", primo: !indirizzo, fai: (b) => copia(voce.testo, b) },
  ];
}

/** Scrive un esito sul pulsante per un attimo, poi rimette il testo di prima. */
export function esito(pulsante, testo) {
  const prima = (pulsante.dataset.prima ??= pulsante.textContent);
  pulsante.textContent = testo;
  clearTimeout(pulsante.timer);
  pulsante.timer = setTimeout(() => {
    pulsante.textContent = prima;
    delete pulsante.dataset.prima;
  }, 1500);
}

/** I trasferimenti in corso riassunti per la corda: avanzamento da 0 a 1 e direzione. */
export function inMovimento(voci) {
  const v = voci.find((x) => x.stato === "corso" && x.genere === "file");
  return v ? { avanzamento: v.misura ? v.byte / v.misura : 0, verso: v.verso } : null;
}

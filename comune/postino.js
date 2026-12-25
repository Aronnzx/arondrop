import { nuovoId } from "./cifra.js";
import { ClienteMqtt } from "./mqtt.js";
import { RELAY } from "./rete.js";

const RECENTI = 5000; // per quanti ms un messaggio viene ripetuto ai relay che si collegano dopo

/**
 * Recapita piccoli messaggi cifrati tra i due dispositivi passando da più relay insieme.
 * Ogni messaggio parte su tutti i relay collegati; chi riceve scarta le copie.
 *
 * Eventi: "messaggio" (detail: oggetto), "cambio" (relay collegati o persi).
 */
export class Postino extends EventTarget {
  #chiavi;
  #altro;
  #clienti;
  #visti = new Set();
  #recenti = [];
  #destinazione;

  /** @param {import("./cifra.js").Chiavi} chiavi  @param {"pc"|"tel"} io */
  constructor(chiavi, io) {
    super();
    this.#chiavi = chiavi;
    this.#altro = io === "pc" ? "tel" : "pc";
    const canale = (chi) => `arondrop/1/${chiavi.stanza}/${chi}`;
    this.#destinazione = canale(this.#altro);
    this.#clienti = RELAY.map(
      (indirizzo) =>
        new ClienteMqtt(indirizzo, {
          argomento: canale(io),
          alMessaggio: (pacco) => this.#arrivo(pacco, io),
          alCambio: (cliente) => this.#cambio(cliente),
        })
    );
  }

  get pronto() {
    return this.#clienti.some((c) => c.pronto);
  }

  async #arrivo(pacco, io) {
    const messaggio = await this.#chiavi.apri(pacco, io);
    if (!messaggio || typeof messaggio.m !== "string" || this.#visti.has(messaggio.m)) return;
    this.#visti.add(messaggio.m);
    if (this.#visti.size > 500) this.#visti.delete(this.#visti.values().next().value);
    this.dispatchEvent(new CustomEvent("messaggio", { detail: messaggio }));
  }

  #cambio(cliente) {
    if (cliente.pronto) {
      const limite = Date.now() - RECENTI;
      this.#recenti = this.#recenti.filter((r) => r.quando > limite);
      for (const r of this.#recenti) cliente.pubblica(this.#destinazione, r.pacco);
    }
    this.dispatchEvent(new Event("cambio"));
  }

  async invia(oggetto) {
    const pacco = await this.#chiavi.chiudi({ ...oggetto, m: nuovoId() }, this.#altro);
    const limite = Date.now() - RECENTI;
    this.#recenti = [...this.#recenti.filter((r) => r.quando > limite), { quando: Date.now(), pacco }];
    for (const c of this.#clienti) c.pubblica(this.#destinazione, pacco);
  }

  adesso() {
    for (const c of this.#clienti) c.adesso();
  }

  chiudi() {
    for (const c of this.#clienti) c.chiudi();
  }
}

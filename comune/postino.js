import { Chiavi, nuovoId } from "./cifra.js";
import { ClienteMqtt } from "./mqtt.js";
import { RELAY } from "./rete.js";

const RECENTI = 5000; // per quanti ms un messaggio viene ripetuto ai relay che si collegano dopo

/**
 * Recapita piccoli messaggi cifrati tra i due dispositivi passando da più relay insieme.
 * Ogni coppia di dispositivi ha la sua casella, con un canale e una chiave che nessun altro conosce.
 *
 * Evento: "cambio" (relay collegati o persi).
 */
export class Postino extends EventTarget {
  #clienti;
  #caselle = new Map(); // argomento ascoltato → Casella

  constructor() {
    super();
    this.#clienti = RELAY.map(
      (indirizzo) =>
        new ClienteMqtt(indirizzo, {
          alMessaggio: (argomento, pacco) => this.#caselle.get(argomento)?.arrivo(pacco),
          alCambio: (cliente) => {
            if (cliente.pronto) for (const c of this.#caselle.values()) c.ripeti(cliente);
            this.dispatchEvent(new Event("cambio"));
          },
        })
    );
  }

  get pronto() {
    return this.#clienti.some((c) => c.pronto);
  }

  /** @param {Uint8Array} segreto  @param {"pc"|"tel"} io */
  async casella(segreto, io) {
    const chiavi = await Chiavi.da(segreto);
    const casella = new Casella(chiavi, io, {
      pubblica: (argomento, pacco) => this.#clienti.forEach((c) => c.pubblica(argomento, pacco)),
      chiudi: (argomento) => {
        this.#caselle.delete(argomento);
        for (const c of this.#clienti) c.lascia(argomento);
      },
    });
    this.#caselle.set(casella.ascolto, casella);
    for (const c of this.#clienti) c.ascolta(casella.ascolto);
    return casella;
  }

  adesso() {
    for (const c of this.#clienti) c.adesso();
  }

  chiudi() {
    for (const c of this.#clienti) c.chiudi();
    this.#caselle.clear();
  }
}

/** Evento: "messaggio" (detail: oggetto). Le copie arrivate da più relay vengono scartate. */
class Casella extends EventTarget {
  #chiavi;
  #io;
  #altro;
  #rete;
  #destinazione;
  #visti = new Set();
  #recenti = [];
  #chiusa = false;

  constructor(chiavi, io, rete) {
    super();
    this.#chiavi = chiavi;
    this.#io = io;
    this.#altro = io === "pc" ? "tel" : "pc";
    this.#rete = rete;
    this.ascolto = `arondrop/2/${chiavi.stanza}/${io}`;
    this.#destinazione = `arondrop/2/${chiavi.stanza}/${this.#altro}`;
  }

  async arrivo(pacco) {
    const messaggio = await this.#chiavi.apri(pacco, this.#io);
    if (this.#chiusa || !messaggio || typeof messaggio.m !== "string" || this.#visti.has(messaggio.m)) return;
    this.#visti.add(messaggio.m);
    if (this.#visti.size > 500) this.#visti.delete(this.#visti.values().next().value);
    this.dispatchEvent(new CustomEvent("messaggio", { detail: messaggio }));
  }

  #sfoltisci() {
    const limite = Date.now() - RECENTI;
    this.#recenti = this.#recenti.filter((r) => r.quando > limite);
  }

  ripeti(cliente) {
    this.#sfoltisci();
    for (const r of this.#recenti) cliente.pubblica(this.#destinazione, r.pacco);
  }

  async invia(oggetto) {
    const pacco = await this.#chiavi.chiudi({ ...oggetto, m: nuovoId() }, this.#altro);
    if (this.#chiusa) return;
    this.#sfoltisci();
    this.#recenti.push({ quando: Date.now(), pacco });
    this.#rete.pubblica(this.#destinazione, pacco);
  }

  chiudi() {
    if (this.#chiusa) return;
    this.#chiusa = true;
    this.#rete.chiudi(this.ascolto);
  }
}

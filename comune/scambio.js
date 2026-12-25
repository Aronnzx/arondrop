import { nuovoId } from "./cifra.js";
import { nomeSicuro } from "./formati.js";

const CAPO = 12; // ogni pezzo inizia con: numero del file (4 byte) + posizione nel file (8 byte)
const BLOCCO = 1024 * 1024; // letto dal disco in una volta
const COLMO = 4 * 1024 * 1024; // oltre questo, il canale va lasciato svuotare
const BASSO = 1024 * 1024;
const FINESTRA = 32 * 1024 * 1024; // byte spediti ma non ancora confermati dall'altra parte
const CONFERMA = 1024 * 1024;
const TESTO_DIRETTO = 48_000; // un testo più lungo viaggia come file .txt
const TESTO_PONTE = 16_000; // quello che si può far passare dal relay

const peso = (testo) => new TextEncoder().encode(testo).length;

/** Fa aspettare una funzione finché una condizione diventa vera o l'operazione viene interrotta. */
class Cancello {
  #inAttesa = new Set();

  notifica() {
    for (const prova of [...this.#inAttesa]) prova();
  }

  attendi(condizione, segnale) {
    return new Promise((passa, ferma) => {
      const fine = () => {
        this.#inAttesa.delete(prova);
        segnale.removeEventListener("abort", prova);
      };
      const prova = () => {
        if (segnale.aborted) {
          fine();
          ferma(segnale.reason);
        } else if (condizione()) {
          fine();
          passa();
        }
      };
      this.#inAttesa.add(prova);
      segnale.addEventListener("abort", prova);
      prova();
    });
  }
}

/**
 * @typedef {object} Voce  Un testo o un file, inviato o ricevuto.
 * @property {string} id
 * @property {"su"|"giu"} verso        "su" se parte da questo dispositivo
 * @property {"testo"|"file"} genere
 * @property {"attesa"|"corso"|"fatto"|"annullato"|"errore"} stato
 * @property {number} quando
 * @property {string} [testo]
 * @property {string} [nome]
 * @property {string} [tipo]
 * @property {number} [misura]
 * @property {number} [byte]           quanti byte sono arrivati a destinazione
 * @property {number} [velocita]       byte al secondo
 * @property {string} [nota]           spiegazione di un errore
 */

/**
 * Coda di testi e file nei due sensi, sopra a un Collegamento.
 *
 * - Un file per volta in ogni direzione; i testi non aspettano i file.
 * - Se la connessione cade, il file riparte dal punto in cui chi riceve era arrivato.
 * - Se la connessione diretta non si apre, i testi brevi passano cifrati dal relay.
 *
 * Eventi: "voce" (detail: {voce, cosa}), "arrivato" (detail: voce).
 */
export class Scambio extends EventTarget {
  #collegamento;
  #postino;
  #consegna;
  /** @type {Map<string, Voce>} */
  #voci = new Map();
  #file = new Map(); // id → File da spedire
  #arrivi = new Map(); // id → file in arrivo, anche se la connessione è caduta
  #numeri = new Map(); // numero usato nei pezzi → id, valido per la sessione
  #contatore = 0;
  #spedizione = null;
  #occupato = false;
  #ponte = 0;

  /** @param {{collegamento, postino, consegna: (voce: Voce, contenuto: Blob) => Promise<void>}} opzioni */
  constructor({ collegamento, postino, consegna }) {
    super();
    this.#collegamento = collegamento;
    this.#postino = postino;
    this.#consegna = consegna;
    collegamento.addEventListener("aperto", () => this.#aperto());
    collegamento.addEventListener("chiuso", () => this.#chiuso());
    collegamento.addEventListener("messaggio", (e) => this.#messaggio(e.detail));
    collegamento.addEventListener("pezzo", (e) => this.#pezzo(e.detail));
    postino.addEventListener("messaggio", (e) => this.#posta(e.detail));
  }

  // ---------- Elenco ----------

  get voci() {
    return [...this.#voci.values()].sort((a, b) => b.quando - a.quando);
  }

  voce(id) {
    return this.#voci.get(id);
  }

  /** Rimette in elenco le voci salvate; i testi non ancora arrivati ripartono da soli. */
  ripristina(voci) {
    for (const v of voci) {
      if (this.#voci.has(v.id)) continue;
      if (v.genere === "file" && (v.stato === "attesa" || v.stato === "corso")) {
        v.stato = "errore";
        v.nota = "Interrotto: invialo di nuovo";
      }
      this.#voci.set(v.id, v);
      this.#avvisa(v, "nuova");
    }
    this.#testi();
    this.#presto();
  }

  /** Aggiunge un testo già ricevuto per altra via (la notifica push dell'iPhone). */
  registra(voce) {
    if (this.#voci.has(voce.id)) return;
    this.#voci.set(voce.id, voce);
    this.#avvisa(voce, "nuova");
  }

  #avvisa(voce, cosa) {
    this.dispatchEvent(new CustomEvent("voce", { detail: { voce, cosa } }));
  }

  #stato(voce, stato, nota) {
    voce.stato = stato;
    voce.nota = nota;
    voce.velocita = 0;
    this.#avvisa(voce, "stato");
  }

  /** Segna come non riuscito un file già ricevuto ma che non si è potuto salvare. */
  fallita(id, nota) {
    const voce = this.#voci.get(id);
    if (voce) this.#stato(voce, "errore", nota);
  }

  togli(id) {
    const voce = this.#voci.get(id);
    if (!voce) return;
    if (voce.stato === "attesa" || voce.stato === "corso") this.annulla(id);
    this.#voci.delete(id);
    this.#avvisa(voce, "tolta");
  }

  // ---------- Invio ----------

  inviaTesto(testo) {
    if (!testo.trim()) return null;
    if (peso(testo) > TESTO_DIRETTO) return this.inviaFile(new File([testo], "Testo.txt", { type: "text/plain" }));
    const voce = { id: nuovoId(), verso: "su", genere: "testo", stato: "attesa", quando: Date.now(), testo };
    this.#voci.set(voce.id, voce);
    this.#avvisa(voce, "nuova");
    this.#testi();
    this.#presto();
    return voce;
  }

  inviaFile(file) {
    const voce = {
      id: nuovoId(),
      verso: "su",
      genere: "file",
      stato: "attesa",
      // Più file scelti insieme restano nell'ordine in cui sono stati scelti.
      quando: Math.max(Date.now(), ...[...this.#voci.values()].map((v) => v.quando + 1)),
      nome: nomeSicuro(file.name),
      tipo: file.type || "application/octet-stream",
      misura: file.size,
      byte: 0,
    };
    this.#file.set(voce.id, file);
    this.#voci.set(voce.id, voce);
    this.#avvisa(voce, "nuova");
    this.#pompa();
    return voce;
  }

  annulla(id) {
    const voce = this.#voci.get(id);
    if (!voce || (voce.stato !== "attesa" && voce.stato !== "corso")) return;
    this.#file.delete(id);
    this.#arrivi.delete(id);
    this.#stato(voce, "annullato");
    this.#collegamento.invia({ t: "annulla", id });
    if (this.#spedizione?.id === id) this.#spedizione.ferma.abort("annullato");
  }

  get #testiFermi() {
    return this.voci.filter((v) => v.genere === "testo" && v.verso === "su" && v.stato === "attesa").reverse();
  }

  #testi() {
    for (const v of this.#testiFermi) if (!this.#collegamento.invia({ t: "testo", id: v.id, testo: v.testo })) return;
  }

  /** Se entro poco non c'è una connessione diretta, i testi passano dal relay. */
  #presto(attesa = 3000) {
    clearTimeout(this.#ponte);
    this.#ponte = setTimeout(() => {
      if (this.#collegamento.dati || !this.#postino.pronto) return;
      for (const v of this.#testiFermi)
        if (peso(v.testo) <= TESTO_PONTE) this.#postino.invia({ tipo: "testo", id: v.id, testo: v.testo });
    }, attesa);
  }

  async #pompa() {
    if (this.#occupato) return;
    this.#occupato = true;
    const prossima = () =>
      this.#collegamento.dati && this.voci.findLast((v) => v.verso === "su" && v.genere === "file" && v.stato === "attesa");
    for (let v; (v = prossima()); ) await this.#spedisci(v);
    this.#occupato = false;
  }

  /** @param {Voce} voce */
  async #spedisci(voce) {
    const file = this.#file.get(voce.id);
    const { dati, pezzoMassimo } = this.#collegamento;
    const cancello = new Cancello();
    const s = { id: voce.id, da: null, confermati: 0, fatto: false, cancello, ferma: new AbortController() };
    const segnale = s.ferma.signal;
    const n = ++this.#contatore;
    const sveglia = () => cancello.notifica();
    this.#spedizione = s;
    dati.bufferedAmountLowThreshold = BASSO;
    dati.addEventListener("bufferedamountlow", sveglia);
    try {
      this.#stato(voce, "corso");
      const { id, nome, tipo, misura } = voce;
      this.#collegamento.invia({ t: "file", id, n, nome, tipo, misura });
      await cancello.attendi(() => s.da !== null || s.fatto, segnale);

      const carico = pezzoMassimo - CAPO;
      for (let qui = s.da; !s.fatto && qui < misura; ) {
        const blocco = new Uint8Array(await file.slice(qui, qui + BLOCCO).arrayBuffer());
        if (!blocco.length) throw new DOMException("Il file è cambiato", "NotReadableError");
        for (let i = 0; i < blocco.length; i += carico) {
          await cancello.attendi(() => dati.bufferedAmount < COLMO && qui - s.confermati < FINESTRA, segnale);
          const parte = blocco.subarray(i, i + carico);
          const pezzo = new Uint8Array(CAPO + parte.length);
          const capo = new DataView(pezzo.buffer);
          capo.setUint32(0, n);
          capo.setFloat64(4, qui);
          pezzo.set(parte, CAPO);
          dati.send(pezzo);
          qui += parte.length;
        }
      }
      await cancello.attendi(() => s.fatto, segnale);
      voce.byte = misura;
      this.#file.delete(voce.id);
      this.#stato(voce, "fatto");
    } catch (errore) {
      if (voce.stato !== "corso") return; // già annullato
      if (errore?.name === "NotReadableError" || errore?.name === "NotFoundError") {
        this.#file.delete(voce.id);
        this.#stato(voce, "errore", "Il file è stato spostato o modificato");
        this.#collegamento.invia({ t: "annulla", id: voce.id });
      } else {
        this.#stato(voce, "attesa"); // connessione caduta: riparte da dov'era
      }
    } finally {
      dati.removeEventListener("bufferedamountlow", sveglia);
      if (this.#spedizione === s) this.#spedizione = null;
    }
  }

  // ---------- Connessione ----------

  #aperto() {
    this.#numeri.clear();
    this.#testi();
    this.#pompa();
  }

  #chiuso() {
    this.#spedizione?.ferma.abort("chiuso");
    for (const a of this.#arrivi.values()) if (a.voce.stato === "corso") this.#stato(a.voce, "attesa");
  }

  #posta(m) {
    if (m.tipo === "testo") {
      if (this.#testoArrivato(m)) this.#postino.invia({ tipo: "ok", id: m.id });
    } else if (m.tipo === "ok") {
      this.#testoConfermato(m.id);
    } else if (this.#testiFermi.length) {
      this.#presto(5000); // l'altro dispositivo è sveglio: se il diretto non parte, si passa dal relay
    }
  }

  #messaggio(m) {
    const s = this.#spedizione?.id === m.id ? this.#spedizione : null;
    switch (m.t) {
      case "testo":
        if (this.#testoArrivato(m)) this.#collegamento.invia({ t: "ok", id: m.id });
        break;
      case "ok":
        this.#testoConfermato(m.id);
        break;
      case "file":
        this.#offerta(m);
        break;
      case "da":
        if (!s || !(m.byte >= 0)) break;
        s.da = s.confermati = m.byte;
        s.cancello.notifica();
        break;
      case "avanti":
        if (!s || !(m.byte > s.confermati)) break;
        s.confermati = m.byte;
        this.#avanza(this.#voci.get(m.id), m.byte);
        s.cancello.notifica();
        break;
      case "fatto":
        if (!s) break;
        s.fatto = true;
        s.cancello.notifica();
        break;
      case "annulla":
        this.#annullatoDaLontano(m.id);
        break;
    }
  }

  #annullatoDaLontano(id) {
    const voce = this.#voci.get(id);
    if (!voce || (voce.stato !== "attesa" && voce.stato !== "corso")) return;
    this.#file.delete(id);
    this.#arrivi.delete(id);
    this.#stato(voce, "annullato");
    if (this.#spedizione?.id === id) this.#spedizione.ferma.abort("annullato");
  }

  /** @returns {boolean} true se il testo è valido, quindi va confermato (anche se era già arrivato) */
  #testoArrivato({ id, testo }) {
    if (typeof id !== "string" || typeof testo !== "string") return false;
    if (!this.#voci.has(id)) {
      const voce = { id, verso: "giu", genere: "testo", stato: "fatto", quando: Date.now(), testo };
      this.#voci.set(id, voce);
      this.#avvisa(voce, "nuova");
      this.dispatchEvent(new CustomEvent("arrivato", { detail: voce }));
    }
    return true;
  }

  #testoConfermato(id) {
    const voce = this.#voci.get(id);
    if (voce?.stato === "attesa") this.#stato(voce, "fatto");
  }

  // ---------- Ricezione dei file ----------

  #offerta(m) {
    if (typeof m.id !== "string" || !Number.isSafeInteger(m.misura) || m.misura < 0) return;
    let voce = this.#voci.get(m.id);
    if (voce?.stato === "fatto") return this.#collegamento.invia({ t: "fatto", id: m.id });
    if (voce?.stato === "annullato") return this.#collegamento.invia({ t: "annulla", id: m.id });

    let a = this.#arrivi.get(m.id);
    if (!a) {
      const nuova = !voce;
      voce = {
        id: m.id,
        verso: "giu",
        genere: "file",
        stato: "corso",
        quando: nuova ? Date.now() : voce.quando,
        nome: nomeSicuro(m.nome),
        tipo: /^[\w.+-]+\/[\w.+-]+$/.test(m.tipo) ? m.tipo : "application/octet-stream",
        misura: m.misura,
        byte: 0,
      };
      a = { voce, byte: 0, confermati: 0, pezzi: [], sciolti: 0, parti: [] };
      this.#arrivi.set(m.id, a);
      this.#voci.set(m.id, voce);
      this.#avvisa(voce, nuova ? "nuova" : "stato");
    } else {
      this.#stato(voce, "corso");
    }
    this.#numeri.set(m.n, m.id);
    this.#collegamento.invia({ t: "da", id: m.id, byte: a.byte });
    if (a.byte === m.misura) this.#completo(a);
  }

  #pezzo(dati) {
    if (dati.byteLength <= CAPO) return;
    const capo = new DataView(dati);
    const a = this.#arrivi.get(this.#numeri.get(capo.getUint32(0)));
    const corpo = new Uint8Array(dati, CAPO);
    // Solo il pezzo che continua esattamente da qui: niente buchi e niente doppioni.
    if (!a || capo.getFloat64(4) !== a.byte || a.byte + corpo.length > a.voce.misura) return;

    a.pezzi.push(corpo);
    a.sciolti += corpo.length;
    a.byte += corpo.length;
    if (a.sciolti >= 8 * BLOCCO) this.#compatta(a);
    if (a.byte - a.confermati >= CONFERMA && a.byte < a.voce.misura) {
      a.confermati = a.byte;
      this.#collegamento.invia({ t: "avanti", id: a.voce.id, byte: a.byte });
      this.#avanza(a.voce, a.byte);
    }
    if (a.byte === a.voce.misura) this.#completo(a);
  }

  /** Passa i pezzi al browser come Blob: può tenerli su disco e la memoria della pagina si libera. */
  #compatta(a) {
    if (a.pezzi.length) a.parti.push(new Blob(a.pezzi));
    a.pezzi = [];
    a.sciolti = 0;
  }

  async #completo(a) {
    if (a.finito) return;
    a.finito = true;
    this.#compatta(a);
    const { voce } = a;
    voce.byte = voce.misura;
    try {
      await this.#consegna(voce, new Blob(a.parti, { type: voce.tipo }));
    } catch {
      this.#arrivi.delete(voce.id);
      this.#stato(voce, "errore", "Non c'è spazio per salvarlo");
      this.#collegamento.invia({ t: "annulla", id: voce.id });
      return;
    }
    if (!this.#arrivi.delete(voce.id)) return; // annullato mentre veniva salvato
    this.#stato(voce, "fatto");
    this.#collegamento.invia({ t: "fatto", id: voce.id });
    this.dispatchEvent(new CustomEvent("arrivato", { detail: voce }));
  }

  /** Aggiorna avanzamento e velocità, mediata sugli ultimi secondi. */
  #avanza(voce, byte) {
    const ora = performance.now();
    const m = (voce.misure ??= []);
    if (m.length && byte < m.at(-1).byte) m.length = 0;
    m.push({ ora, byte });
    while (m.length > 2 && ora - m[0].ora > 3000) m.shift();
    const tempo = ora - m[0].ora;
    voce.velocita = tempo > 250 ? ((byte - m[0].byte) / tempo) * 1000 : (voce.velocita ?? 0);
    voce.byte = byte;
    this.#avvisa(voce, "avanza");
  }
}

/** Copia di una voce senza i dati di lavoro, adatta a essere salvata o spedita al pannello. */
export function pulita({ misure, ...voce }) {
  return voce;
}

import { impronta, nuovoId } from "./cifra.js";
import { improntaDtls, Stretta } from "./fiducia.js";
import { ICE } from "./rete.js";

const PAZIENZA_RISPOSTA = 6000;
const PAZIENZA_APERTURA = 12_000;
const PAZIENZA_STRETTA = 10_000;
const PAZIENZA_CONFERMA = 180_000; // tempo per confermare un dispositivo nuovo sul PC
const RACCOLTA = 1200; // attesa massima per gli indirizzi di rete prima di spedire l'offerta
const BATTITO = 5000;
const SILENZIO = 16_000;
const ATTESE = [800, 1500, 3000, 6000, 10_000, 15_000];

/** Aspetta che il browser trovi i propri indirizzi di rete, senza superare il tempo dato. */
function raccolta(pc, tempo) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((fine) => {
    const chiudi = () => {
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", prova);
      fine();
    };
    const prova = () => pc.iceGatheringState === "complete" && chiudi();
    const timer = setTimeout(chiudi, tempo);
    pc.addEventListener("icegatheringstatechange", prova);
  });
}

/**
 * @typedef {object} Via  Una strada per trovarsi, cioè una casella sul relay.
 * @property {object} casella
 * @property {string|null} pubblica  chiave del dispositivo già approvato; null durante un abbinamento
 * @property {string|null} attesa    impronta della chiave che l'altro deve avere
 */

/**
 * Tiene in piedi la connessione diretta (WebRTC) tra PC e iPhone, solo tra dispositivi approvati.
 *
 * È sempre l'iPhone a chiamare, perché è lui che va e viene; il PC resta in ascolto e risponde.
 * Aperti i canali c'è la stretta di mano (fiducia.js): finché non è riuscita, e finché un dispositivo
 * nuovo non è stato confermato sul PC, ogni altro messaggio viene buttato.
 * Una nuova chiamata prende il posto della precedente solo quando è davvero aperta, così un
 * tentativo andato male non interrompe un trasferimento in corso.
 *
 * Eventi: "stato", "aperto", "chiuso", "ciao", "messaggio", "pezzo", "posta", "richiesta",
 * "rifiutato", "tolto".
 */
export class Collegamento extends EventTarget {
  #io;
  #postino;
  #identita;
  #saluto;
  #alBenvenuto;
  #chi = nuovoId();
  /** @type {Set<Via>} */
  #vie = new Set();
  #attiva = null; // sessione aperta e in uso
  #nuova = null; // sessione che si sta aprendo
  #sospesa = null; // PC: dispositivo nuovo che aspetta la conferma
  #timer = 0;
  #battito = 0;
  #tentativi = 0;
  #spento = false;

  /** @type {"cerca"|"conferma"|"collegato"|"altrove"} */
  stato = "cerca";
  /** Perché non è collegato: "relay" | "assente" | "rete" | "falso" | "" */
  motivo = "";
  /** Il numero da confrontare, quando lo stato è "conferma". */
  numero = null;
  /** Quello che l'altro dispositivo dice di sé quando si collega. */
  altro = null;

  /**
   * @param {object} o
   * @param {(esito) => Promise<void>} [o.alBenvenuto]  iPhone: il PC ha confermato, va ricordato
   */
  constructor({ io, postino, identita, saluto, alBenvenuto }) {
    super();
    this.#io = io;
    this.#postino = postino;
    this.#identita = identita;
    this.#saluto = saluto;
    this.#alBenvenuto = alBenvenuto;
    postino.addEventListener("cambio", () => this.#relay());
    this.#battito = setInterval(() => this.#controlla(), BATTITO);
    this.#relay();
  }

  // ---------- Vie ----------

  /** @param {Via} via */
  aggiungi(via) {
    this.#vie.add(via);
    via.casella.addEventListener("messaggio", (e) => this.#posta(e.detail, via));
    if (this.#io === "tel") this.#relay();
    else if (via.pubblica) via.casella.invia({ tipo: "sveglia" });
    return via;
  }

  /** Smette di ascoltare. Se da lì era entrato qualcuno che non è più ammesso, lo chiude fuori. */
  togli(via, { caccia = false } = {}) {
    if (!this.#vie.delete(via)) return;
    if (caccia) {
      for (const s of [this.#attiva, this.#nuova, this.#sospesa]) {
        if (!s || (s.via !== via && s.esito?.altra !== via.pubblica)) continue;
        this.#spedisci(s, { t: "tolto" });
        setTimeout(() => this.#persa(s), 200); // il tempo di far partire il messaggio
      }
    }
    via.casella.chiudi();
  }

  get #fidate() {
    return [...this.#vie].filter((v) => v.pubblica);
  }

  #sveglia() {
    for (const v of this.#fidate) v.casella.invia({ tipo: "sveglia" });
  }

  // ---------- Stato ----------

  #cambia(stato, motivo = "") {
    if (this.stato === stato && this.motivo === motivo) return;
    this.stato = stato;
    this.motivo = motivo;
    this.dispatchEvent(new Event("stato"));
  }

  #emetti(tipo, detail) {
    this.dispatchEvent(new CustomEvent(tipo, { detail }));
  }

  #relay() {
    if (this.#spento || this.stato !== "cerca") return;
    if (!this.#postino.pronto) return this.#cambia("cerca", this.motivo || "relay");
    if (this.motivo === "relay") this.#cambia("cerca");
    if (this.#io === "pc") this.#sveglia();
    else if (!this.#nuova) this.chiama();
  }

  // ---------- Sessioni ----------

  #sessione(id, chi, via) {
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const s = {
      id,
      chi, // la pagina che ha chiamato: serve a distinguere una riconnessione da un'altra finestra
      via,
      pc,
      controllo: null,
      dati: null,
      stretta: null,
      esito: null, // chi è l'altro, a stretta di mano riuscita
      aperta: false, // approvato: solo da qui in poi passano testi e file
      chiusa: false,
      partita: false, // l'offerta o la risposta è stata spedita
      remota: false, // è arrivata la risposta
      in: [], // indirizzi dell'altro in attesa di poter essere usati
      out: [], // indirizzi miei trovati prima che il messaggio partisse
      fila: null, // i messaggi si trattano uno alla volta, nell'ordine di arrivo
      parti: null, // sblocca la fila quando entrambi i canali sono aperti
      scadenza: 0,
      ultimo: Date.now(),
      sospetto: 0,
    };
    s.fila = new Promise((ok) => (s.parti = ok));
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate) return;
      if (s.partita) via.casella.invia({ tipo: "indirizzo", s: id, c: candidate.toJSON() });
      else s.out.push(candidate);
    };
    pc.onconnectionstatechange = () => pc.connectionState === "failed" && this.#persa(s);
    return s;
  }

  #scade(s, tempo, motivo) {
    clearTimeout(s.scadenza);
    s.scadenza = tempo ? setTimeout(() => this.#persa(s, motivo), tempo) : 0;
  }

  /**
   * Ogni canale si ascolta appena esiste, anche se l'altro non c'è ancora: il primo messaggio può
   * arrivare tra uno e l'altro, e senza ascoltatore il browser lo butterebbe.
   */
  #canali(s, canale) {
    const prova = () => {
      if (s.stretta || s.chiusa || s.controllo?.readyState !== "open" || s.dati?.readyState !== "open") return;
      this.#stringi(s);
      s.parti();
    };
    canale.onopen = prova;
    canale.onclose = () => this.#persa(s);
    if (canale === s.controllo) {
      canale.onmessage = ({ data }) => {
        s.ultimo = Date.now();
        s.fila = s.fila.then(() => this.#tratta(s, JSON.parse(data))).catch(() => !s.aperta && this.#persa(s, "falso"));
      };
    } else {
      canale.binaryType = "arraybuffer";
      canale.onmessage = ({ data }) => {
        s.ultimo = Date.now();
        if (s === this.#attiva && data instanceof ArrayBuffer) this.#emetti("pezzo", data);
      };
    }
    prova();
  }

  // ---------- Stretta di mano ----------

  #stringi(s) {
    this.#scade(s, PAZIENZA_STRETTA, "rete");
    const mia = improntaDtls(s.pc.localDescription.sdp);
    const sua = improntaDtls(s.pc.remoteDescription.sdp);
    s.stretta = new Stretta({
      io: this.#io,
      identita: this.#identita,
      manda: (m) => this.#spedisci(s, m),
      dtls: this.#io === "tel" ? { tel: mia, pc: sua } : { tel: sua, pc: mia },
      attesa: s.via.attesa,
    });
    if (this.#io === "tel") s.stretta.inizia();
  }

  async #tratta(s, m) {
    if (s.chiusa || !m || typeof m !== "object") return;
    if (m.t === "ping") return this.#spedisci(s, { t: "pong" });
    if (m.t === "pong") return;
    if (s.aperta) return this.#messaggio(s, m);

    // Da qui in giù l'altro non è ancora ammesso: valgono solo i messaggi della stretta di mano.
    if (!s.esito) {
      const esito = await s.stretta.ricevi(m);
      if (!esito || s.chiusa) return;
      s.esito = esito;
      return this.#io === "pc" ? this.#presentato(s) : this.#attendi(s);
    }
    if (this.#io !== "tel") return;
    if (m.t === "benvenuto") {
      await this.#alBenvenuto(s.esito, s.via);
      if (!s.chiusa) this.#apri(s);
    } else if (m.t === "rifiutato") {
      this.#smonta(s);
      this.#nuova = null;
      this.#cambia("cerca", "");
      this.#emetti("rifiutato");
    }
  }

  /** PC: la stretta è riuscita. Un dispositivo approvato entra, uno nuovo aspetta la conferma. */
  #presentato(s) {
    if (s.via.pubblica) {
      if (s.esito.altra !== s.via.pubblica) return this.#persa(s);
      return this.#apri(s);
    }
    if (this.#nuova === s) this.#nuova = null;
    if (this.#sospesa) return this.#smonta(s);
    this.#sospesa = s;
    clearTimeout(s.scadenza);
    s.scadenza = setTimeout(() => this.rifiuta(s.id), PAZIENZA_CONFERMA);
    this.#emetti("richiesta");
  }

  /** iPhone: il PC è quello giusto. Se è la prima volta, sul PC va confermato il numero. */
  #attendi(s) {
    if (s.via.pubblica) return; // già approvato: il benvenuto arriva subito
    this.#scade(s, PAZIENZA_CONFERMA + 5000, "");
    this.numero = s.esito.numero;
    this.#cambia("conferma");
  }

  /** PC: il dispositivo nuovo in attesa di conferma, oppure null. */
  get richiesta() {
    return this.#sospesa ? { id: this.#sospesa.id, numero: this.#sospesa.esito.numero } : null;
  }

  /** @param {string} id  la richiesta che si aveva davanti: se intanto è cambiata, non si approva nulla */
  async approva(id, ricorda) {
    const s = this.#sospesa;
    if (!s || s.id !== id) return;
    this.#sospesa = null;
    clearTimeout(s.scadenza);
    await ricorda(s.esito);
    if (!s.chiusa) this.#apri(s);
  }

  rifiuta(id) {
    const s = this.#sospesa;
    if (!s || s.id !== id) return;
    this.#sospesa = null;
    this.#spedisci(s, { t: "rifiutato" });
    setTimeout(() => this.#smonta(s), 300);
    this.#emetti("richiesta");
  }

  // ---------- Vita di una sessione ----------

  #apri(s) {
    s.aperta = true;
    clearTimeout(s.scadenza);
    clearTimeout(this.#timer);
    this.#tentativi = 0;
    this.numero = null;
    const vecchia = this.#attiva;
    if (this.#nuova === s) this.#nuova = null;
    this.#attiva = s;
    if (vecchia) {
      if (vecchia.chi !== s.chi) this.#spedisci(vecchia, { t: "sostituito" });
      this.#emetti("chiuso");
      setTimeout(() => this.#smonta(vecchia), 300);
    }
    if (this.#io === "pc") this.#spedisci(s, { t: "benvenuto" });
    this.#spedisci(s, { t: "ciao", ...this.#saluto() });
    this.#cambia("collegato");
    this.#emetti("aperto");
  }

  #smonta(s) {
    if (!s || s.chiusa) return;
    s.chiusa = true;
    clearTimeout(s.scadenza);
    s.pc.onicecandidate = s.pc.onconnectionstatechange = s.pc.ondatachannel = null;
    for (const c of [s.controllo, s.dati]) if (c) c.onopen = c.onclose = c.onmessage = null;
    s.pc.close();
  }

  #persa(s, motivo = "rete") {
    if (s.chiusa) return;
    this.#smonta(s);
    if (this.#sospesa === s) {
      this.#sospesa = null;
      return this.#emetti("richiesta");
    }
    if (this.#nuova === s) {
      this.#nuova = null;
      if (this.#io === "tel") {
        this.numero = null;
        if (this.stato === "conferma") this.#cambia("cerca", "");
        this.#riprova(motivo);
      } else if (this.stato === "cerca" && motivo === "rete") {
        this.#cambia("cerca", "rete");
      }
      return;
    }
    if (this.#attiva !== s) return;
    this.#attiva = null;
    this.#emetti("chiuso");
    if (this.#spento || this.stato === "altrove") return;
    this.#cambia("cerca", this.#postino.pronto ? "" : "relay");
    if (this.#io === "tel") this.#riprova("");
    else this.#sveglia();
  }

  // ---------- iPhone: chiama ----------

  #riprova(motivo) {
    if (this.#spento || this.stato !== "cerca") return;
    this.#cambia("cerca", this.#postino.pronto ? motivo : "relay");
    clearTimeout(this.#timer);
    const attesa = ATTESE[Math.min(this.#tentativi++, ATTESE.length - 1)];
    this.#timer = setTimeout(() => this.chiama(), attesa);
  }

  async chiama() {
    const [via] = this.#vie;
    if (this.#io !== "tel" || this.#spento || !via) return;
    clearTimeout(this.#timer);
    this.#smonta(this.#nuova);
    this.#nuova = null;
    if (!this.#postino.pronto) {
      this.#cambia("cerca", "relay");
      return this.#postino.adesso();
    }
    if (this.stato === "altrove") this.#cambia("cerca");

    try {
      await this.#offri(via);
    } catch {
      // Il browser non permette WebRTC, o lo ha interrotto: si riprova, e intanto i testi passano dal relay.
      if (this.#nuova) this.#persa(this.#nuova, "rete");
      else this.#riprova("rete");
    }
  }

  async #offri(via) {
    const s = (this.#nuova = this.#sessione(nuovoId(), this.#chi, via));
    s.controllo = s.pc.createDataChannel("controllo");
    s.dati = s.pc.createDataChannel("dati");
    this.#canali(s, s.controllo);
    this.#canali(s, s.dati);
    await s.pc.setLocalDescription();
    await raccolta(s.pc, RACCOLTA);
    if (s.chiusa) return;
    await this.#manda(s, "offerta");
    if (!s.remota) this.#scade(s, PAZIENZA_RISPOSTA, "assente");
  }

  async #manda(s, tipo) {
    const messaggio = (s.offerta = { tipo, s: s.id, chi: this.#chi, sdp: s.pc.localDescription.sdp });
    await s.via.casella.invia(messaggio);
    s.partita = true;
    for (const c of s.out) if (!messaggio.sdp.includes(c.candidate)) s.via.casella.invia({ tipo: "indirizzo", s: s.id, c: c.toJSON() });
    s.out = [];
  }

  // ---------- Messaggi dal relay ----------

  async #posta(m, via) {
    if (this.#spento || !this.#vie.has(via)) return;
    if (via.pubblica) this.#emetti("posta", m); // testi e conferme: solo da dispositivi approvati
    try {
      if (m.tipo === "sveglia" && this.#io === "tel") {
        const s = this.#nuova;
        // Il PC si è appena acceso: se l'offerta era già partita potrebbe non averla vista.
        if (s?.partita && !s.remota) await via.casella.invia(s.offerta);
        else if (!s && this.stato === "cerca") {
          this.#tentativi = 0;
          this.chiama();
        } else if (this.stato === "collegato") this.verifica(); // per il PC è caduta: controllo se è vero
      } else if (m.tipo === "offerta" && this.#io === "pc") {
        await this.#accogli(m, via);
      } else if (m.tipo === "risposta" && this.#io === "tel") {
        const s = this.#nuova;
        if (!s || s.id !== m.s || s.remota) return;
        s.remota = true;
        this.#scade(s, PAZIENZA_APERTURA, "rete");
        await s.pc.setRemoteDescription({ type: "answer", sdp: m.sdp });
        this.#indirizzi(s);
      } else if (m.tipo === "indirizzo") {
        const s = [this.#nuova, this.#sospesa, this.#attiva].find((x) => x?.id === m.s && x.via === via);
        if (!s) return;
        s.in.push(m.c);
        if (s.pc.remoteDescription) this.#indirizzi(s);
      }
    } catch {
      // Un messaggio illeggibile non deve fermare i tentativi successivi.
    }
  }

  #indirizzi(s) {
    for (const c of s.in.splice(0)) s.pc.addIceCandidate(c).catch(() => {});
  }

  /** PC: risponde alla chiamata dell'iPhone. */
  async #accogli(m, via) {
    if ([this.#nuova, this.#sospesa, this.#attiva].some((x) => x?.id === m.s)) return;
    // Chi è in abbinamento non può disturbare un dispositivo approvato né una richiesta già sullo schermo.
    if (!via.pubblica && (this.#sospesa || this.#nuova?.via.pubblica)) return;
    this.#smonta(this.#nuova);
    const s = (this.#nuova = this.#sessione(m.s, m.chi, via));
    s.pc.ondatachannel = ({ channel }) => {
      if (!["controllo", "dati"].includes(channel.label) || s[channel.label]) return;
      s[channel.label] = channel;
      this.#canali(s, channel);
    };
    this.#scade(s, PAZIENZA_APERTURA, "rete");
    await s.pc.setRemoteDescription({ type: "offer", sdp: m.sdp });
    this.#indirizzi(s);
    await s.pc.setLocalDescription();
    await raccolta(s.pc, RACCOLTA);
    if (s.chiusa) return;
    await this.#manda(s, "risposta");
  }

  // ---------- Messaggi diretti, tra dispositivi approvati ----------

  #messaggio(s, m) {
    if (s !== this.#attiva) return;
    if (m.t === "ciao") {
      this.altro = m;
      this.dispatchEvent(new Event("stato"));
      this.#emetti("ciao", { ...m, pubblica: s.esito.altra });
    } else if (m.t === "sostituito") {
      this.#cambia("altrove");
      this.#persa(s);
    } else if (m.t === "tolto") {
      this.#emetti("tolto", s.esito.altra);
    } else {
      this.#emetti("messaggio", m);
    }
  }

  #spedisci(s, oggetto) {
    if (s?.controllo?.readyState !== "open") return false;
    s.controllo.send(JSON.stringify(oggetto));
    return true;
  }

  #controlla() {
    const s = this.#attiva;
    if (!s) return;
    this.#spedisci(s, { t: "ping" });
    if (Date.now() - s.ultimo < SILENZIO) s.sospetto = 0;
    else if (!s.sospetto) s.sospetto = Date.now();
    else if (Date.now() - s.sospetto > 4000) this.#persa(s);
  }

  // ---------- Per chi usa la classe ----------

  invia(oggetto) {
    return this.#spedisci(this.#attiva, oggetto);
  }

  /** Rimanda la presentazione, quando qualcosa in essa è cambiato. */
  saluta() {
    this.invia({ t: "ciao", ...this.#saluto() });
  }

  /** Vero se un messaggio può raggiungere un dispositivo approvato passando dal relay. */
  get relayPronto() {
    return this.#postino.pronto && this.#fidate.length > 0;
  }

  /** Passa dal relay, cifrato con la chiave che conoscono solo questi due dispositivi. */
  mandaPosta(oggetto) {
    for (const v of this.#fidate) v.casella.invia(oggetto);
  }

  /** Canale binario della sessione in uso, oppure null. */
  get dati() {
    return this.#attiva?.dati ?? null;
  }

  /** Chiave pubblica del dispositivo collegato in questo momento. */
  get collegato() {
    return this.#attiva?.esito.altra ?? null;
  }

  get pezzoMassimo() {
    return Math.min(65_536, this.#attiva?.pc.sctp?.maxMessageSize || 65_536);
  }

  /** Da chiamare quando il dispositivo si risveglia: controlla che la connessione sia ancora viva. */
  verifica() {
    if (this.#spento || this.stato === "altrove" || this.stato === "conferma") return;
    this.#postino.adesso();
    const s = this.#attiva;
    if (s) {
      const prima = s.ultimo;
      this.#spedisci(s, { t: "ping" });
      setTimeout(() => s === this.#attiva && s.ultimo === prima && this.#persa(s), 2500);
    } else if (this.#io === "tel") {
      this.#tentativi = 0;
      this.chiama();
    } else {
      this.#sveglia();
    }
  }

  chiudi() {
    this.#spento = true;
    clearTimeout(this.#timer);
    clearInterval(this.#battito);
    this.#smonta(this.#nuova);
    this.#smonta(this.#sospesa);
    const s = this.#attiva;
    this.#attiva = this.#nuova = this.#sospesa = null;
    for (const v of this.#vie) v.casella.chiudi();
    this.#vie.clear();
    if (s) {
      this.#smonta(s);
      this.#emetti("chiuso");
    }
  }
}

/** La via verso un dispositivo già approvato. */
export async function viaFidata(postino, io, segreto, pubblica) {
  return { casella: await postino.casella(segreto, io), pubblica, attesa: await impronta(pubblica) };
}

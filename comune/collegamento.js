import { nuovoId } from "./cifra.js";
import { ICE } from "./rete.js";

const PAZIENZA_RISPOSTA = 6000;
const PAZIENZA_APERTURA = 12_000;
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
 * Tiene in piedi la connessione diretta (WebRTC) tra PC e iPhone.
 *
 * È sempre l'iPhone a chiamare, perché è lui che va e viene; il PC resta in ascolto e risponde.
 * Una nuova chiamata prende il posto della precedente solo quando è davvero aperta, così un
 * tentativo andato male non interrompe un trasferimento in corso.
 *
 * Eventi: "stato", "aperto", "chiuso", "messaggio" (detail: oggetto), "pezzo" (detail: ArrayBuffer).
 */
export class Collegamento extends EventTarget {
  #io;
  #postino;
  #saluto;
  #chi = nuovoId();
  #attiva = null; // sessione aperta e in uso
  #nuova = null; // sessione che si sta aprendo
  #timer = 0;
  #battito = 0;
  #tentativi = 0;
  #spento = false;

  /** @type {"cerca"|"collegato"|"altrove"} */
  stato = "cerca";
  /** Perché non è collegato: "relay" | "assente" | "rete" | "" */
  motivo = "";
  /** Quello che l'altro dispositivo dice di sé quando si collega. */
  altro = null;

  constructor({ io, postino, saluto }) {
    super();
    this.#io = io;
    this.#postino = postino;
    this.#saluto = saluto;
    postino.addEventListener("messaggio", (e) => this.#posta(e.detail));
    postino.addEventListener("cambio", () => this.#relay());
    this.#battito = setInterval(() => this.#controlla(), BATTITO);
    this.#relay();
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
    if (this.#io === "pc") this.#postino.invia({ tipo: "sveglia" });
    else if (!this.#nuova) this.chiama();
  }

  // ---------- Sessioni ----------

  #sessione(id, chi) {
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const s = {
      id,
      chi, // la pagina che ha chiamato: serve a distinguere una riconnessione da un altro dispositivo
      pc,
      controllo: null,
      dati: null,
      aperta: false,
      chiusa: false,
      partita: false, // l'offerta o la risposta è stata spedita
      remota: false, // è arrivata la risposta
      in: [], // indirizzi dell'altro in attesa di poter essere usati
      anticipi: [], // messaggi arrivati prima che entrambi i canali fossero aperti
      out: [], // indirizzi miei trovati prima che il messaggio partisse
      ultimo: Date.now(),
      sospetto: 0,
    };
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate) return;
      if (s.partita) this.#postino.invia({ tipo: "indirizzo", s: id, c: candidate.toJSON() });
      else s.out.push(candidate);
    };
    pc.onconnectionstatechange = () => pc.connectionState === "failed" && this.#persa(s);
    return s;
  }

  #canali(s) {
    if (!s.controllo || !s.dati) return;
    s.dati.binaryType = "arraybuffer";
    const prova = () => {
      if (!s.aperta && !s.chiusa && s.controllo.readyState === "open" && s.dati.readyState === "open") this.#aperta(s);
    };
    s.controllo.onopen = s.dati.onopen = prova;
    s.controllo.onclose = s.dati.onclose = () => this.#persa(s);
    s.controllo.onmessage = ({ data }) => {
      s.ultimo = Date.now();
      let m;
      try {
        m = JSON.parse(data);
      } catch {
        return;
      }
      if (m && typeof m === "object") this.#messaggio(s, m);
    };
    s.dati.onmessage = ({ data }) => {
      s.ultimo = Date.now();
      if (s === this.#attiva && data instanceof ArrayBuffer) this.#emetti("pezzo", data);
    };
    prova();
  }

  #aperta(s) {
    s.aperta = true;
    clearTimeout(this.#timer);
    this.#tentativi = 0;
    const vecchia = this.#attiva;
    if (this.#nuova === s) this.#nuova = null;
    this.#attiva = s;
    if (vecchia) {
      if (vecchia.chi !== s.chi) this.#spedisci(vecchia, { t: "sostituito" });
      this.#emetti("chiuso");
      setTimeout(() => this.#smonta(vecchia), 300);
    }
    this.#spedisci(s, { t: "ciao", ...this.#saluto() });
    this.#cambia("collegato");
    this.#emetti("aperto");
    for (const m of s.anticipi.splice(0)) this.#messaggio(s, m);
  }

  #smonta(s) {
    if (!s || s.chiusa) return;
    s.chiusa = true;
    s.pc.onicecandidate = s.pc.onconnectionstatechange = s.pc.ondatachannel = null;
    for (const c of [s.controllo, s.dati]) if (c) c.onopen = c.onclose = c.onmessage = null;
    s.pc.close();
  }

  #persa(s) {
    if (s.chiusa) return;
    this.#smonta(s);
    if (this.#nuova === s) {
      this.#nuova = null;
      if (this.#io === "tel") this.#riprova("rete");
      return;
    }
    if (this.#attiva !== s) return;
    this.#attiva = null;
    this.#emetti("chiuso");
    if (this.#spento || this.stato === "altrove") return;
    this.#cambia("cerca", this.#postino.pronto ? "" : "relay");
    if (this.#io === "tel") this.#riprova("");
    else this.#postino.invia({ tipo: "sveglia" });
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
    if (this.#io !== "tel" || this.#spento) return;
    clearTimeout(this.#timer);
    this.#smonta(this.#nuova);
    this.#nuova = null;
    if (!this.#postino.pronto) {
      this.#cambia("cerca", "relay");
      return this.#postino.adesso();
    }
    if (this.stato === "altrove") this.#cambia("cerca");

    const s = (this.#nuova = this.#sessione(nuovoId(), this.#chi));
    s.controllo = s.pc.createDataChannel("controllo");
    s.dati = s.pc.createDataChannel("dati");
    this.#canali(s);
    await s.pc.setLocalDescription();
    await raccolta(s.pc, RACCOLTA);
    if (s.chiusa) return;
    await this.#manda(s, "offerta");
    this.#timer = setTimeout(() => this.#nuova === s && this.#abbandona(s, "assente"), PAZIENZA_RISPOSTA);
  }

  #abbandona(s, motivo) {
    this.#smonta(s);
    this.#nuova = null;
    if (this.#io === "tel") this.#riprova(motivo);
  }

  async #manda(s, tipo) {
    const messaggio = (s.offerta = { tipo, s: s.id, chi: this.#chi, sdp: s.pc.localDescription.sdp });
    await this.#postino.invia(messaggio);
    s.partita = true;
    for (const c of s.out) if (!messaggio.sdp.includes(c.candidate)) this.#postino.invia({ tipo: "indirizzo", s: s.id, c: c.toJSON() });
    s.out = [];
  }

  // ---------- Messaggi dal relay ----------

  async #posta(m) {
    if (this.#spento) return;
    try {
      if (m.tipo === "sveglia" && this.#io === "tel") {
        const s = this.#nuova;
        // Il PC si è appena acceso: se l'offerta era già partita potrebbe non averla vista.
        if (s?.partita && !s.remota) await this.#postino.invia(s.offerta);
        else if (!s && this.stato === "cerca") {
          this.#tentativi = 0;
          this.chiama();
        } else if (this.stato === "collegato") this.verifica(); // per il PC è caduta: controllo se è vero
      } else if (m.tipo === "offerta" && this.#io === "pc") {
        await this.#accogli(m);
      } else if (m.tipo === "risposta" && this.#io === "tel") {
        const s = this.#nuova;
        if (!s || s.id !== m.s || s.remota) return;
        s.remota = true;
        clearTimeout(this.#timer);
        this.#timer = setTimeout(() => this.#nuova === s && this.#abbandona(s, "rete"), PAZIENZA_APERTURA);
        await s.pc.setRemoteDescription({ type: "answer", sdp: m.sdp });
        this.#indirizzi(s);
      } else if (m.tipo === "indirizzo") {
        const s = [this.#nuova, this.#attiva].find((x) => x?.id === m.s);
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
  async #accogli(m) {
    if (this.#nuova?.id === m.s || this.#attiva?.id === m.s) return;
    this.#smonta(this.#nuova);
    const s = (this.#nuova = this.#sessione(m.s, m.chi));
    s.pc.ondatachannel = ({ channel }) => {
      if (channel.label === "controllo") s.controllo = channel;
      else if (channel.label === "dati") s.dati = channel;
      this.#canali(s);
    };
    await s.pc.setRemoteDescription({ type: "offer", sdp: m.sdp });
    this.#indirizzi(s);
    await s.pc.setLocalDescription();
    await raccolta(s.pc, RACCOLTA);
    if (s.chiusa) return;
    await this.#manda(s, "risposta");
    setTimeout(() => {
      if (this.#nuova !== s) return;
      this.#abbandona(s);
      if (this.stato === "cerca") this.#cambia("cerca", "rete");
    }, PAZIENZA_APERTURA);
  }

  // ---------- Messaggi diretti ----------

  #messaggio(s, m) {
    if (m.t === "ping") return this.#spedisci(s, { t: "pong" });
    if (m.t === "pong") return;
    if (!s.aperta) return s.anticipi.push(m); // l'altro ha aperto un istante prima: si legge appena siamo pronti
    if (s !== this.#attiva) return;
    if (m.t === "ciao") {
      this.altro = m;
      this.dispatchEvent(new Event("stato"));
      this.#emetti("ciao", m);
    } else if (m.t === "sostituito") {
      this.#cambia("altrove");
      this.#persa(s);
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

  /** Canale binario della sessione in uso, oppure null. */
  get dati() {
    return this.#attiva?.dati ?? null;
  }

  get pezzoMassimo() {
    return Math.min(65_536, this.#attiva?.pc.sctp?.maxMessageSize || 65_536);
  }

  /** Da chiamare quando il dispositivo si risveglia: controlla che la connessione sia ancora viva. */
  verifica() {
    if (this.#spento || this.stato === "altrove") return;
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
      this.#postino.invia({ tipo: "sveglia" });
    }
  }

  chiudi() {
    this.#spento = true;
    clearTimeout(this.#timer);
    clearInterval(this.#battito);
    this.#smonta(this.#nuova);
    const s = this.#attiva;
    this.#attiva = this.#nuova = null;
    if (s) {
      this.#smonta(s);
      this.#emetti("chiuso");
    }
  }
}

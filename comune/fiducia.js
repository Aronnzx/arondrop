import { b64, casuali, impronta, segretoComune, sha256, sigillo } from "./cifra.js";

/**
 * L'impronta del certificato con cui WebRTC cifra la connessione, letta dalla descrizione SDP.
 * Ne deve comparire una sola: con due si potrebbe far firmare quella buona e usare l'altra.
 */
export function improntaDtls(sdp) {
  const trovate = [...sdp.matchAll(/^a=fingerprint:(\S+)\s+([0-9A-F:]+)\s*$/gim)].map((t) => `${t[1]} ${t[2]}`.toUpperCase());
  if (new Set(trovate).size !== 1) throw new Error("impronta della connessione non valida");
  return trovate[0];
}

/**
 * La stretta di mano: prima che passi qualsiasi cosa, i due dispositivi si dimostrano chi sono.
 *
 *   iPhone → PC   h1  la mia chiave, e l'impegno su un numero casuale ancora segreto
 *   PC → iPhone   h2  la mia chiave, e il mio numero casuale
 *   iPhone → PC   h3  il numero di prima, e la prova che ho la chiave privata
 *   PC → iPhone   h4  la prova che ho la mia
 *
 * Le prove coprono anche le impronte della connessione WebRTC: chi si mettesse in mezzo avrebbe
 * impronte diverse sui due lati, e le prove non tornerebbero.
 * L'impegno di h1 impedisce di scegliere le chiavi in modo da far uscire il numero di conferma voluto.
 */
export class Stretta {
  #io;
  #identita;
  #manda;
  #dtls;
  #attesa;
  #mioNumero = b64(casuali(32));
  #suoNumero = null;
  #altra = null;
  #impegno = null;
  #passo = 0;
  #prova = null;
  #esito = null;

  /**
   * @param {object} o
   * @param {"tel"|"pc"} o.io
   * @param {{privata: CryptoKey, pubblica: string}} o.identita
   * @param {(m: object) => void} o.manda
   * @param {{tel: string, pc: string}} o.dtls  impronte dei due certificati
   * @param {string|null} o.attesa  impronta della chiave che l'altro deve avere, se già nota
   */
  constructor({ io, identita, manda, dtls, attesa }) {
    this.#io = io;
    this.#identita = identita;
    this.#manda = manda;
    this.#dtls = dtls;
    this.#attesa = attesa;
  }

  async inizia() {
    const k = this.#identita.pubblica;
    this.#manda({ t: "h1", k, h: b64(await sha256(`${k} ${this.#mioNumero}`)) });
    this.#passo = 2;
  }

  async #chiaveAltrui(k) {
    if (typeof k !== "string" || k === this.#identita.pubblica) throw new Error("chiave non valida");
    if (this.#attesa && (await impronta(k)) !== this.#attesa) throw new Error("dispositivo sbagliato");
    this.#altra = k;
  }

  /** Calcola il segreto comune e il riassunto di tutto ciò che è stato detto. */
  async #concludi() {
    const tel = this.#io === "tel";
    const segreto = await segretoComune(this.#identita.privata, this.#altra);
    const riassunto = b64(
      await sha256(
        JSON.stringify([
          "AronDrop/2",
          this.#dtls.tel,
          this.#dtls.pc,
          tel ? this.#identita.pubblica : this.#altra,
          tel ? this.#altra : this.#identita.pubblica,
          tel ? this.#mioNumero : this.#suoNumero,
          tel ? this.#suoNumero : this.#mioNumero,
        ])
      )
    );
    this.#prova = { ...(await sigillo(segreto, "stretta")), riassunto };
    const cifre = new DataView((await sha256("numero " + riassunto)).buffer).getUint32(0) % 1_000_000;
    this.#esito = { altra: this.#altra, segreto, numero: String(cifre).padStart(6, "0").replace(/^(...)/, "$1 ") };
  }

  async #controlla(chi, firma) {
    if (typeof firma !== "string" || !(await this.#prova.verifica(`${chi} ${this.#prova.riassunto}`, firma))) {
      throw new Error("prova non valida");
    }
  }

  /**
   * @returns {Promise<{altra: string, segreto: Uint8Array, numero: string}|null>} l'esito, a stretta finita
   * @throws se qualcosa non torna: la connessione va chiusa
   */
  async ricevi(m) {
    const passo = `${this.#io} ${this.#passo} ${m.t}`;
    this.#passo = -1; // un messaggio fuori posto chiude la stretta
    switch (passo) {
      case "pc 0 h1":
        await this.#chiaveAltrui(m.k);
        this.#impegno = m.h;
        this.#manda({ t: "h2", k: this.#identita.pubblica, n: this.#mioNumero });
        this.#passo = 3;
        return null;

      case "tel 2 h2":
        await this.#chiaveAltrui(m.k);
        this.#suoNumero = String(m.n);
        await this.#concludi();
        this.#manda({ t: "h3", n: this.#mioNumero, p: await this.#prova.firma(`tel ${this.#prova.riassunto}`) });
        this.#passo = 4;
        return null;

      case "pc 3 h3":
        this.#suoNumero = String(m.n);
        if (b64(await sha256(`${this.#altra} ${this.#suoNumero}`)) !== this.#impegno) throw new Error("impegno non rispettato");
        await this.#concludi();
        await this.#controlla("tel", m.p);
        this.#manda({ t: "h4", p: await this.#prova.firma(`pc ${this.#prova.riassunto}`) });
        return this.#esito;

      case "tel 4 h4":
        await this.#controlla("pc", m.p);
        return this.#esito;

      default:
        throw new Error("messaggio fuori posto");
    }
  }
}

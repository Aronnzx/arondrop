import { nuovoId } from "./cifra.js";

/** Tipi di pacchetto MQTT 3.1.1 usati qui (i 4 bit alti del primo byte). */
const CONNECT = 1, CONNACK = 2, PUBLISH = 3, SUBSCRIBE = 8, SUBACK = 9, UNSUBSCRIBE = 10, PINGREQ = 12, DISCONNECT = 14;

const VITA = 180; // secondi dopo i quali il relay ci dà per persi
const BATTITO = 45_000;
const SILENZIO = 110_000;
const MASSIMO = 256 * 1024;

const codifica = new TextEncoder();
const decodifica = new TextDecoder();

function stringa(s) {
  const b = codifica.encode(s);
  return [b.length >> 8, b.length & 255, ...b];
}

function pacchetto(tipo, bandiere, ...parti) {
  const lunghezza = parti.reduce((n, p) => n + p.length, 0);
  const capo = [(tipo << 4) | bandiere];
  let resto = lunghezza;
  do {
    const cifra = resto % 128;
    resto = Math.floor(resto / 128);
    capo.push(resto ? cifra | 128 : cifra);
  } while (resto);
  const uscita = new Uint8Array(capo.length + lunghezza);
  uscita.set(capo);
  let qui = capo.length;
  for (const p of parti) {
    uscita.set(p, qui);
    qui += p.length;
  }
  return uscita;
}

/**
 * Client MQTT 3.1.1 su WebSocket ridotto all'osso: QoS 0, più argomenti ascoltati,
 * riconnessione automatica con attese crescenti.
 */
export class ClienteMqtt {
  #indirizzo;
  #alMessaggio;
  #alCambio;
  #argomenti = new Set();
  #numero = 0;
  #presa = null;
  #avanzo = new Uint8Array(0);
  #ultimo = 0;
  #battito = 0;
  #riprova = 0;
  #errori = 0;
  #spento = false;
  pronto = false;

  /** @param {{alMessaggio: (argomento: string, corpo: Uint8Array) => void, alCambio: (c: ClienteMqtt) => void}} o */
  constructor(indirizzo, { alMessaggio, alCambio }) {
    this.#indirizzo = indirizzo;
    this.#alMessaggio = alMessaggio;
    this.#alCambio = alCambio;
    this.#apri();
  }

  #apri() {
    clearTimeout(this.#riprova);
    this.#riprova = 0;
    this.#avanzo = new Uint8Array(0);
    let presa;
    try {
      presa = new WebSocket(this.#indirizzo, "mqtt");
    } catch {
      return this.#programma();
    }
    this.#presa = presa;
    presa.binaryType = "arraybuffer";
    const scadenza = setTimeout(() => this.#caduta(presa), 12_000);

    presa.onopen = () => {
      presa.send(
        pacchetto(CONNECT, 0, stringa("MQTT"), [4, 2, VITA >> 8, VITA & 255], stringa("arondrop-" + nuovoId()))
      );
    };
    presa.onmessage = ({ data }) => {
      if (this.#presa !== presa) return;
      this.#ultimo = Date.now();
      try {
        this.#leggi(new Uint8Array(data), scadenza);
      } catch {
        this.#caduta(presa);
      }
    };
    presa.onclose = presa.onerror = () => {
      clearTimeout(scadenza);
      this.#caduta(presa);
    };
  }

  /** Un frame WebSocket può contenere più pacchetti, o solo un pezzo di pacchetto. */
  #leggi(arrivo, scadenza) {
    let dati = arrivo;
    if (this.#avanzo.length) {
      dati = new Uint8Array(this.#avanzo.length + arrivo.length);
      dati.set(this.#avanzo);
      dati.set(arrivo, this.#avanzo.length);
    }
    let qui = 0;
    while (dati.length - qui >= 2) {
      let lunghezza = 0, peso = 1, i = qui + 1, completo = false;
      for (; i < dati.length && i < qui + 5; i++) {
        lunghezza += (dati[i] & 127) * peso;
        peso *= 128;
        if (!(dati[i] & 128)) {
          completo = true;
          i++;
          break;
        }
      }
      if (!completo && i === qui + 5) throw new Error("lunghezza non valida");
      if (lunghezza > MASSIMO) throw new Error("pacchetto troppo grande");
      if (!completo || dati.length - i < lunghezza) break;
      this.#tratta(dati[qui], dati.subarray(i, i + lunghezza), scadenza);
      qui = i + lunghezza;
    }
    this.#avanzo = dati.slice(qui);
  }

  #iscrivi(argomenti) {
    this.#numero = (this.#numero % 65_535) + 1;
    const richieste = argomenti.flatMap((a) => [...stringa(a), 0]);
    this.#presa.send(pacchetto(SUBSCRIBE, 2, [this.#numero >> 8, this.#numero & 255], richieste));
  }

  #attivo(scadenza) {
    clearTimeout(scadenza);
    if (this.pronto) return;
    this.#errori = 0;
    this.pronto = true;
    clearInterval(this.#battito);
    this.#battito = setInterval(() => this.#controlla(), BATTITO);
    this.#alCambio(this);
  }

  #tratta(primo, corpo, scadenza) {
    const tipo = primo >> 4;
    if (tipo === CONNACK) {
      if (corpo[1] !== 0) throw new Error("connessione rifiutata");
      if (this.#argomenti.size) this.#iscrivi([...this.#argomenti]);
      else this.#attivo(scadenza);
    } else if (tipo === SUBACK) {
      if (corpo.subarray(2).includes(128)) throw new Error("ascolto rifiutato");
      this.#attivo(scadenza);
    } else if (tipo === PUBLISH) {
      const nome = (corpo[0] << 8) | corpo[1];
      const qos = (primo >> 1) & 3;
      this.#alMessaggio(decodifica.decode(corpo.subarray(2, 2 + nome)), corpo.slice(2 + nome + (qos ? 2 : 0)));
    }
  }

  #controlla() {
    if (Date.now() - this.#ultimo > SILENZIO) this.#caduta(this.#presa);
    else this.#presa.send(pacchetto(PINGREQ, 0));
  }

  #caduta(presa) {
    if (!presa || this.#presa !== presa) return;
    this.#presa = null;
    clearInterval(this.#battito);
    presa.onopen = presa.onmessage = presa.onclose = presa.onerror = null;
    try {
      presa.close();
    } catch {}
    const eraPronto = this.pronto;
    this.pronto = false;
    if (eraPronto) this.#alCambio(this);
    this.#programma();
  }

  #programma() {
    if (this.#spento || this.#riprova) return;
    const attesa = Math.min(60_000, 1000 * 2 ** this.#errori++) * (0.7 + Math.random() * 0.6);
    this.#riprova = setTimeout(() => this.#apri(), attesa);
  }

  /** Riprova subito invece di aspettare il prossimo tentativo (per esempio quando torna la rete). */
  adesso() {
    if (this.#spento || this.#presa) return;
    this.#errori = 0;
    this.#apri();
  }

  ascolta(argomento) {
    this.#argomenti.add(argomento);
    if (this.pronto) this.#iscrivi([argomento]);
  }

  lascia(argomento) {
    if (!this.#argomenti.delete(argomento) || !this.pronto) return;
    this.#numero = (this.#numero % 65_535) + 1;
    this.#presa.send(pacchetto(UNSUBSCRIBE, 2, [this.#numero >> 8, this.#numero & 255], stringa(argomento)));
  }

  pubblica(argomento, corpo) {
    if (!this.pronto) return false;
    this.#presa.send(pacchetto(PUBLISH, 0, stringa(argomento), corpo));
    return true;
  }

  chiudi() {
    this.#spento = true;
    clearTimeout(this.#riprova);
    const presa = this.#presa;
    if (this.pronto) presa.send(pacchetto(DISCONNECT, 0));
    this.#caduta(presa);
  }
}

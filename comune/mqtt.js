import { nuovoId } from "./cifra.js";

/** Tipi di pacchetto MQTT 3.1.1 usati qui (i 4 bit alti del primo byte). */
const CONNECT = 1, CONNACK = 2, PUBLISH = 3, SUBSCRIBE = 8, SUBACK = 9, PINGREQ = 12, DISCONNECT = 14;

const VITA = 180; // secondi dopo i quali il relay ci dà per persi
const BATTITO = 45_000;
const SILENZIO = 110_000;
const MASSIMO = 256 * 1024;

const testo = new TextEncoder();

function stringa(s) {
  const b = testo.encode(s);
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
 * Client MQTT 3.1.1 su WebSocket ridotto all'osso: un solo argomento ascoltato, QoS 0,
 * riconnessione automatica con attese crescenti.
 */
export class ClienteMqtt {
  #indirizzo;
  #argomento;
  #alMessaggio;
  #alCambio;
  #presa = null;
  #avanzo = new Uint8Array(0);
  #ultimo = 0;
  #battito = 0;
  #riprova = 0;
  #errori = 0;
  #spento = false;
  pronto = false;

  constructor(indirizzo, { argomento, alMessaggio, alCambio }) {
    this.#indirizzo = indirizzo;
    this.#argomento = argomento;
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

  #tratta(primo, corpo, scadenza) {
    const tipo = primo >> 4;
    if (tipo === CONNACK) {
      if (corpo[1] !== 0) throw new Error("connessione rifiutata");
      this.#presa.send(pacchetto(SUBSCRIBE, 2, [0, 1], stringa(this.#argomento), [0]));
    } else if (tipo === SUBACK) {
      if (corpo[2] === 128) throw new Error("ascolto rifiutato");
      clearTimeout(scadenza);
      this.#errori = 0;
      this.pronto = true;
      clearInterval(this.#battito);
      this.#battito = setInterval(() => this.#controlla(), BATTITO);
      this.#alCambio(this);
    } else if (tipo === PUBLISH) {
      const nome = (corpo[0] << 8) | corpo[1];
      const qos = (primo >> 1) & 3;
      this.#alMessaggio(corpo.slice(2 + nome + (qos ? 2 : 0)));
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

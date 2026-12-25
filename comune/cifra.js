const codifica = new TextEncoder();
const decodifica = new TextDecoder();

export const casuali = (n) => crypto.getRandomValues(new Uint8Array(n));

export function b64(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function daB64(testo) {
  const s = atob(testo.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

export const nuovoId = () => b64(casuali(9));

/** Il codice nel QR: 128 bit casuali, 22 caratteri. */
export const LUNGHEZZA_CODICE = 22;
export const nuovoCodice = () => b64(casuali(16));
export const codiceValido = (c) => typeof c === "string" && /^[\w-]{21}[AQgw]$/.test(c);

/** Estrae il codice da un indirizzo (`…#k=codice`) o da un testo incollato. */
export function leggiCodice(testo) {
  const trovato = String(testo ?? "").trim().match(/(?:^|[#&]k=)([\w-]{22})(?=$|&)/);
  return trovato && codiceValido(trovato[1]) ? trovato[1] : null;
}

/**
 * Dal codice del QR ricava, con HKDF, il nome del canale sul relay e la chiave AES-256-GCM.
 * Il relay conosce il primo ma non può risalire né alla chiave né al codice.
 */
export class Chiavi {
  static async da(codice) {
    const base = await crypto.subtle.importKey("raw", daB64(codice), "HKDF", false, ["deriveBits", "deriveKey"]);
    const per = (uso) => ({
      name: "HKDF",
      hash: "SHA-256",
      salt: codifica.encode("AronDrop/1"),
      info: codifica.encode(uso),
    });
    const chiavi = new Chiavi();
    chiavi.stanza = b64(new Uint8Array(await crypto.subtle.deriveBits(per("stanza"), base, 128)));
    chiavi.chiave = await crypto.subtle.deriveKey(per("messaggi"), base, { name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    return chiavi;
  }

  #parametri(iv, destinatario) {
    // Il destinatario è autenticato: un messaggio per il PC non può essere rispedito all'iPhone.
    return { name: "AES-GCM", iv, additionalData: codifica.encode(destinatario) };
  }

  async chiudi(oggetto, destinatario) {
    const iv = casuali(12);
    const chiaro = codifica.encode(JSON.stringify(oggetto));
    const cifrato = new Uint8Array(await crypto.subtle.encrypt(this.#parametri(iv, destinatario), this.chiave, chiaro));
    const pacco = new Uint8Array(12 + cifrato.length);
    pacco.set(iv);
    pacco.set(cifrato, 12);
    return pacco;
  }

  /** @returns {Promise<object|null>} null se il pacco è rovinato o non viene da chi ha il codice */
  async apri(pacco, destinatario) {
    try {
      const chiaro = await crypto.subtle.decrypt(
        this.#parametri(pacco.subarray(0, 12), destinatario),
        this.chiave,
        pacco.subarray(12)
      );
      const oggetto = JSON.parse(decodifica.decode(chiaro));
      return oggetto && typeof oggetto === "object" ? oggetto : null;
    } catch {
      return null;
    }
  }
}

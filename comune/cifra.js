const codifica = new TextEncoder();
const decodifica = new TextDecoder();
const CURVA = { name: "ECDH", namedCurve: "P-256" };
const SALE = codifica.encode("AronDrop/2");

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

export async function sha256(testo) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", codifica.encode(testo)));
}

// ---------- Il codice nel QR ----------

/** 128 bit casuali. Vale per un solo abbinamento, poi il PC smette di ascoltarlo. */
export const nuovoCodice = () => b64(casuali(16));

/**
 * Il QR contiene due cose da 22 caratteri l'una: il codice usa e getta e l'impronta della chiave
 * del PC. Con la seconda l'iPhone sa di parlare proprio con il PC che mostrava il QR.
 */
export function leggiCodice(testo) {
  const t = /(?:^|[#&]k=)([\w-]{21}[AQgw])([\w-]{21}[AQgw])(?=$|&)/.exec(String(testo ?? "").trim());
  return t ? { codice: t[1], impronta: t[2] } : null;
}

/** I QR della versione 1.0 non avevano l'impronta del PC: non si accettano più. */
export const codiceVecchio = (testo) => /(?:^|[#&]k=)[\w-]{22}$/.test(String(testo ?? "").trim());

// ---------- Identità dei dispositivi ----------

/**
 * Ogni dispositivo ha una coppia di chiavi creata da lui. La privata non è estraibile: nemmeno il
 * codice di AronDrop può leggerla o copiarla altrove, può solo chiedere al browser di usarla.
 */
export async function nuovaIdentita() {
  const coppia = await crypto.subtle.generateKey(CURVA, false, ["deriveBits"]);
  return {
    privata: coppia.privateKey,
    pubblica: b64(new Uint8Array(await crypto.subtle.exportKey("raw", coppia.publicKey))),
  };
}

export async function impronta(pubblica) {
  return b64((await sha256("AronDrop/2 chiave " + pubblica)).subarray(0, 16));
}

/** Il segreto che solo questi due dispositivi possono calcolare (ECDH). Non viaggia mai. */
export async function segretoComune(privata, altraPubblica) {
  const altra = await crypto.subtle.importKey("raw", daB64(altraPubblica), CURVA, false, []);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: altra }, privata, 256));
}

async function deriva(segreto, uso) {
  const base = await crypto.subtle.importKey("raw", segreto, "HKDF", false, ["deriveBits"]);
  const bit = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: SALE, info: codifica.encode(uso) }, base, 256);
  return new Uint8Array(bit);
}

const HMAC = { name: "HMAC", hash: "SHA-256" };

/** Firma e verifica con una chiave ricavata dal segreto comune. */
export async function sigillo(segreto, uso) {
  const chiave = await crypto.subtle.importKey("raw", await deriva(segreto, uso), HMAC, false, ["sign", "verify"]);
  return {
    firma: async (testo) => b64(new Uint8Array(await crypto.subtle.sign(HMAC, chiave, codifica.encode(testo)))),
    verifica: (testo, firma) => crypto.subtle.verify(HMAC, chiave, daB64(firma), codifica.encode(testo)),
  };
}

// ---------- Messaggi sul relay ----------

/**
 * Da un segreto (il codice del QR, o quello comune a due dispositivi) ricava il nome del canale sul
 * relay e la chiave AES-256-GCM. Il relay conosce il primo ma non può risalire alla seconda.
 */
export class Chiavi {
  static async da(segreto) {
    const chiavi = new Chiavi();
    chiavi.stanza = b64((await deriva(segreto, "stanza")).subarray(0, 16));
    chiavi.chiave = await crypto.subtle.importKey("raw", await deriva(segreto, "messaggi"), "AES-GCM", false, ["encrypt", "decrypt"]);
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

  /** @returns {Promise<object|null>} null se il pacco è rovinato o non viene da chi ha il segreto */
  async apri(pacco, destinatario) {
    try {
      const chiaro = await crypto.subtle.decrypt(this.#parametri(pacco.subarray(0, 12), destinatario), this.chiave, pacco.subarray(12));
      const oggetto = JSON.parse(decodifica.decode(chiaro));
      return oggetto && typeof oggetto === "object" ? oggetto : null;
    } catch {
      return null;
    }
  }
}

/**
 * Memoria del dispositivo (IndexedDB): impostazioni, elenco e, sull'iPhone, i file ricevuti,
 * perché iOS può chiudere la pagina in qualsiasi momento.
 */
let base = null;

function apri() {
  return (base ??= new Promise((ok, no) => {
    const r = indexedDB.open("arondrop", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("stato");
      r.result.createObjectStore("voci", { keyPath: "id" });
      r.result.createObjectStore("file");
    };
    r.onsuccess = () => {
      const db = r.result;
      db.onclose = db.onversionchange = () => {
        db.close();
        base = null;
      };
      ok(db);
    };
    r.onerror = () => {
      base = null;
      no(r.error);
    };
  }));
}

async function usa(cassetto, modo, lavoro) {
  const db = await apri();
  try {
    return await new Promise((ok, no) => {
      const t = db.transaction(cassetto, modo);
      const r = lavoro(t.objectStore(cassetto));
      t.oncomplete = () => ok(r?.result);
      t.onerror = t.onabort = () => no(t.error);
    });
  } catch (errore) {
    if (errore?.name === "InvalidStateError") base = null; // iOS ha chiuso il database: si riapre al prossimo uso
    throw errore;
  }
}

export const archivio = {
  leggi: (chiave) => usa("stato", "readonly", (c) => c.get(chiave)),
  scrivi: (chiave, valore) => usa("stato", "readwrite", (c) => c.put(valore, chiave)),

  voci: () => usa("voci", "readonly", (c) => c.getAll()),
  salvaVoce: (voce) => usa("voci", "readwrite", (c) => c.put(voce)),
  togliVoce: (id) => usa("voci", "readwrite", (c) => c.delete(id)),

  file: (id) => usa("file", "readonly", (c) => c.get(id)),
  salvaFile: (id, contenuto) => usa("file", "readwrite", (c) => c.put(contenuto, id)),
  async svuota() {
    await usa("voci", "readwrite", (c) => c.clear());
    await usa("file", "readwrite", (c) => c.clear());
  },
  togliFile: (id) => usa("file", "readwrite", (c) => c.delete(id)),
};

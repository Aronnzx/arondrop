import { archivio } from "./comune/archivio.js";
import { codiceVecchio, daB64, leggiCodice, nuovaIdentita, segretoComune } from "./comune/cifra.js";
import { Collegamento, viaFidata } from "./comune/collegamento.js";
import { Corda } from "./comune/corda.js";
import { crea, Elenco, esito, inMovimento, pulsantiTesto } from "./comune/elenco.js";
import { link } from "./comune/formati.js";
import { Extra15 } from "./comune/extra15.js";
import { Postino } from "./comune/postino.js";
import { pulita, Scambio } from "./comune/scambio.js";
import { scansiona } from "./scanner.js";

const CONSERVA = 24 * 3600_000; // i file ricevuti restano nella pagina un giorno
const DURATA_CODICE = 10 * 60_000;
const ANTEPRIMA = 40_000_000; // immagini più grandi restano senza miniatura

const $ = (id) => document.getElementById(id);
const comeApp = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;

const corda = new Corda($("corda"));
let vista = null; // scelta a mano: "aiuto" | "scansiona" | "schede"
/** Il PC approvato: { pubblica, nome }. La sua chiave è fissata al primo abbinamento. */
let pc = null;
let identita, postino, collegamento, scambio, registrazione, iscrizione;
const contenuti = new Map(); // id → Blob ricevuto
const miniature = new Map(); // id → indirizzo della miniatura
const salvati = new Set(); // file già passati a Foto o File

// ---------- Salvataggio in Foto o File ----------

function scaricaCome(file) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** Apre il foglio Condividi di iOS, che offre «Salva immagine», «Salva su File» e le altre app. */
async function salva(voci) {
  const file = voci.map((v) => new File([contenuti.get(v.id)], v.nome, { type: v.tipo }));
  if (navigator.canShare?.({ files: file })) {
    try {
      await navigator.share({ files: file });
    } catch (e) {
      if (e.name === "AbortError") return; // chiuso senza scegliere
      file.forEach(scaricaCome);
    }
  } else {
    file.forEach(scaricaCome);
  }
  for (const v of voci) {
    salvati.add(v.id);
    v.salvato = true;
    archivio.salvaVoce(pulita(v)).catch(() => {});
  }
  mostraElenco();
}

// ---------- Elenco ----------

async function copia(testo, pulsante) {
  try {
    await navigator.clipboard.writeText(testo);
    esito(pulsante, "Copiato");
  } catch {
    esito(pulsante, "Tieni premuto sul testo per copiarlo");
  }
}

function apri(url) {
  const a = document.createElement("a");
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.click();
}

const elenco = new Elenco($("elenco"), $("vuoto"), {
  mittente: "PC",
  annulla: (id) => scambio.annulla(id),
  togli: (id) => scambio.togli(id),
  immagine: (v) => miniature.get(v.id) ?? null,
  pulsanti(v) {
    const base = v.genere === "testo" ? pulsantiTesto(v, { copia, apri })
      : contenuti.has(v.id) ? [{ testo: salvati.has(v.id) ? "Salva di nuovo" : "Salva", primo: true, fai: () => salva([v]) }]
      : [];
    return [...base, ...extra15.pulsanti(v)];
  },
});

const daSalvare = (voci = extra15.voci(scambio?.voci ?? [])) => voci.filter((v) => contenuti.has(v.id) && !salvati.has(v.id));

function mostraElenco() {
  if (!scambio) return;
  const tutte = scambio.voci, visibili = extra15.voci(tutte);
  $("vuoto").textContent = tutte.length && !visibili.length ? "Nessun trasferimento corrisponde ai filtri." : "Quello che mandi e ricevi appare qui.";
  elenco.mostra(visibili);
  const n = daSalvare(visibili).length;
  $("b-salva-tutti").hidden = n < 2;
  $("b-salva-tutti").textContent = `Salva tutti (${n})`;
  mostraPerla();
}

function mostraPerla() {
  const m = inMovimento(scambio.voci);
  corda.perla(m?.avanzamento ?? null, m?.verso === "giu");
  restaAcceso(!!m);
}

/** Durante un trasferimento lo schermo non deve spegnersi: iOS fermerebbe la pagina. */
let blocco = null;
async function restaAcceso(si) {
  if (si && !blocco && !document.hidden && navigator.wakeLock) {
    blocco = navigator.wakeLock.request("screen").catch(() => null);
    const preso = await blocco;
    if (preso) preso.addEventListener("release", () => (blocco = null));
    else setTimeout(() => (blocco = null), 10_000);
  } else if (!si && blocco) {
    (await blocco)?.release();
    blocco = null;
  }
}

function conMiniatura(voce, contenuto) {
  contenuti.set(voce.id, contenuto);
  if (miniature.has(voce.id)) URL.revokeObjectURL(miniature.get(voce.id));
  miniature.delete(voce.id);
  if (voce.tipo.startsWith("image/") && voce.misura < ANTEPRIMA) miniature.set(voce.id, URL.createObjectURL(contenuto));
}

// ---------- Stato ----------

function descrivi() {
  if (!collegamento) return ["Nessun PC collegato"];
  const nome = pc?.nome ?? "PC";
  const { stato, motivo } = collegamento;
  if (stato === "collegato") return [`Collegato a ${nome}`];
  if (stato === "conferma") return ["Manca la tua conferma"];
  if (stato === "altrove") return ["AronDrop è aperto in un'altra finestra"];
  if (motivo === "relay") return ["Nessuna connessione", "Controlla Internet sull'iPhone."];
  if (motivo === "assente") {
    return pc
      ? [`${nome} non risponde`, "Accendi il PC e apri Brave. Quello che mandi parte da solo."]
      : ["Il codice non è più valido", "Vale una volta sola e per 10 minuti: inquadra quello che c'è ora sul PC."];
  }
  if (motivo === "falso") return ["Collegamento bloccato", "Ha risposto un dispositivo che non è il tuo PC."];
  if (motivo === "rete") return ["La rete blocca il collegamento diretto", "Metti iPhone e PC sulla stessa Wi-Fi. Intanto i testi passano."];
  return [`Cerco ${nome}`];
}

function mostra() {
  const collegato = collegamento?.stato === "collegato";
  document.querySelector(".scena").dataset.stato = collegato ? "collegato" : collegamento?.motivo ? "errore" : "cerca";
  corda.stato(collegato ? "collegato" : collegamento ? "cerca" : "spento");
  const [titolo, sotto] = descrivi();
  const piccolo = document.createElement("small");
  piccolo.textContent = sotto ?? "";
  $("stato").replaceChildren(titolo, ...(sotto ? [piccolo] : []));
  $("b-qui").hidden = collegamento?.stato !== "altrove";

  const conferma = collegamento?.stato === "conferma";
  const quale = conferma ? "conferma" : (vista ?? (pc ? "invia" : "abbina"));
  for (const v of ["abbina", "conferma", "scansiona", "invia", "schede", "aiuto"]) $("v-" + v).hidden = v !== quale;
  if (conferma) $("numero").textContent = collegamento.numero;
  $("b-aiuto").hidden = !pc || conferma;
  $("b-aiuto").textContent = vista === "aiuto" || vista === "schede" ? "Indietro" : "Aiuto";
  $("dal-pc").hidden = !collegato;
  extra15.connessione(collegato);
  mostraInviti(collegato);
}

// ---------- Notifiche e schermata Home ----------

let errorePush = "";
let attesaPush = false;

function mostraInviti(collegato) {
  const possibili = comeApp && (window.pushManager || "PushManager" in window) && "Notification" in window;
  const invito = $("notifiche"), bottone = $("b-notifiche");
  invito.hidden = !(possibili && collegato && collegamento.altro?.vapid);
  if (!invito.hidden) {
    const permesso = Notification.permission;
    bottone.disabled = attesaPush;
    bottone.textContent = permesso === "denied" ? "Come sbloccare" : permesso === "default" ? "Attiva notifiche" : "Ricollega notifiche";
    invito.querySelector("p").textContent = errorePush || (
      permesso === "denied" ? "Notifiche bloccate: apri Impostazioni > Notifiche > AronDrop." :
      !registrazione && !window.pushManager ? "Servizio notifiche non pronto. Tocca per verificare." :
      iscrizione ? (iscrizione.modalita === "diretta" ? "Metodo Apple diretto registrato. Prova dal PC." : "Iscrizione presente. Se non ricevi avvisi, ricollega e prova dal PC.") :
      permesso === "granted" ? "Permesso attivo, iscrizione mancante: tocca Ricollega notifiche." :
      "Ricevi gli avvisi del PC anche quando AronDrop e chiuso."
    );
  }
  const iOS = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  $("installa").hidden = !(iOS && !comeApp && collegato && !$("installa").dataset.chiuso);
}

/** Legge la registrazione esistente; soltanto un tocco esplicito puo crearla o sostituirla. */
async function iscrivi({ manuale = false } = {}) {
  const conn = collegamento;
  const vapid = conn?.altro?.vapid;
  if (!comeApp || !vapid || !("Notification" in window) || Notification.permission === "denied" || (!manuale && Notification.permission !== "granted")) return;
  const chiave = daB64(vapid);
  let gestore = window.pushManager || registrazione?.pushManager;
  if (!gestore) throw new Error("Push non pronto");
  let diretta = gestore === window.pushManager;
  let attuale = await gestore.getSubscription();
  if (!manuale && !attuale && diretta && registrazione?.pushManager) {
    gestore = registrazione.pushManager;
    diretta = false;
    attuale = await gestore.getSubscription();
  }
  const suaChiave = attuale?.options.applicationServerKey;
  if (attuale && suaChiave && (suaChiave.byteLength !== chiave.length || new Uint8Array(suaChiave).some((b, i) => b !== chiave[i]))) {
    iscrizione = undefined;
    if (!manuale) { mostra(); return; }
    await attuale.unsubscribe();
    attuale = null;
  }
  if (!attuale && !manuale) {
    iscrizione = undefined;
    mostra();
    return;
  }
  attuale ??= await gestore.subscribe({ userVisibleOnly: true, applicationServerKey: chiave });
  if (conn !== collegamento) return;
  const nuova = { ...attuale.toJSON(), ...(diretta ? { modalita: "diretta" } : {}) };
  if (manuale || nuova.endpoint !== iscrizione?.endpoint || nuova.modalita !== iscrizione?.modalita) {
    iscrizione = nuova;
    conn.saluta();
  }
  errorePush = "";
  mostra();
}

$("b-notifiche").addEventListener("click", async () => {
  if (attesaPush) return;
  attesaPush = true;
  errorePush = "";
  try {
    if (Notification.permission === "denied") {
      errorePush = "Apri Impostazioni > Notifiche > AronDrop, abilita Consenti notifiche e Schermata di blocco, poi torna qui.";
    } else if (window.pushManager) {
      // WebKit supports native declarative registration directly from the window.
      await iscrivi({ manuale: true });
    } else if (!registrazione?.pushManager) {
      errorePush = "Servizio notifiche non pronto. Chiudi e riapri AronDrop dalla Home; non eliminare l'app.";
    } else {
      const permesso = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
      if (permesso === "granted") await iscrivi({ manuale: true });
    }
  } catch (e) {
    errorePush = "Registrazione non riuscita (" + (e?.name || "Errore") + "). Riprova con AronDrop aperto dalla Home.";
  } finally {
    attesaPush = false;
    mostra();
  }
});
// iOS permette di copiare solo nell'istante del tocco: il codice va chiesto al PC un attimo prima.
let codiceAltro = null;
$("installa").addEventListener("toggle", (e) => {
  $("b-copia-codice").disabled = true;
  if (e.target.open) collegamento?.invia({ t: "altroDispositivo" });
});
$("b-copia-codice").addEventListener("click", (e) => copia(codiceAltro, e.target));
$("b-no-installa").addEventListener("click", () => {
  $("installa").dataset.chiuso = "si";
  archivio.scrivi("senzaInvito", true);
  mostra();
});

// ---------- Abbinamento ----------

function spegni() {
  collegamento?.chiudi();
  postino?.chiudi();
  collegamento = postino = undefined;
}

/**
 * Si collega al PC approvato oppure, con un codice appena letto, ne abbina uno.
 * @param {{codice: string, impronta: string}|null} abbinamento
 */
async function collega(abbinamento) {
  spegni();
  identita ??= (await archivio.leggi("identita")) ?? null;
  if (!identita) {
    identita = await nuovaIdentita();
    await archivio.scrivi("identita", identita);
  }
  postino = new Postino();
  collegamento = new Collegamento({
    io: "tel",
    postino,
    identita,
    saluto: () => ({ nome: nomeDispositivo(), push: iscrizione ?? null }),
    alBenvenuto,
  });
  scambio = new Scambio({ collegamento, consegna });

  collegamento.addEventListener("stato", mostra);
  collegamento.addEventListener("ciao", ({ detail }) => {
    pc.nome = String(detail.nome ?? "PC").slice(0, 40);
    archivio.scrivi("pc", pc);
    mostra();
    iscrivi().catch((e) => { errorePush = "Controllo notifiche non riuscito (" + (e?.name || "Errore") + ")."; mostra(); });
  });
  collegamento.addEventListener("messaggio", ({ detail }) => {
    if (detail.t === "appunti" || detail.t === "schede") return risposte.get(detail.t)?.(detail);
    if (detail.t !== "codice" || !leggiCodice(detail.codice)) return;
    codiceAltro = detail.codice;
    $("b-copia-codice").disabled = false;
  });
  collegamento.addEventListener("rifiutato", async () => {
    await archivio.scrivi("abbinamento", null);
    if (pc) return collega(null); // resta valido il PC di prima
    spegni();
    $("n-codice").textContent = "Hai bloccato questo iPhone dal PC. Se era il tuo, inquadra il nuovo codice.";
    mostra();
  });
  collegamento.addEventListener("tolto", () => scollega("Questo iPhone è stato tolto dal PC. Per ricollegarlo inquadra un nuovo codice."));
  scambio.addEventListener("voce", ({ detail }) => alCambio(detail));

  if (abbinamento) {
    const casella = await postino.casella(daB64(abbinamento.codice), "tel");
    collegamento.aggiungi({ casella, pubblica: null, attesa: abbinamento.impronta });
  } else {
    const segreto = await segretoComune(identita.privata, pc.pubblica);
    collegamento.aggiungi(await viaFidata(postino, "tel", segreto, pc.pubblica));
  }
  scambio.ripristina(await caricaVoci());
  extra15.ripulisci(scambio.voci);
  vista = null;
  mostra();
  mostraElenco();
}

/** Il PC ha detto sì. Al primo abbinamento si fissa la sua chiave e si passa al canale privato. */
async function alBenvenuto({ altra, segreto }, via) {
  if (via.pubblica) return;
  pc = { pubblica: altra, nome: "PC" };
  await archivio.scrivi("pc", pc);
  await archivio.scrivi("abbinamento", null);
  collegamento.togli(via);
  collegamento.aggiungi(await viaFidata(postino, "tel", segreto, altra));
}

/** Dimentica il PC, l'identità di questo iPhone e tutto ciò che è rimasto nella pagina. */
async function scollega(messaggio = "") {
  for (const v of scambio?.voci ?? []) scambio.togli(v.id);
  spegni();
  pc = identita = null;
  await extra15.reset();
  await archivio.svuota();
  for (const chiave of ["pc", "identita", "abbinamento"]) await archivio.scrivi(chiave, null);
  vista = null;
  $("n-codice").textContent = messaggio;
  mostra();
}

async function abbina(letto) {
  // Il codice resta il tempo dell'abbinamento: serve se iOS ricarica la pagina prima della conferma.
  await archivio.scrivi("abbinamento", { ...letto, quando: Date.now() });
  await collega(letto);
}

function nomeDispositivo() {
  if (/iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "iPad";
  return /iPhone/.test(navigator.userAgent) ? "iPhone" : "Telefono";
}

async function consegna(voce, contenuto) {
  conMiniatura(voce, contenuto);
  // Se lo spazio per conservarlo non basta, il file resta comunque disponibile finché la pagina è aperta.
  await archivio.salvaFile(voce.id, contenuto).catch(() => {});
}

async function caricaVoci() {
  const limite = Date.now() - CONSERVA;
  const buone = [];
  for (const v of await archivio.voci()) {
    if (v.quando < limite) {
      archivio.togliVoce(v.id);
      archivio.togliFile(v.id);
      continue;
    }
    if (v.genere === "file" && v.verso === "giu" && v.stato === "fatto") {
      const contenuto = await archivio.file(v.id).catch(() => null);
      if (contenuto) conMiniatura(v, contenuto);
      else Object.assign(v, { stato: "errore", nota: "iOS ha liberato lo spazio: rimandalo dal PC" });
    }
    if (v.salvato) salvati.add(v.id);
    buone.push(v);
  }
  return buone;
}

let quadro = 0;

function alCambio({ voce, cosa }) {
  if (cosa === "avanza") {
    quadro ||= requestAnimationFrame(() => {
      quadro = 0;
      elenco.aggiorna(voce);
      mostraPerla();
    });
    return;
  }
  if (cosa === "tolta") {
    archivio.togliVoce(voce.id);
    archivio.togliFile(voce.id);
    extra15.rimuovi(voce.id);
    contenuti.delete(voce.id);
    salvati.delete(voce.id);
    if (miniature.has(voce.id)) URL.revokeObjectURL(miniature.get(voce.id));
    miniature.delete(voce.id);
  } else {
    archivio.salvaVoce(pulita(voce)).catch(() => {});
  }
  if (cosa === "nuova") corda.pizzica();
  mostraElenco();
}

const avvisoCodice = (testo) =>
  codiceVecchio(testo)
    ? "Questo codice è della vecchia versione. Aggiorna l'estensione AronDrop sul PC, poi inquadra il nuovo QR."
    : "Il codice non è completo. Copialo di nuovo dal PC.";

$("f-codice").addEventListener("submit", (e) => {
  e.preventDefault();
  const letto = leggiCodice($("codice").value);
  $("n-codice").textContent = letto ? "" : avvisoCodice($("codice").value);
  if (letto) abbina(letto);
});

let ricerca = null;
$("b-scansiona").addEventListener("click", async () => {
  vista = "scansiona";
  mostra();
  ricerca = new AbortController();
  try {
    const letto = await scansiona($("video"), ricerca.signal);
    vista = null;
    if (letto) return abbina(letto);
  } catch (errore) {
    vista = null;
    $("n-codice").textContent =
      errore.name === "NotAllowedError"
        ? "Serve il permesso per la fotocamera. In alternativa, incolla il codice."
        : "La fotocamera non parte. Incolla il codice qui sopra.";
  }
  mostra();
});
$("b-ferma").addEventListener("click", () => ricerca?.abort());

$("b-scollega").addEventListener("click", () => {
  if (!confirm("Scollegare questo iPhone dal PC? I file che non hai salvato vengono cancellati.")) return;
  collegamento.invia({ t: "miTolgo" });
  setTimeout(scollega, 200); // il tempo di far partire il messaggio
});
$("b-annulla-conferma").addEventListener("click", async () => {
  await archivio.scrivi("abbinamento", null);
  if (pc) return collega(null);
  spegni();
  mostra();
});

// ---------- Invio ----------

const testo = $("testo");

function adatta() {
  $("b-invia").disabled = !testo.value.trim();
  if (CSS.supports("field-sizing", "content")) return;
  testo.style.height = "auto";
  testo.style.height = testo.scrollHeight + "px";
}

// Il pannello locale non legge gli appunti o trasmette contenuti senza un gesto esplicito.
const extra15 = new Extra15({
  elencoPrima: document.querySelector("#v-invia .capo-elenco") ?? $("elenco"),
  leggi: () => archivio.leggi("extra15-organizzazione"),
  scrivi: (v) => archivio.scrivi("extra15-organizzazione", v),
  aggiorna: mostraElenco,
  componi: (v) => {
    testo.value = testo.value.trim() ? testo.value + "\n\n" + v : v;
    adatta();
    testo.focus();
  },
  focusComponi: () => testo.focus(),
  inviaFile: (f) => pc && scambio ? scambio.inviaFile(f) : null,
  contenuto: (id) => contenuti.get(id),
  chiediAppunti: () => chiediAppunti(),
});

testo.addEventListener("input", adatta);
$("componi").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!scambio.inviaTesto(testo.value)) return;
  testo.value = "";
  adatta();
});

$("scatta").addEventListener("change", (e) => {
  const [foto] = e.target.files;
  if (foto) {
    // iOS chiama ogni scatto «image.jpg»: con data e ora si ritrova.
    const due = (n) => String(n).padStart(2, "0");
    const d = new Date();
    const nome = `Foto ${d.getFullYear()}-${due(d.getMonth() + 1)}-${due(d.getDate())} ${due(d.getHours())}.${due(d.getMinutes())}.${due(d.getSeconds())}`;
    const est = { "image/png": "png", "image/heic": "heic" }[foto.type] ?? "jpg";
    scambio.inviaFile(new File([foto], `${nome}.${est}`, { type: foto.type || "image/jpeg" }));
  }
  e.target.value = "";
});

// ---------- Cose da prendere dal PC ----------

const risposte = new Map(); // tipo → chi aspetta la risposta

function chiedi(domanda, risposta) {
  return new Promise((ok) => {
    const fine = (r) => {
      clearTimeout(timer);
      risposte.delete(risposta);
      ok(r);
    };
    const timer = setTimeout(() => fine({ esito: "muto" }), 5000);
    risposte.set(risposta, fine);
    if (!collegamento?.invia({ t: domanda })) fine({ esito: "muto" });
  });
}

const PERCHE = {
  negato: "Spento nelle Impostazioni del PC",
  vuoto: "Non c'è testo copiato",
  muto: "Aggiorna AronDrop sul PC",
};

// Richieste simultanee dagli strumenti rapidi e dalla barra originale condividono la risposta.
let richiestaAppunti = null;
function chiediAppunti() {
  richiestaAppunti ??= chiedi("chiediAppunti", "appunti").finally(() => { richiestaAppunti = null; });
  return richiestaAppunti;
}
$("b-appunti").addEventListener("click", async (e) => {
  const { esito: come } = await chiediAppunti();
  esito(e.target, come === "ok" ? "Arrivati qui sotto" : PERCHE[come]);
});

$("b-schede").addEventListener("click", async () => {
  vista = "schede";
  $("schede").replaceChildren();
  $("n-schede").textContent = "Un attimo";
  mostra();
  const { esito: come, elenco: aperte = [] } = await chiedi("chiediSchede", "schede");
  const buone = aperte.filter((s) => link(String(s.url)));
  $("n-schede").textContent = come !== "ok" ? PERCHE[come] : buone.length ? "Tocca una pagina per continuarla qui." : "Nessuna pagina aperta.";
  $("schede").replaceChildren(
    ...buone.map((s) =>
      crea("li", {}, crea("a", { href: link(s.url), target: "_blank", rel: "noopener noreferrer" }, String(s.titolo), crea("small", { textContent: new URL(s.url).hostname })))
    )
  );
});

for (const id of ["foto", "file"]) {
  $(id).addEventListener("change", (e) => {
    for (const f of [...e.target.files]) scambio.inviaFile(f);
    e.target.value = "";
  });
}

$("b-salva-tutti").addEventListener("click", () => salva(daSalvare().reverse()));
$("b-qui").addEventListener("click", () => collegamento.chiama());
$("b-aiuto").addEventListener("click", () => {
  vista = vista === "aiuto" || vista === "schede" ? null : "aiuto";
  mostra();
});

// ---------- Risvegli: iOS ferma la pagina ogni volta che si cambia app ----------

async function rileggi() {
  if (!scambio) return;
  for (const v of await archivio.voci()) if (v.verso === "giu" && v.genere === "testo") scambio.registra(v);
}

function risveglio() {
  if (document.hidden || !collegamento) return;
  if (collegamento.stato === "altrove") collegamento.chiama();
  else collegamento.verifica();
  rileggi().catch(() => {});
}

document.addEventListener("visibilitychange", risveglio);
window.addEventListener("online", risveglio);
window.addEventListener("pageshow", (e) => e.persisted && location.reload());
window.addEventListener("pagehide", () => { extra15.chiudiAnteprima(); collegamento?.chiudi(); });
window.addEventListener("hashchange", () => {
  const letto = dallIndirizzo();
  if (letto) abbina(letto);
});

/** Legge il codice dopo il # e lo toglie subito: non deve restare nella cronologia né tra le schede sincronizzate. */
function dallIndirizzo() {
  const { hash, pathname } = location;
  if (!hash) return null;
  history.replaceState(null, "", pathname);
  const letto = leggiCodice(hash);
  if (!letto && hash.startsWith("#k=")) $("n-codice").textContent = avvisoCodice(hash);
  return letto;
}

// ---------- Avvio ----------

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", () => rileggi().catch(() => {}));
  navigator.serviceWorker
    .register("sw.js", { type: "module" })
    .then(() => navigator.serviceWorker.ready)
    .then((r) => {
      registrazione = r;
      mostra();
      return collegamento && iscrivi();
    })
    .catch((e) => { errorePush = "Servizio notifiche non disponibile (" + (e?.name || "Errore") + ")."; mostra(); });
}

await extra15.carica();
if (await archivio.leggi("senzaInvito").catch(() => false)) $("installa").dataset.chiuso = "si";
pc = (await archivio.leggi("pc").catch(() => null)) ?? null;
const appenaLetto = dallIndirizzo();
const inSospeso = await archivio.leggi("abbinamento").catch(() => null);
if (appenaLetto) await abbina(appenaLetto);
else if (inSospeso && Date.now() - inSospeso.quando < DURATA_CODICE) await collega(inSospeso);
else if (pc) await collega(null);
else mostra();
navigator.storage?.persist?.().catch(() => {});

import { archivio } from "./comune/archivio.js";
import { Chiavi, daB64, leggiCodice } from "./comune/cifra.js";
import { Collegamento } from "./comune/collegamento.js";
import { Corda } from "./comune/corda.js";
import { Elenco, esito, inMovimento, pulsantiTesto } from "./comune/elenco.js";
import { Postino } from "./comune/postino.js";
import { pulita, Scambio } from "./comune/scambio.js";
import { scansiona } from "./scanner.js";

const GIORNI = 7;
const ANTEPRIMA = 40_000_000; // immagini più grandi restano senza miniatura

const $ = (id) => document.getElementById(id);
const comeApp = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;

const corda = new Corda($("corda"));
let codice = null;
let vista = null; // scelta a mano: "aiuto" | "scansiona"
let nomePc = null;
let postino, collegamento, scambio, registrazione, iscrizione;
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
    if (v.genere === "testo") return pulsantiTesto(v, { copia, apri });
    if (contenuti.has(v.id)) return [{ testo: salvati.has(v.id) ? "Salva di nuovo" : "Salva", primo: true, fai: () => salva([v]) }];
    return [];
  },
});

const daSalvare = () => scambio.voci.filter((v) => contenuti.has(v.id) && !salvati.has(v.id));

function mostraElenco() {
  elenco.mostra(scambio.voci);
  const n = daSalvare().length;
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
  if (voce.tipo.startsWith("image/") && voce.misura < ANTEPRIMA) miniature.set(voce.id, URL.createObjectURL(contenuto));
}

// ---------- Stato ----------

function descrivi() {
  if (!codice) return ["Nessun PC collegato"];
  const pc = nomePc ?? "PC";
  const { stato, motivo } = collegamento;
  if (stato === "collegato") return [`Collegato a ${pc}`];
  if (stato === "altrove") return ["AronDrop è aperto in un'altra finestra"];
  if (motivo === "relay") return ["Nessuna connessione", "Controlla Internet sull'iPhone."];
  if (motivo === "assente") return [`${pc} non risponde`, "Accendi il PC e apri Brave. Quello che mandi parte da solo."];
  if (motivo === "rete") return ["La rete blocca il collegamento diretto", "Metti iPhone e PC sulla stessa Wi-Fi. Intanto i testi passano."];
  return [`Cerco ${pc}`];
}

function mostra() {
  const collegato = collegamento?.stato === "collegato";
  document.querySelector(".scena").dataset.stato = collegato ? "collegato" : "cerca";
  document.querySelector('meta[name="theme-color"]').content = collegato ? "#ffcf3f" : "#d6cff3";
  corda.stato(collegato ? "collegato" : codice ? "cerca" : "spento");
  const [titolo, sotto] = descrivi();
  const piccolo = document.createElement("small");
  piccolo.textContent = sotto ?? "";
  $("stato").replaceChildren(titolo, ...(sotto ? [piccolo] : []));
  $("b-qui").hidden = collegamento?.stato !== "altrove";

  const quale = vista ?? (codice ? "invia" : "abbina");
  for (const v of ["abbina", "scansiona", "invia", "aiuto"]) $("v-" + v).hidden = v !== quale;
  $("b-aiuto").hidden = !codice;
  $("b-aiuto").textContent = vista === "aiuto" ? "Indietro" : "Aiuto";
  mostraInviti(collegato);
}

// ---------- Notifiche e schermata Home ----------

function mostraInviti(collegato) {
  const possibili = comeApp && "PushManager" in window && "Notification" in window;
  $("notifiche").hidden = !(possibili && collegato && collegamento.altro?.vapid && Notification.permission === "default");
  const iOS = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  $("installa").hidden = !(iOS && !comeApp && collegato && !$("installa").dataset.chiuso);
}

/** Rinnova l'iscrizione alle notifiche se il PC ha cambiato chiave (nuovo abbinamento). */
async function iscrivi() {
  const vapid = collegamento.altro?.vapid;
  if (!registrazione || !vapid || Notification.permission !== "granted") return;
  const chiave = daB64(vapid);
  let attuale = await registrazione.pushManager.getSubscription();
  const suaChiave = attuale?.options.applicationServerKey;
  if (attuale && suaChiave && new Uint8Array(suaChiave).some((b, i) => b !== chiave[i])) {
    await attuale.unsubscribe();
    attuale = null;
  }
  attuale ??= await registrazione.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chiave });
  const nuova = attuale.toJSON();
  if (nuova.endpoint === iscrizione?.endpoint) return;
  iscrizione = nuova;
  collegamento.saluta();
}

$("b-notifiche").addEventListener("click", async () => {
  try {
    if ((await Notification.requestPermission()) === "granted") await iscrivi();
  } catch {
    $("notifiche").querySelector("p").textContent = "Le notifiche non si sono attivate. Controlla Impostazioni > Notifiche > AronDrop.";
    return;
  }
  mostra();
});

$("b-copia-codice").addEventListener("click", (e) => copia(codice, e.target));
$("b-no-installa").addEventListener("click", () => {
  $("installa").dataset.chiuso = "si";
  archivio.scrivi("senzaInvito", true);
  mostra();
});

// ---------- Abbinamento ----------

async function collega(nuovo) {
  if (collegamento) {
    collegamento.chiudi();
    postino.chiudi();
  }
  if (nuovo !== (await archivio.leggi("codice"))) {
    nomePc = null;
    await archivio.scrivi("codice", nuovo);
    await archivio.scrivi("nomePc", null);
  }
  codice = nuovo;
  // Il codice resta dopo il #: non arriva mai al sito, ma «Aggiungi alla schermata Home» lo conserva.
  history.replaceState(null, "", "#k=" + codice);

  postino = new Postino(await Chiavi.da(codice), "tel");
  collegamento = new Collegamento({ io: "tel", postino, saluto: () => ({ nome: nomeDispositivo(), push: iscrizione ?? null }) });
  scambio = new Scambio({ collegamento, postino, consegna });

  collegamento.addEventListener("stato", mostra);
  collegamento.addEventListener("ciao", ({ detail }) => {
    nomePc = String(detail.nome ?? "PC").slice(0, 40);
    archivio.scrivi("nomePc", nomePc);
    mostra();
    iscrivi().catch(() => {});
  });
  scambio.addEventListener("voce", ({ detail }) => alCambio(detail));
  scambio.ripristina(await caricaVoci());
  vista = null;
  mostra();
  mostraElenco();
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
  const limite = Date.now() - GIORNI * 86_400_000;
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
    contenuti.delete(voce.id);
    if (miniature.has(voce.id)) URL.revokeObjectURL(miniature.get(voce.id));
    miniature.delete(voce.id);
  } else {
    archivio.salvaVoce(pulita(voce)).catch(() => {});
  }
  if (cosa === "nuova") corda.pizzica();
  mostraElenco();
}

$("f-codice").addEventListener("submit", (e) => {
  e.preventDefault();
  const letto = leggiCodice($("codice").value);
  if (letto) collega(letto);
  else $("n-codice").textContent = "Il codice non è completo. Copialo di nuovo dal PC o da Safari.";
});

let ricerca = null;
$("b-scansiona").addEventListener("click", async () => {
  vista = "scansiona";
  mostra();
  ricerca = new AbortController();
  try {
    const letto = await scansiona($("video"), ricerca.signal);
    vista = null;
    if (letto) return collega(letto);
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

$("b-scollega").addEventListener("click", async () => {
  if (!confirm("Scollegare questo iPhone dal PC? Dovrai inquadrare di nuovo il codice QR.")) return;
  collegamento.chiudi();
  postino.chiudi();
  await archivio.scrivi("codice", null);
  history.replaceState(null, "", location.pathname);
  location.reload();
});

// ---------- Invio ----------

const testo = $("testo");

function adatta() {
  $("b-invia").disabled = !testo.value.trim();
  if (CSS.supports("field-sizing", "content")) return;
  testo.style.height = "auto";
  testo.style.height = testo.scrollHeight + "px";
}

testo.addEventListener("input", adatta);
$("componi").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!scambio.inviaTesto(testo.value)) return;
  testo.value = "";
  adatta();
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
  vista = vista === "aiuto" ? null : "aiuto";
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
window.addEventListener("pagehide", () => collegamento?.chiudi());
window.addEventListener("hashchange", () => {
  const letto = leggiCodice(location.hash);
  if (letto && letto !== codice) collega(letto);
});

// ---------- Avvio ----------

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", () => rileggi().catch(() => {}));
  navigator.serviceWorker
    .register("sw.js", { type: "module" })
    .then(() => navigator.serviceWorker.ready)
    .then((r) => {
      registrazione = r;
      return collegamento && iscrivi();
    })
    .catch(() => {});
}

if (await archivio.leggi("senzaInvito").catch(() => false)) $("installa").dataset.chiuso = "si";
nomePc = (await archivio.leggi("nomePc").catch(() => null)) ?? null;
const iniziale = leggiCodice(location.hash) ?? (await archivio.leggi("codice").catch(() => null));
if (iniziale) await collega(iniziale);
else mostra();
navigator.storage?.persist?.().catch(() => {});

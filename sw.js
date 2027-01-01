/**
 * Service worker della pagina per iPhone: la fa aprire subito, anche con poca rete,
 * e mostra le notifiche che il PC manda quando la pagina è chiusa.
 */
import { archivio } from "./comune/archivio.js";

const VERSIONE = "arondrop-1.5.2";
const PAGINE = ["./","app.css","app.js","comune/archivio.js","comune/cifra.js","comune/collegamento.js","comune/corda.js","comune/elenco.js","comune/extra15.js","comune/fiducia.js","comune/formati.js","comune/gabarito.woff2","comune/mqtt.js","comune/postino.js","comune/rete.js","comune/scambio.js","comune/stile.css","icons/180.png","icons/192.png","icons/512.png","icons/32.png","lib/jsQR.js","manifest.webmanifest","scanner.js","assets/tabler/send.svg","assets/tabler/file-upload.svg","assets/tabler/settings.svg","assets/tabler/link.svg","assets/tabler/clipboard.svg","assets/tabler/device-laptop.svg","assets/tabler/device-mobile.svg","assets/tabler/photo.svg","assets/tabler/search.svg"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(VERSIONE)
      .then((c) => c.addAll(PAGINE.map((p) => new Request(p, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      const vecchie = (await caches.keys()).filter((n) => n.startsWith("arondrop-") && n !== VERSIONE);
      await Promise.all(vecchie.map((n) => caches.delete(n)));
      await self.clients.claim();
      if (vecchie.length) ricarica(); // senza attenderla: la pagina nuova aspetta che questa fase finisca
    })()
  );
});

/** Dopo un aggiornamento le pagine aperte passano subito alla versione nuova: la sicurezza non aspetta. */
async function ricarica() {
  for (const c of await self.clients.matchAll({ type: "window" })) c.navigate?.(c.url).catch(() => {});
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  const cerca = e.request.mode === "navigate" ? "./" : e.request;
  e.respondWith(caches.open(VERSIONE).then(async (c) => (await c.match(cerca, { ignoreSearch: true })) ?? fetch(e.request)));
});

self.addEventListener("push", (e) => {
  e.waitUntil(
    (async () => {
      let avviso = {};
      try {
        avviso = e.data.json();
      } catch {}
      const { titolo, corpo, voce } = avviso;
      if (typeof voce?.id === "string" && typeof voce.testo === "string") {
        // Il testo è già nella notifica: resta nell'elenco anche se nel frattempo il PC si spegne.
        await archivio
          .salvaVoce({ id: voce.id, verso: "giu", genere: "testo", stato: "fatto", quando: Date.now(), testo: voce.testo })
          .catch(() => {});
        for (const c of await self.clients.matchAll({ type: "window" })) c.postMessage("rileggi");
      }
      await self.registration.showNotification(titolo ?? "AronDrop", {
        body: corpo ?? "Il PC ti ha mandato qualcosa",
        icon: "icons/192.png",
        tag: voce?.id ?? "file",
      });
    })()
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    (async () => {
      const [aperta] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      return aperta ? aperta.focus() : self.clients.openWindow("./");
    })()
  );
});

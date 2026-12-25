import { leggiCodice } from "./comune/cifra.js";

/** jsQR è un vecchio modulo UMD: si carica solo quando serve davvero la fotocamera. */
function caricaLettore() {
  return (caricaLettore.promessa ??= new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = "lib/jsQR.js";
    s.onload = () => ok(window.jsQR);
    s.onerror = () => {
      caricaLettore.promessa = null;
      no(new Error("lettore non caricato"));
    };
    document.head.append(s);
  }));
}

/**
 * Cerca con la fotocamera un QR di AronDrop.
 * @param {HTMLVideoElement} video
 * @param {AbortSignal} segnale
 * @returns {Promise<{codice: string, impronta: string}|null>} oppure null se la ricerca è stata annullata
 */
export async function scansiona(video, segnale) {
  const flusso = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  try {
    const jsQR = await caricaLettore();
    video.srcObject = flusso;
    await video.play();
    const tela = document.createElement("canvas");
    const penna = tela.getContext("2d", { willReadFrequently: true });
    while (!segnale.aborted) {
      const lato = Math.min(video.videoWidth, video.videoHeight);
      if (lato) {
        // Solo il quadrato centrale, quello che si vede, ridotto quanto basta per andare veloci.
        tela.width = tela.height = Math.min(lato, 640);
        penna.drawImage(
          video,
          (video.videoWidth - lato) / 2,
          (video.videoHeight - lato) / 2,
          lato,
          lato,
          0,
          0,
          tela.width,
          tela.height
        );
        const { data } = penna.getImageData(0, 0, tela.width, tela.height);
        const trovato = jsQR(data, tela.width, tela.height, { inversionAttempts: "dontInvert" });
        const codice = trovato && leggiCodice(trovato.data);
        if (codice) return codice;
      }
      await new Promise((ok) => setTimeout(ok, 120));
    }
    return null;
  } finally {
    for (const t of flusso.getTracks()) t.stop();
    video.srcObject = null;
  }
}

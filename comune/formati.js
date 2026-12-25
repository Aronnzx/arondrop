const numero = new Intl.NumberFormat("it", { maximumFractionDigits: 1 });

export function misura(byte) {
  if (byte < 1000) return `${byte} byte`;
  const unita = ["kB", "MB", "GB", "TB"];
  let i = -1;
  do {
    byte /= 1000;
    i++;
  } while (byte >= 999.5 && i < unita.length - 1);
  return `${byte >= 100 || i === 0 ? Math.round(byte) : numero.format(byte)} ${unita[i]}`;
}

export function mancano(secondi) {
  if (!Number.isFinite(secondi)) return "";
  if (secondi < 60) return `${Math.max(1, Math.round(secondi))} s`;
  if (secondi < 3600) return `${Math.round(secondi / 60)} min`;
  return `${numero.format(secondi / 3600)} h`;
}

export function orario(quando) {
  const d = new Date(quando);
  const oggi = new Date().toDateString() === d.toDateString();
  const ora = d.toLocaleTimeString("it", { hour: "2-digit", minute: "2-digit" });
  return oggi ? ora : `${d.toLocaleDateString("it", { day: "numeric", month: "short" })}, ${ora}`;
}

/** L'indirizzo web contenuto in un testo, solo se il testo è tutto lì. */
export function link(testo) {
  const t = testo.trim();
  if (!/^https?:\/\/\S+$/i.test(t)) return null;
  try {
    return new URL(t).href;
  } catch {
    return null;
  }
}

export function estensione(nome) {
  const trovata = /\.([^.]{1,5})$/.exec(nome);
  return trovata ? trovata[1].toUpperCase() : "FILE";
}

/** Toglie da un nome di file ricevuto tutto ciò che potrebbe uscire dalla cartella o ingannare chi legge. */
export function nomeSicuro(nome) {
  let n = String(nome ?? "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")
    .replace(/[\\/:*?"<>|~%]/g, "_")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = "_" + n;
  if (n.length > 120) {
    const fine = /\.[^.]{1,10}$/.exec(n)?.[0] ?? "";
    n = n.slice(0, 120 - fine.length) + fine;
  }
  return n || "file";
}

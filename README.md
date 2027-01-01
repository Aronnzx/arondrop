# AronDrop, pagina per iPhone

La parte per iPhone di AronDrop: testi, link e file tra iPhone e PC, direttamente e cifrati.
Si usa insieme all'estensione AronDrop per Brave, che mostra il codice QR per collegarsi.

Pagina online: https://aronnzx.github.io/arondrop/

- Sito statico: qui c'è solo il codice della pagina, uguale per tutti. Nessun file, testo o chiave passa da GitHub.
- Entrano solo i dispositivi approvati a mano sul PC. Il codice QR vale per un solo abbinamento e scade.
- Ogni dispositivo ha una chiave privata non estraibile; la connessione parte solo dopo una stretta di
  mano che autentica entrambi (ECDH P-256, impegno sul numero di conferma, impronte DTLS firmate).
- I file passano da un dispositivo all'altro con WebRTC. Tre relay MQTT pubblici servono solo a farli
  trovare e vedono pacchetti cifrati con AES-256-GCM.

Licenze di terze parti nella cartella `lib`: jsQR (Apache 2.0) e il font Gabarito (SIL Open Font).

## Candidata 1.5.0 (1 gennaio 2027)

Aggiornamento della pagina PWA basato sul commit 1.4 `9322305`. Il repository pubblico e la versione operativa non sono stati modificati. La sorgente dell'estensione Brave/Windows **non è inclusa** nel repository: questo pacchetto non è un aggiornamento dell'estensione.

### Funzioni implementate

- Nuova interfaccia Liquid Glass blu, contrasto migliorato, layout adattivo e modalità movimento ridotto; icone alleggerite.
- Ricerca dei trasferimenti correnti per testo, link, nome, tipo e cartella.
- Preferiti e cartelle locali; memorizzazione facoltativa dei soli ID ed etichette; non estende la conservazione dei file di 24 ore.
- Prompt Builder con modelli locali, nessun servizio AI o API a pagamento; copia o inserimento consapevole nella bozza.
- Appunti iPhone nella bozza su gesto esplicito, richiesta appunti PC con il protocollo esistente; invio manuale e copiare il testo ricevuto. Non è una sincronizzazione continua del clipboard di sistema.
- Selezione multipla e drag & drop; coda di trasferimento esistente; anteprime di immagini/video/audio/testo e apertura PDF riconosciuto nel viewer del browser quando supportato. Nessun rendering HTML/SVG attivo.
- Condivisione in uscita di testo tramite Web Share dove supportata, con fallback copia. La ricezione tramite menu Condividi di iOS non è stata implementata come share extension nativa.
- QR pairing, WebRTC, protezione del collegamento e notifica push esistenti conservati. I file viaggiano direttamente quando WebRTC li collega; la segnalazione usa ancora i relay MQTT esistenti. Non si dichiara trasferimento LAN interamente offline.
- Cache PWA aggiornata; include modulo 1.5 e icone originali riconoscibili.

### Verifiche

`node --test tests/*.mjs` (Node 22+): 19 verifiche, incluse fixture DOM e integrità del protocollo, storage, QR, notifiche, identità PWA e CSP. `node --check` per tutti i moduli e `git diff --check` superati sullo stage.

Per una prova grafica locale, servire la cartella da localhost o HTTPS. Il test browser facoltativo `node tests/ui-browser-qa.cjs` richiede Playwright e Chromium; si può specificare `ARONDROP_PLAYWRIGHT` e `ARONDROP_BROWSER` se già installati. La connessione Windows/iPhone fisica, i permessi clipboard/QR su Safari, il Web Share e i trasferimenti non sono stati verificati end-to-end: il PC era offline e Chromium di test non era disponibile. **Non pubblicare sulla pagina usata quotidianamente prima del test in coppia con l'estensione PC 1.4.0.** Per provare davvero conservando il pairing, usare un'origine di test separata e un abbinamento di test autorizzato; non riusare i dati reali in un ambiente diverso. Nessuna credenziale, cronologia utente o chiave è inclusa.

Originale preservato nel repository, backup separato `AronDrop-1.4.0-PWA-backup.zip`.

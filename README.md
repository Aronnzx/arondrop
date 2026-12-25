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

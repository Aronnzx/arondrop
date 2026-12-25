# AronDrop, pagina per iPhone

La parte per iPhone di AronDrop: testi, link e file tra iPhone e PC, direttamente e cifrati.
Si usa insieme all'estensione AronDrop per Brave, che mostra il codice QR per collegarsi.

Pagina online: https://aronnzx.github.io/arondrop/

- Sito statico, senza server e senza dati raccolti.
- Il codice di abbinamento sta dopo il `#` nell'indirizzo, quindi il browser non lo manda mai al sito.
- I file passano da un dispositivo all'altro con WebRTC. Tre relay MQTT pubblici servono solo a farli
  trovare e vedono pacchetti cifrati con AES-256-GCM.

Licenze di terze parti nella cartella `lib`: jsQR (Apache 2.0) e il font Gabarito (SIL Open Font).

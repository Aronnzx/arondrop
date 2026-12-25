/**
 * Servizi pubblici usati per far incontrare PC e iPhone.
 *
 * I relay MQTT vedono solo pacchetti cifrati su un canale dal nome casuale: servono a scambiarsi
 * i dati di connessione, poi i file viaggiano direttamente da un dispositivo all'altro.
 * Se ne usano tre insieme: ne basta uno funzionante.
 */
export const RELAY = [
  "wss://broker.emqx.io:8084/mqtt",
  "wss://broker.hivemq.com:8884/mqtt",
  "wss://test.mosquitto.org:8081/mqtt",
];

/** Dicono a ogni dispositivo il proprio indirizzo pubblico, utile fuori dalla stessa Wi-Fi. */
export const ICE = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];

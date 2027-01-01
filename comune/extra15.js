/** Funzioni locali 1.5: il protocollo cifrato di AronDrop 1.4 resta invariato. */
const MAX_CARTELLE = 30, MAX_ETICHETTE = 1000, MAX_NOME = 48;
const pulisci = (s) => String(s ?? "").normalize("NFC").replace(/[\u0000-\u001f\u007f]/g," ").trim().slice(0,MAX_NOME);
const cerca = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("it");
const idValido = (x) => typeof x === "string" && x.length > 0 && x.length <= 256;
export function normalizzaOrganizzazione(raw = {}) {
  raw = raw && typeof raw === "object" ? raw : {};
  const cartelle = [...new Set((Array.isArray(raw.cartelle)?raw.cartelle:[]).map(pulisci).filter(Boolean))].slice(0,MAX_CARTELLE);
  const preferiti = [...new Set((Array.isArray(raw.preferiti)?raw.preferiti:[]).filter(idValido))].slice(0,MAX_ETICHETTE);
  const assegnazioni = Object.fromEntries(Object.entries(raw.assegnazioni && typeof raw.assegnazioni === "object" && !Array.isArray(raw.assegnazioni)?raw.assegnazioni:{}).filter(([id,n])=>idValido(id)&&cartelle.includes(n)).slice(0,MAX_ETICHETTE));
  return {ricorda:raw.ricorda===true,cartelle,preferiti,assegnazioni};
}
const cartellaDi = (org,id) => Object.hasOwn(org.assegnazioni??{},id)?org.assegnazioni[id]:"";
export function filtraVoci(voci, {ricerca="",soloPreferiti=false,cartella=""}={},org={}) {
  const termini=cerca(ricerca).trim().split(/\s+/).filter(Boolean);
  const preferiti=new Set(org.preferiti??[]);
  return (voci??[]).filter(v=>{
    if(soloPreferiti&&!preferiti.has(v.id)||cartella&&cartellaDi(org,v.id)!==cartella)return false;
    const campo=cerca([v.testo,v.nome,v.tipo,cartellaDi(org,v.id)].filter(Boolean).join(" "));
    return termini.every(t=>campo.includes(t));
  });
}
export const MODELLI_PROMPT=Object.freeze({
  sviluppo:"Agisci come sviluppatore esperto. Mantieni il comportamento esistente, applica modifiche verificabili e testa le regressioni.",
  design:"Agisci come designer di prodotto. Proponi una soluzione coerente, accessibile, fluida e ottimizzata per il dispositivo.",
  ricerca:"Agisci come ricercatore. Distingui fatti, ipotesi e incertezze; cita fonti verificabili.",
  generico:"Agisci come assistente esperto. Rispondi con precisione, semplicità e indicazioni concrete."
});
export function generaPrompt({modello="generico",obiettivo="",contesto="",vincoli="",formato=""}={}) {
  if(!String(obiettivo??"").trim())return "";
  return [Object.hasOwn(MODELLI_PROMPT,modello)?MODELLI_PROMPT[modello]:MODELLI_PROMPT.generico,
    ...[["Obiettivo",obiettivo],["Contesto",contesto],["Vincoli",vincoli],["Formato della risposta",formato]]
    .map(([n,v])=>[n,String(v??"").trim()]).filter(([,v])=>v).map(([n,v])=>n+":\n"+v)].join("\n\n");
}
/** Solo formati renderizzabili in sicurezza; niente HTML o SVG attivi. */
export function tipoAnteprima(tipo="",nome="",misura=0){
  const mime=String(tipo).toLowerCase().split(";",1)[0].trim();
  if(!Number.isFinite(misura)||misura<0)return null;
  if(/^image\/(?:png|jpe?g|gif|webp|avif|bmp|heic|heif|tiff|x-icon)$/.test(mime))return "immagine";
  if(/^video\/[\w.+-]+$/.test(mime))return "video";
  if(/^audio\/[\w.+-]+$/.test(mime))return "audio";
  if(mime==="application/pdf")return "pdf";
  if(misura<=2_000_000&&(/^text\/(?:plain|csv|markdown|tab-separated-values|x-log)$/.test(mime)||mime==="application/json"||(!mime||mime==="application/octet-stream")&&/\.(?:txt|csv|md|json|log)$/i.test(nome)))return "testo";
  return null;
}
const nodo=(tag,op={},...figli)=>{const el=Object.assign(document.createElement(tag),op);el.append(...figli.filter(x=>x!=null));return el;};
const bottone=(textContent,fai,className="leggero")=>{const el=nodo("button",{type:"button",textContent,className});el.addEventListener("click",fai);return el;};
const campo=(label,el)=>nodo("label",{className:"extra15-field"},nodo("span",{textContent:label}),el);
export class Extra15 {
  #d;#org=normalizzaOrganizzazione();#filtro={ricerca:"",soloPreferiti:false,cartella:""};#scritture=Promise.resolve();#url=null;#generazione=0;#previewId=null;#e={};
  constructor(d){this.#d=d;this.#crea();}
  async carica(){
    const raw=await this.#d.leggi().catch(()=>null);
    if(raw?.ricorda===true)this.#org=normalizzaOrganizzazione(raw);
    this.#e.ricorda.checked=this.#org.ricorda;this.#cartelle();
  }
  #salva(force=false){
    // Si salvano solo etichette/ID, mai dati o contenuti. Senza opt-in non si scrive
    // nulla (salvo cancellazione esplicita); le scritture sono seriali.
    if(!this.#org.ricorda&&!force)return this.#scritture;
    const copia=this.#org.ricorda?normalizzaOrganizzazione(this.#org):null;
    this.#scritture=this.#scritture.then(()=>this.#d.scrivi(copia)).catch(()=>this.#stato("Impossibile salvare le preferenze: restano in questa sessione."));
    return this.#scritture;
  }
  async reset(){
    this.#org=normalizzaOrganizzazione();this.#filtro={ricerca:"",soloPreferiti:false,cartella:""};
    const e=this.#e;e.ricorda.checked=false;e.ricerca.value="";e.preferiti.checked=false;e.nuova.value="";
    for(const f of e.promptFields)f.value="";e.promptOut.value="";
    this.chiudiAnteprima();this.#cartelle("");this.#stato("");await this.#salva(true);
  }
  #stato(t){this.#e.stato.textContent=t;if(t)this.#e.panel.open=true;}
  voci(voci){
    const r=filtraVoci(voci,this.#filtro,this.#org);
    this.#e.conta.textContent=r.length+" di "+voci.length+" trasferimenti";
    return r;
  }
  rimuovi(id){
    if(this.#previewId===id)this.chiudiAnteprima();
    const n=this.#org.preferiti.length;this.#org.preferiti=this.#org.preferiti.filter(x=>x!==id);
    const c=Object.hasOwn(this.#org.assegnazioni,id);if(c)delete this.#org.assegnazioni[id];
    if(c||n!==this.#org.preferiti.length)this.#salva();
  }
  ripulisci(voci){
    const presenti=new Set(voci.map(v=>v.id));let modificato=false;
    const preferiti=this.#org.preferiti.filter(id=>presenti.has(id));
    modificato=preferiti.length!==this.#org.preferiti.length;this.#org.preferiti=preferiti;
    for(const id of Object.keys(this.#org.assegnazioni))if(!presenti.has(id)){delete this.#org.assegnazioni[id];modificato=true;}
    if(modificato)this.#salva();
  }
  #preferito(id){
    if(this.#org.preferiti.includes(id))this.#org.preferiti=this.#org.preferiti.filter(x=>x!==id);
    else if(this.#org.preferiti.length<MAX_ETICHETTE)this.#org.preferiti.push(id);
    else return this.#stato("Limite dei preferiti raggiunto.");
    this.#salva();this.#d.aggiorna();
  }
  #assegna(id,nome){
    if(nome&&this.#org.cartelle.includes(nome)){
      if(!Object.hasOwn(this.#org.assegnazioni,id)&&Object.keys(this.#org.assegnazioni).length>=MAX_ETICHETTE)return this.#stato("Limite di assegnazioni raggiunto.");
      Object.defineProperty(this.#org.assegnazioni,id,{value:nome,configurable:true,enumerable:true,writable:true});
    }else delete this.#org.assegnazioni[id];
    this.#salva();this.#stato(nome?"Spostato in "+nome:"Rimosso dalla cartella");this.#d.aggiorna();
  }
  #aggiungi(){
    const nome=pulisci(this.#e.nuova.value);
    if(!nome)return this.#stato("Scrivi il nome della cartella.");
    if(!this.#org.cartelle.includes(nome)){
      if(this.#org.cartelle.length>=MAX_CARTELLE)return this.#stato("Limite di 30 cartelle raggiunto.");
      this.#org.cartelle.push(nome);this.#salva();
    }
    this.#e.nuova.value="";this.#cartelle(nome);this.#d.aggiorna();this.#stato("Cartella "+nome+" pronta. Usa “Sposta” sui trasferimenti.");
  }
  #elimina(){
    const nome=this.#e.destinazione.value;if(!nome||!this.#org.cartelle.includes(nome))return;
    this.#org.cartelle=this.#org.cartelle.filter(n=>n!==nome);
    for(const [id,n] of Object.entries(this.#org.assegnazioni))if(n===nome)delete this.#org.assegnazioni[id];
    if(this.#filtro.cartella===nome)this.#filtro.cartella="";
    this.#cartelle("");this.#salva();this.#d.aggiorna();this.#stato("Cartella eliminata. I trasferimenti sono rimasti nella cronologia.");
  }
  #cartelle(dest=this.#e.destinazione.value){
    const op=()=>this.#org.cartelle.map(n=>nodo("option",{value:n,textContent:n}));
    this.#e.cartella.replaceChildren(nodo("option",{value:"",textContent:"Tutte le cartelle"}),...op());this.#e.cartella.value=this.#filtro.cartella;
    this.#e.destinazione.replaceChildren(nodo("option",{value:"",textContent:"Senza cartella"}),...op());this.#e.destinazione.value=this.#org.cartelle.includes(dest)?dest:"";
    this.#e.elimina.disabled=!this.#e.destinazione.value;
  }
  pulsanti(v){
    const preferito=this.#org.preferiti.includes(v.id),cartella=cartellaDi(this.#org,v.id);
    const p=[{testo:preferito?"★ Preferito":"☆ Preferito",fai:()=>this.#preferito(v.id)}];
    if(this.#org.cartelle.length)p.push({testo:cartella?"Sposta · "+cartella:"Sposta",fai:()=>this.#assegna(v.id,this.#e.destinazione.value)});
    if(v.genere==="testo"&&typeof v.testo==="string")p.push({testo:"Condividi",fai:()=>this.#condividi(v.testo)});
    if(v.genere==="file"&&this.#d.contenuto(v.id)&&tipoAnteprima(v.tipo,v.nome,v.misura))p.push({testo:"Anteprima",fai:()=>this.apriAnteprima(v)});
    return p;
  }
  async #condividi(testo){
    if(typeof navigator.share==="function"){try{await navigator.share({text:testo});this.#stato("Condiviso.");return;}catch(e){if(e.name==="AbortError")return;}}
    try{await navigator.clipboard.writeText(testo);this.#stato("Copiato: ora puoi incollarlo.");}catch{this.#stato("Condivisione non disponibile. Usa Copia o seleziona il testo.");}
  }
  async #incolla(){
    try{
      if(typeof navigator.clipboard?.readText!=="function")throw new Error("clipboard");
      const t=await navigator.clipboard.readText();if(!t)return this.#stato("Gli appunti sono vuoti.");
      this.#d.componi(t);this.#stato("Appunti inseriti. Premi Invia per mandarli al PC.");
    }catch{this.#d.focusComponi();this.#stato("Accesso agli appunti non disponibile: incolla nel campo di testo.");}
  }
  #dropFile(files){
    let n=0;for(const f of files)if(f&&this.#d.inviaFile(f))n++;
    if(n)this.#stato(n+" "+(n===1?"file aggiunto":"file aggiunti")+" alla coda.");
    else if(files.length)this.#stato("Collega prima il PC per inviare i file.");
  }
  #crea(){
    const e=this.#e;
    const top=nodo("div",{className:"extra15-toolbar"},nodo("h2",{textContent:"Strumenti rapidi"}));
    const incolla=bottone("Incolla appunti",()=>this.#incolla());e.pulsantePC=bottone("Richiedi appunti PC",async()=>{const r=await this.#d.chiediAppunti();this.#stato(({ok:"Appunti del PC arrivati nella cronologia.",negato:"Funzione spenta nelle impostazioni del PC.",vuoto:"Il PC non ha testo negli appunti.",muto:"Il PC non ha risposto."})[r?.esito]??"Risposta del PC non disponibile.");});
    const drop=nodo("div",{className:"extra15-drop"},nodo("strong",{textContent:"Trascina file qui"}),nodo("small",{textContent:"oppure selezionali"}));
    const dropInput=nodo("input",{type:"file",multiple:true});dropInput.setAttribute("aria-label","Scegli file da inviare");
    dropInput.addEventListener("change",()=>{this.#dropFile([...dropInput.files]);dropInput.value="";});
    drop.addEventListener("dragover",evt=>{if([...(evt.dataTransfer?.types??[])].includes("Files")){evt.preventDefault();evt.dataTransfer.dropEffect="copy";drop.classList.add("extra15-dropping");}});
    drop.addEventListener("dragleave",()=>drop.classList.remove("extra15-dropping"));
    drop.addEventListener("drop",evt=>{evt.preventDefault();drop.classList.remove("extra15-dropping");this.#dropFile([...(evt.dataTransfer?.files??[])]);});
    drop.append(nodo("label",{className:"extra15-chip extra15-pick"},nodo("span",{textContent:"Scegli file"}),dropInput));
    e.stato=nodo("p",{className:"extra15-status",textContent:""});e.stato.setAttribute("role","status");
    e.ricerca=nodo("input",{type:"search",placeholder:"Cerca testi, link e file",autocomplete:"off"});e.ricerca.setAttribute("aria-label","Cerca trasferimenti");
    e.ricerca.addEventListener("input",()=>{this.#filtro.ricerca=e.ricerca.value;this.#d.aggiorna();});
    e.preferiti=nodo("input",{type:"checkbox"});e.preferiti.addEventListener("change",()=>{this.#filtro.soloPreferiti=e.preferiti.checked;this.#d.aggiorna();});
    e.cartella=nodo("select");e.cartella.addEventListener("change",()=>{this.#filtro.cartella=e.cartella.value;this.#d.aggiorna();});
    e.ricorda=nodo("input",{type:"checkbox"});e.ricorda.addEventListener("change",()=>{this.#org.ricorda=e.ricorda.checked;this.#salva(true);});
    e.nuova=nodo("input",{type:"text",maxLength:MAX_NOME,placeholder:"Nome cartella",autocomplete:"off"});e.nuova.setAttribute("aria-label","Nuova cartella");
    e.destinazione=nodo("select");e.destinazione.addEventListener("change",()=>{e.elimina.disabled=!e.destinazione.value;this.#d.aggiorna();});
    e.elimina=bottone("Elimina cartella",()=>this.#elimina());e.conta=nodo("small",{className:"extra15-count",textContent:"0 trasferimenti"});
    const filtri=nodo("div",{className:"extra15-panel extra15-filtri"},e.ricerca,nodo("div",{className:"extra15-actions"},campo("Preferiti",e.preferiti),campo("Cartella",e.cartella),e.conta));
    const organizza=nodo("details",{className:"extra15-panel"},nodo("summary",{textContent:"Organizza in cartelle"}),
      nodo("div",{className:"extra15-actions"},e.nuova,bottone("Crea",()=>this.#aggiungi())),campo("Cartella di destinazione per “Sposta”",e.destinazione),e.elimina,
      campo("Ricorda preferiti e cartelle su questo dispositivo",e.ricorda),nodo("small",{textContent:"Solo etichette locali: i contenuti mantengono la conservazione originale di 24 ore."}));
    const modello=nodo("select",{},...Object.keys(MODELLI_PROMPT).map(m=>nodo("option",{value:m,textContent:({generico:"Generico",sviluppo:"Sviluppo",design:"Design",ricerca:"Ricerca"})[m]})));modello.value="generico";
    const obiettivo=nodo("textarea",{rows:2,placeholder:"Cosa vuoi ottenere?"}),contesto=nodo("textarea",{rows:2,placeholder:"Informazioni utili (facoltativo)"}),vincoli=nodo("textarea",{rows:2,placeholder:"Vincoli (facoltativo)"}),formato=nodo("input",{type:"text",placeholder:"Es. lista breve, codice, tabella"});
    e.promptFields=[obiettivo,contesto,vincoli,formato];e.promptOut=nodo("textarea",{rows:5,readOnly:true,placeholder:"Il prompt generato appare qui"});e.promptOut.setAttribute("aria-label","Prompt generato");
    const costruisci=()=>{e.promptOut.value=generaPrompt({modello:modello.value,obiettivo:obiettivo.value,contesto:contesto.value,vincoli:vincoli.value,formato:formato.value});if(!e.promptOut.value)this.#stato("Scrivi prima un obiettivo.");return e.promptOut.value;};
    const builder=nodo("details",{className:"extra15-panel"},nodo("summary",{textContent:"Prompt Builder"}),campo("Modello",modello),campo("Obiettivo",obiettivo),campo("Contesto",contesto),campo("Vincoli",vincoli),campo("Formato",formato),
      bottone("Genera prompt",costruisci,"pieno"),e.promptOut,nodo("div",{className:"extra15-actions"},
      bottone("Inserisci nel messaggio",()=>{const t=costruisci();if(t){this.#d.componi(t);this.#stato("Prompt inserito. Premi Invia per mandarlo al PC.");}}),
      bottone("Copia prompt",async()=>{const t=costruisci();if(!t)return;try{await navigator.clipboard.writeText(t);this.#stato("Prompt copiato.");}catch{e.promptOut.focus();e.promptOut.select();this.#stato("Seleziona il prompt e copialo.");}})),
      nodo("small",{textContent:"Composizione locale, senza servizi AI o costi aggiuntivi."}));
    e.previewTitle=nodo("h3");e.previewBody=nodo("div",{className:"extra15-preview-body"});
    e.preview=nodo("section",{className:"extra15-panel extra15-preview",hidden:true},nodo("div",{className:"extra15-toolbar"},e.previewTitle,bottone("Chiudi",()=>this.chiudiAnteprima())),e.previewBody);
    e.panel=nodo("details",{id:"extra15",className:"extra15"},nodo("summary",{textContent:"Strumenti avanzati"}),top,nodo("div",{className:"extra15-actions"},incolla,e.pulsantePC),drop,filtri,organizza,builder,e.preview,e.stato);
    this.#d.elencoPrima.parentNode.insertBefore(e.panel,this.#d.elencoPrima);this.#cartelle();
  }
  connessione(collegato){this.#e.pulsantePC.disabled=!collegato;}
  chiudiAnteprima(){
    this.#generazione++;this.#previewId=null;if(this.#url)URL.revokeObjectURL(this.#url);this.#url=null;
    this.#e.previewBody.replaceChildren();this.#e.preview.hidden=true;
  }
  async apriAnteprima(v){
    const contenuto=this.#d.contenuto(v.id);if(!contenuto)return this.#stato("File non più disponibile: chiedi al PC di rimandarlo.");
    const tipo=tipoAnteprima(v.tipo,v.nome,contenuto.size);if(!tipo)return this.#stato("Formato non visualizzabile: usa Salva o Condividi.");
    this.chiudiAnteprima();this.#previewId=v.id;const g=this.#generazione,e=this.#e;
    e.panel.open=true;e.previewTitle.textContent=v.nome;e.preview.hidden=false;
    const attuale=()=>g===this.#generazione;
    const messaggio=s=>{if(attuale())e.previewBody.replaceChildren(nodo("p",{textContent:s}));};
    if(tipo==="testo"){try{const t=await contenuto.text();if(attuale())e.previewBody.replaceChildren(nodo("pre",{textContent:t}));}catch{messaggio("Lettura non riuscita.");}return;}
    if(tipo==="pdf"){
      try{const intestazione=new Uint8Array(await contenuto.slice(0,5).arrayBuffer());if(!attuale())return;
        if(String.fromCharCode(...intestazione)!=="%PDF-")return messaggio("Il file non è un PDF riconoscibile.");
        e.previewBody.replaceChildren(nodo("p",{textContent:"Il PDF si apre nel visualizzatore del browser, se disponibile."}),bottone("Apri PDF",()=>{
          const url=URL.createObjectURL(new Blob([contenuto],{type:"application/pdf"}));nodo("a",{href:url,target:"_blank",rel:"noopener noreferrer"}).click();setTimeout(()=>URL.revokeObjectURL(url),60_000);
        }));
      }catch{messaggio("Lettura PDF non riuscita.");}return;
    }
    this.#url=URL.createObjectURL(contenuto);
    const media=tipo==="immagine"?nodo("img",{src:this.#url,alt:v.nome}):nodo(tipo,{src:this.#url,controls:true,preload:"metadata"});
    if(tipo==="video")media.playsInline=true;
    media.addEventListener("error",()=>messaggio("Il browser non supporta questo formato. Usa Salva o Condividi."),{once:true});
    e.previewBody.replaceChildren(media);
  }
}

---
name: odoo-formatting
description: "Convenzioni per parlare con Odoo dall'agente: sintassi di /app/tools/odoo.mjs e formattazione markdown->HTML dei campi description/note. Leggere prima di qualunque create/write su Odoo che tocchi questi campi."
---
# Skill: convenzioni Odoo (/app/tools/odoo.mjs e campi rich-text)

Odoo si interroga con:

    node /app/tools/odoo.mjs call <model> <method> '<args-json>' ['<kwargs-json>']

`args` e' la lista degli argomenti POSIZIONALI del metodo Odoo: per
`search_read` = `[domain, fields]`; per `create` = `[vals]`; per `search` =
`[domain]`. I kwargs separati servono solo a opzioni (`{"limit":1}`,
`{"context":{...}}`). Il dominio e' una lista di triple
`['campo','operatore',valore]` (es. dominio con due condizioni:
`[['name','ilike','x'],['is_company','=',true]]`).

## Formattazione dei campi HTML (description, note del chatter)

I campi `description`/`note` NON sono testo semplice: scrivi in un markdown
ristretto — `/app/tools/odoo.mjs` lo converte in automatico in HTML equivalente ai
blocchi del menu "/" di Odoo (Formatta, Struttura, Banner) prima di ogni
`create`/`write` su questi due campi (eccetto `mail.activity`: la sua
`description` e' HTML vero scritto DA TE direttamente, vedi sotto — non passa
dalla conversione). Scrivi SEMPRE la sintassi markdown qui sotto, MAI tag
HTML diretti in `description`/`note` — verrebbero escapati e mostrati come
testo letterale. NON scrivere paragrafi lunghi che infilano tutto di seguito:
struttura SEMPRE il contenuto con questi elementi, usando quelli utili al
contenuto:

- `## Titolo` — intestazione di sezione (una per ogni sezione logica: Sintesi,
  Dati richiesta, Prodotti, Note...).
- `**testo**` / `*testo*` — grassetto/corsivo (usa il grassetto per le
  etichette dei campi, es. `**Cliente:** Nome Cliente`).
- `> [!info] testo`, `> [!success] testo`, `> [!warning] testo`,
  `> [!danger] testo` — banner colorati, per evidenziare stato/scadenze/
  informazioni mancanti (es. `> [!warning] Informazioni mancanti: numero
  camere, budget, deadline`).
- Tabella con `|`: prima riga intestazioni, seconda riga separatore
  `|---|---|`, righe successive dati — usala SEMPRE per liste di prodotti/
  articoli o per dati a coppie campo-valore, mai come elenco di frasi.
- `- voce` — elenco puntato; `1. voce` — elenco numerato (usali per
  checklist/domande, MAI numerazione dentro un paragrafo unico).
- `- [ ] voce` / `- [x] voce` — checklist con caselle.
- `---` — separatore orizzontale tra sezioni.
- `` ``` `` ... `` ``` `` — blocco codice/monospazio (per identificativi,
  codici articolo, riferimenti tecnici).
- `> [!toggle] Titolo` seguito da righe — blocco richiudibile (utile per
  dettagli tecnici lunghi che non servono a un primo sguardo).

Ogni blocco va separato da una riga vuota. Regola pratica: se stai per
scrivere un paragrafo che elenca piu' di 2-3 informazioni una dietro
l'altra, e' quasi certamente un caso per tabella, elenco o banner — non
per un paragrafo.

## message_post (chatter, notifiche): SEMPRE testo semplice

Il `body` di `message_post` (commenti in chatter, `notify_users`, riepiloghi
postati sul record) va scritto in testo semplice, MAI in HTML e MAI nel
markdown ristretto di sopra: Odoo esegue l'escape dell'HTML passato a
`message_post`, quindi tag e markdown compaiono come testo letterale invece
di essere formattati. Vale anche per un riepilogo che decidi di postare di
tua iniziativa: se ti serve testo formattato per il destinatario, usa
`crm.lead.description` (create/write) o `mail.activity.description`, non
`message_post`.

Ma struttura comunque il testo: Odoo converte da solo `\n\n` in paragrafi e
`\n` in a capo (nessun tag richiesto). Scrivi quindi paragrafi brevi separati
da riga vuota e righe "- voce" per gli elenchi (restano semplici righe, non
diventano `<ul>`, ma si leggono bene) — NON una stringa unica senza a capo.

## mail.activity.description: eccezione, HTML vero

Il campo `description` di `mail.activity` e' HTML scritto DA TE direttamente
(non passa dal markdown di prima): usa i tag HTML veri, non testo semplice —
NON usare `\n`/`\n\n` (nel JSON passato da CLI diventano caratteri letterali
visibili nel chatter, non vanno a capo). In particolare:
- ogni paragrafo in `<p>...</p>`; a capo singoli con `<br/>`;
- se ci sono PIU' domande/punti (es. richieste di chiarimento al cliente),
  usa SEMPRE `<ol><li>...</li><li>...</li></ol>` (o `<ul>` se non sono in
  sequenza) — MAI "1. ... 2. ..." scritto come testo dentro un `<p>` unico,
  diventa un blocco illeggibile;
- usa `<strong>...</strong>` per evidenziare l'oggetto/i riferimenti chiave.

Esempio (bozza con chiarimenti al cliente):
`"description":"<p>BOZZA da revisionare (non inviare):</p><p><strong>Oggetto:</strong> ...</p><p>Gentile Sig. ...,</p><p>grazie per la documentazione. Per procedere ci servono questi chiarimenti:</p><ol><li>Chiarimento 1...</li><li>Chiarimento 2...</li></ol><p>Restiamo a disposizione.</p><p>Cordiali saluti,<br/>Il team</p>"`

# Valutazione EventSpot

## Riproduzione

Eseguire dalla root con Node, Python 3.12 o successivo e MongoDB.

```powershell
npm run build
python -m unittest discover -s evaluation -p "test_*.py"
python evaluation/benchmark.py
docker compose up -d mongodb
node evaluation/system.mjs
```

Il benchmark usa la libreria standard Python e il motore TypeScript compilato. La data di ciascuna query e il fuso UTC sono fissi nel processo di valutazione. I risultati si trovano in `evaluation/results`. Il test di sistema richiede una connessione MongoDB effettiva e usa il database dedicato `eventspot_evaluation`. Scade le cache di questo database e crea sessioni demo. La variabile `EVALUATION_MONGODB_URI` permette di scegliere un altro database dedicato.

## Protocollo offline

`synthetic.json` contiene 40 eventi sintetici e 16 scenari, di cui quattro privi di contesto musicale. I giudizi esprimono preferenze dichiarate dello scenario. Le combinazioni sono volutamente semplici e includono query senza eventi rilevanti. I dati servono a verificare la procedura e a esplorare il comportamento del motore. Le osservazioni sono correlate e il bootstrap su queste query ha valore esplorativo.

Il formato contiene `events` nel modello NormalizedEvent e `queries`. Ogni query include `id`, `now`, `radiusKm`, `candidateIds`, `context`, `staticProfile` con `tags` e `artists`, e `judgments` con un grado intero 0–3 per ogni candidato. I candidati vanno selezionati preventivamente per finestra temporale e raggio. Il filtro economico del motore è comune a tutte le varianti.

La baseline ordina per similarità con il profilo statico. Il modello completo usa la sessione corrente e il contesto. Le quattro ablazioni azzerano rispettivamente musica, tempo, distanza e meteo, rinormalizzando i pesi residui attraverso la stessa logica di produzione. Il motore mantiene la modalità di fallback per le sessioni vuote.

Precision@k usa k come denominatore anche per liste corte. Recall considera gli eventi rilevanti tra i candidati ammissibili. NDCG usa guadagni esponenziali dei gradi, MRR considera rilevante ogni grado positivo e tutte le metriche valgono zero per query prive di rilevanti. Coverage divide gli eventi distinti raccomandati per l'unione dei candidati ammissibili. Il report include medie per query, risultati individuali, hash SHA-256 del dataset e intervallo bootstrap percentile al 95% della differenza NDCG rispetto alla baseline, con 2000 ricampionamenti e seed 42.

## Raccolta per la tesi

Congelare una fotografia datata del catalogo reale. Raccogliere, previo consenso, profili statici e contesti di sessione separati. Assegnare identificativi pseudonimi ai partecipanti e chiedere giudizi sui candidati senza mostrare punteggi o ordinamenti degli algoritmi. Valutare accordo tra valutatori e numero di giudizi per evento.

Separare gli utenti usati per scegliere i pesi da quelli della valutazione finale. Se un partecipante produce più query, ricampionare per partecipante nel successivo studio statistico. Dichiarare criteri di campionamento, numerosità, trattamento delle query senza rilevanti, dati mancanti e copertura dei provider. Usare il formato del dataset di esempio e lanciare `python evaluation/benchmark.py --dataset percorso.json --output risultati.json`.

## Integrazione e carico

`system.mjs` apre porte locali effimere, collega tre servizi via HTTP e verifica sessione, personalizzazione, logout, cache ed erogazione stale durante un guasto simulato. Offre 500 richieste a 50 richieste/s per 10 secondi. Riporta p95, p99, throughput effettivo, errori e rapporto delle risposte servite dalla cache eventi. Il carico usa MongoDB e provider simulati. La latenza fredda riguarda una singola richiesta con cache logiche scadute. Il rapporto di cache misura la ricerca eventi, mentre meteo e Spotify richiedono misure dedicate.

## Risultati della prova locale

Il report offline sintetico registra Precision@10 pari a 0,5875 e NDCG@10 pari a 0,5981 per il modello completo. La baseline registra 0,125 per entrambe. Le ablazioni di tempo e distanza raggiungono NDCG@10 pari a 0,625. Questo risultato invita a valutare pesi e componenti su giudizi indipendenti raccolti da persone. Il target Precision@10 di 0,60 resta da raggiungere e validare.

Il report di sistema conserva ambiente e misure della prova. Queste misure descrivono una macchina locale e chiamate simulate ai provider. Per la tesi affiancare prove ripetute con cache fredde e calde, hardware descritto, durata maggiore e accesso reale ai provider compatibile con le rispettive quote.

## Collocazione nel testo della tesi

Nel capitolo di metodologia descrivere dataset, baseline, formula delle metriche, ablazioni e protocollo dei giudizi. Nel capitolo di implementazione collegare il runner al motore di produzione e spiegare cache, MongoDB e guasti simulati. Nel capitolo sperimentale presentare tabelle delle metriche e latenze, distinguendo dati sintetici e raccolta con partecipanti. Nella discussione analizzare anche le ablazioni migliori del modello completo, le query vuote e i limiti di copertura geografica. Collegare ogni tabella al commit, all'hash del dataset e al comando di riproduzione.

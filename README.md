# EventSpot

> **Context-Driven & Session-Based Live Music Recommender System**  
> Progetto di Tesi Triennale in Ingegneria Informatica — *Politecnico di Bari*

![Status](https://img.shields.io/badge/status-active%20development-6bb8d9)
![Architecture](https://img.shields.io/badge/architecture-3%20microservices-131417)
![Node](https://img.shields.io/badge/Node.js-22%20LTS-34d399)
![TypeScript](https://img.shields.io/badge/TypeScript-5%20strict-38bdf8)
![Privacy](https://img.shields.io/badge/GDPR-Privacy--by--Design-fbbf24)

**EventSpot** consiglia concerti ed eventi musicali dal vivo superando il paradigma statico basato sullo storico utente (*Pagano et al., ACM RecSys 2016*): estrae l'intento musicale immediato dalla sessione recente su **Spotify** e lo combina in tempo reale con **posizione GPS**, **slot temporale `weekday-hour`**, **meteo locale** e **budget**, offrendo una **mappa termica interattiva** e motivazioni *white-box* trasparenti.

📄 **Documenti di riferimento (Single Source of Truth):**
* [Product Requirements Document (`EventSpot_PRD.md`)](EventSpot_PRD.md)
* [Technical Requirements Document (`EventSpot_TRD.md`)](EventSpot_TRD.md)

---

<!-- SECTION: MILESTONES (Aggiorna lo stato cambiando una singola riga) -->
## Stato del Progetto

| Milestone | Modulo | Stato |
| :--- | :--- | :--- |
| `M0` | Monorepo npm workspaces, Docker Compose, `@eventspot/shared` | ✅ Completato |
| `M1` | `api-gateway` (OAuth 2.0 PKCE Spotify, AES-256-GCM, OpenAPI 3.1, RFC 9457) | ✅ Completato |
| `M2` | `ingestion-service` (Aggregator multi-provider, TTL MongoDB, Single-Flight, Bucket) | ✅ Completato |
| `M3` | `recommendation-service` (TF-IDF Cosine, `weekday-hour`, Haversine, Meteo, Explainability) | ✅ Completato |
| `M4` | Frontend React (OLED / Carta da Zucchero, Menu stile iOS, Mappa Termica Leaflet, `localStorage`) | ✅ Completato |
| `M5` | Evaluation Harness Python (`Precision@10`, `NDCG@10`, `MRR`, `Coverage`) & `k6` | 🔜 Prossimo step |

---

<!-- SECTION: FEATURES -->
## Funzionalità Principali

* **Scoring Context-Driven 4D ($C = \langle T_{\text{session}}, \text{slot}_{\text{now}}, \text{loc}_{\text{user}}, W_{\text{now}}, B_{\text{max}} \rangle$):**
  * **Similarità Semantica (`w₁ = 0.40`):** decadimento esponenziale sugli ultimi ascolti Spotify ($\lambda = 0.15$) + TF-IDF Cosine Similarity + boost diretto artista.
  * **Decadimento Spaziale (`w₃ = 0.30`):** distanza geodetica Haversine normalizzata rispetto al raggio $R_{\max}$ (`10–200 km`).
  * **Congruenza Temporale (`w₂ = 0.20`):** prossimità data + pattern `weekday-hour` (*Huang et al., 2020*).
  * **Compatibilità Meteo (`w₄ = 0.10`):** euristica venue `indoor` vs `outdoor` con Open-Meteo.
* **Fallback Spazio-Temporale (*Missing Context*):** senza sessione attiva su Spotify, azzera $w_1$ e rinormalizza su spazio, tempo e meteo (`0.55 / 0.30 / 0.15`).
* **Mappa Termica Interattiva:** layer Canvas gaussiano su mappa scura Leaflet (*Esri World Dark Gray Canvas*, senza API key) con modalità *Affinità Match* e *Densità Eventi*.
* **White-Box Explainability:** ogni card spiega in italiano il perché del suggerimento e permette di ispezionare i 4 sub-score.
* **Privacy-by-Design (GDPR):** zero storico ascolti salvato su server, token OAuth cifrati AES-256-GCM con TTL automatico 24h, `1` solo cookie tecnico `HttpOnly`, preferiti salvati solo nel `localStorage` del browser e pulsante di cancellazione immediata `DELETE /v1/auth/me`.

---

<!-- SECTION: ARCHITECTURE -->
## Architettura di Sistema

```mermaid
flowchart LR
  UI["React 19 SPA<br/>(iOS Tab Bar + Heatmap + localStorage)"] -->|HTTPS + HttpOnly Cookie| GW["1. api-gateway :3000<br/>OAuth PKCE / OpenAPI 3.1 / RFC 9457"]
  GW -->|HTTP + x-correlation-id| ING["2. ingestion-service :3001<br/>Multi-Provider Adapters + Cache"]
  GW -->|HTTP + ContextVector + Events| REC["3. recommendation-service :3002<br/>Stateless Scoring & Explainability"]
  ING --> DB[("MongoDB 7<br/>TTL Indexes (Ephemeral Data)")]
  GW --> DB
```

---

<!-- SECTION: PROVIDERS (Aggiorna aggiungendo una riga per nuovi adapter) -->
## Provider Dati e Chiavi API

| Servizio | Ruolo | Chiave richiesta (`.env`) | Stato |
| :--- | :--- | :--- | :--- |
| **Spotify Web API** | Ascolti recenti e generi artisti | `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | ✅ Attivo |
| **JamBase API v3** | Catalogo concerti live (multi-circuito) | `JAMBASE_API_KEY` | ✅ Attivo |
| **Last.fm API** | Fallback tag generi artisti | `LASTFM_API_KEY` *(opzionale)* | ✅ Attivo |
| **Open-Meteo API** | Meteo live e precipitazioni | *Nessuna chiave richiesta* | ✅ Attivo |
| **MusicBrainz / Deezer** | Fallback eventi / ritratti artisti | *Nessuna chiave richiesta* | ✅ Attivo |
| **Ticketmaster v2** | Catalogo discovery ufficiale | `TICKETMASTER_API_KEY` | ⏳ In attesa key |
| **JSON-LD & Organizer** | Feed club locali / `POST /v1/events/organizer` | `EVENT_FEED_URLS` *(opzionale)* | ✅ Predisposto |

> **Nota importante per Spotify OAuth locale:** Spotify vieta `localhost` nei Redirect URI. Usa sempre l'IP di loopback **`http://127.0.0.1:3000/v1/auth/callback`** nella Dashboard Spotify e apri il browser su **`http://127.0.0.1:5173/`**.

---

<!-- SECTION: QUICKSTART -->
## Avvio Rapido (Locale o Docker)

### Prerequisiti
* **Node.js 22 LTS** & **npm 10+**
* **MongoDB 7** in esecuzione locale su `mongodb://localhost:27017` (oppure **Docker Compose**)

### 1. Configurazione Ambiente
```bash
git clone https://github.com/gabrieledib04-max/Progetto-Tesi.git
cd Progetto-Tesi
cp .env.example .env
```
Compila `.env` con le tue API key (es. `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `JAMBASE_API_KEY`, `TICKETMASTER_API_KEY`) e imposta:
```env
MOCK_EXTERNAL_PROVIDERS=false
```

### 2. Installazione e Build
```bash
npm install
npm run build
```

### 3. Avvio dei Servizi in Locale (4 terminali)
```bash
npm run dev:recommendation   # Porta 3002
npm run dev:ingestion        # Porta 3001
npm run dev:gateway          # Porta 3000 (Swagger UI su /v1/docs)
npm run dev:frontend         # Porta 5173 (apri http://127.0.0.1:5173/)
```

### Alternativa con Docker Compose
```bash
docker compose up --build -d
```

---

<!-- SECTION: STRUCTURE -->
## Struttura del Monorepo

```text
EventSpot/
├── packages/shared/               # Tipi di dominio, costanti pesi e TTL condivisi
├── services/
│   ├── api-gateway/               # Entrypoint pubblico, Auth PKCE, Swagger OpenAPI 3.1
│   ├── ingestion-service/         # Adapter Spotify, JamBase, Ticketmaster, Open-Meteo, JSON-LD, Organizer
│   └── recommendation-service/    # Motore stateless TF-IDF, Haversine, Meteo, Explainability
├── frontend/                      # SPA React 19 + Vite + Tailwind + Leaflet Heatmap
├── evaluation/                    # (M5) Suite Python per validazione offline tesi
├── EventSpot_PRD.md               # Specifiche di prodotto e requisiti FURPS+
├── EventSpot_TRD.md               # Architettura tecnica, formule e contratti API
├── docker-compose.yml             # Orchestrazione container
└── .env.example                   # Template variabili d'ambiente
```

---

<!-- SECTION: TESTS -->
## Test e Verifica

```bash
# Esegue tutte le suite di test di integrazione e unit test
npm test --workspaces --if-present
```

* Documentazione interattiva API Gateway: `http://127.0.0.1:3000/v1/docs`

---

<!-- SECTION: REFERENCES -->
## Riferimenti Scientifici

1. Pagano, R., Cremonesi, P., Larson, M., Hidasi, B., Tikk, D., Karatzoglou, A., & Quadrana, M. (2016). *The Contextual Turn: From Context-Aware to Context-Driven Recommender Systems*. ACM RecSys.
2. Huang, C.-L., et al. (2020). *Event Recommendation in Event-Based Social Networks*. Electronics.

---

<!-- GUIDE FOR MAINTAINERS:
Per mantenere aggiornato questo README:
1. Modifica la tabella "Stato del Progetto" quando completi una milestone (es. M5).
2. Aggiorna la tabella "Provider Dati e Chiavi API" quando attivi Ticketmaster o nuovi adapter.
3. Lascia tutti i dettagli matematici e i contratti API dentro EventSpot_PRD.md / EventSpot_TRD.md per evitare duplicazioni.
-->

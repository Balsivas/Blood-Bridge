# Blood Bridge — Real-Time Emergency & Blood Donor Network

Blood Bridge connects patients in urgent need of blood with compatible, nearby voluntary donors and blood banks in real time. The backend is powered by Node.js with persistent SQLite storage (`node:sqlite`) and Server-Sent Events (SSE) for instant multi-device synchronization, paired with an accessible, mobile-friendly web interface.

---

## Features

### Real-Time Matching & Clinical Logic
- **ABO / Rh Blood Group Compatibility**: Automatically determines all suited donor blood groups for the requested component (`whole`, `prbc`, `platelets`, `plasma`) via `/api/compatibility` and `/api/match`.
- **Gender-Based Donation Cooldowns & Rankings**: Enforces a **90-day** cooldown after donation for Male/Other donors and **120 days** for Female donors, computing remaining waiting days, next eligible dates, and gap-between-donations rankings (`/api/donors/:id/cooldown`, `/api/donors/rankings`).
- **Nearest Blood Bank Stock & Live Updates**: Registered blood banks update unit inventories (`/api/blood-banks/:id/stock`), and patient searches prioritize the **3 nearest blood banks with compatible stock** first (`/api/blood-banks`).
- **Hospital-Verified Blood Requests**: Blocks fake or unverified requests (`403`) unless verified by a registered hospital account or hospital-linked OTP (`/api/requests`, `/api/otp/send`, `/api/otp/verify`).
- **e-RaktKosh District Search**: Provides district/state resolution and deep links to official e-RaktKosh blood availability portals (`/api/eraktkosh`).
- **Privacy-Safe Interactive Map**: Displays nearby blood banks and obfuscated donor locations within a `~1.5 km` privacy zone without exposing donor names, phone numbers, or exact addresses (`/api/map`).

### Accessibility, Multilingual UI & Guidance
- **Multilingual Support**: Full interface, forms, alerts, toasts, and notifications in **English**, **Telugu (`తెలుగు`)**, and **Hindi (`हिन्दी`)**.
- **Voice Assistance**: Built-in **Read aloud / Listen** button on screens, notifications, blood bank results, and matched requests with **Replay** and **Stop** controls in the active language (Web Speech API).
- **5-Step First-Time Onboarding**: Guided tutorial explaining registration, verified requests, smart matching/stock, privacy-safe map, and connecting with patients—with **Skip**, **Back**, **Next**, and **Replay**.
- **Mobile-Friendly & Accessible**: Responsive down to `360px` viewports without horizontal overflow, ARIA live error announcements, keyboard-accessible data tables, and preserved Blood Bridge high-contrast theme.

---

## Technologies Used

- **Runtime & Backend**: Node.js (`>= 22.13.0`, tested on `.node-version` `22.15.0` and Node `v26.15.1`), native `node:http`, `node:sqlite`, `node:crypto`, Server-Sent Events (`SSEHub`)
- **Frontend**: Single-file HTML5, CSS3 (responsive grid & custom properties), Vanilla JavaScript, Web Speech API (`SpeechSynthesis` / `SpeechRecognition`)
- **Testing & Benchmarking**: Built-in `node:test`, `node:assert/strict`, `--experimental-test-coverage`, and `node:perf_hooks`
- **Packaging & Deployment**: Docker / Docker Compose (`node:22.15.0-alpine`), Render ([render.yaml](render.yaml)), Vercel ([vercel.json](vercel.json))

---

## Installation & Setup

### Prerequisites
- **Node.js `>= 22.13.0`** (includes built-in `node:sqlite`; zero external npm dependencies required), **or**
- **Docker** / **Docker Compose** (for containerized one-command startup)

### Local Setup
1. Clone the repository and enter the project folder:
   ```bash
   git clone https://github.com/Balsivas/Blood-Bridge.git
   cd Blood-Bridge
   ```
2. *(Optional)* Copy `.env.example` to `.env` if you want custom ports, DB path, admin passcode hash, or live SMS/WhatsApp provider credentials:
   ```bash
   cp .env.example .env
   ```

---

## Environment Variables

No paid API keys are required to run locally or showcase the app—built-in defaults (`inapp` OTP/alert mode and local SQLite DB) work out of the box.

| Variable | Default | Required | Description |
| --- | --- | --- | --- |
| `PORT` | `3000` | No | HTTP server port |
| `HOST` | `0.0.0.0` (`.env.example`: `127.0.0.1`) | No | Bind address (`0.0.0.0` recommended in containers/cloud) |
| `DB_PATH` | `./data/bloodbridge.db` | No | Path to SQLite database file (`:memory:` for ephemeral tests) |
| `BB_PROVIDER` | `inapp` | No | Alert/OTP provider: `inapp`, `meta`, `fast2sms`, or `twilio` |
| `BB_ADMIN_PASS_SHA256` | *(built-in hash)* | No | SHA-256 hex digest of admin passcode |
| `CORS_ORIGIN` | `*` | No | Allowed `Access-Control-Allow-Origin` header value |
| `META_WA_TOKEN` | *(empty)* | Only if `BB_PROVIDER=meta` | Meta Cloud API bearer token |
| `META_WA_PHONE_ID` | *(empty)* | Only if `BB_PROVIDER=meta` | Meta WhatsApp Business phone number ID |
| `FAST2SMS_API_KEY` | *(empty)* | Only if `BB_PROVIDER=fast2sms` | Fast2SMS API authorization key |
| `TWILIO_ACCOUNT_SID` | *(empty)* | Only if `BB_PROVIDER=twilio` | Twilio Account SID |
| `TWILIO_AUTH_TOKEN` | *(empty)* | Only if `BB_PROVIDER=twilio` | Twilio Auth Token |
| `TWILIO_FROM` | *(empty)* | Only if `BB_PROVIDER=twilio` (SMS) | Twilio sender phone number |
| `TWILIO_WA_FROM` | *(empty)* | Only if `BB_PROVIDER=twilio` (WhatsApp) | Twilio WhatsApp sender (`whatsapp:+...`) |

---

## Commands to Start the Project (One-Command Setup)

### Option 1: Docker Compose (Recommended Container Setup)
```bash
docker compose up --build
```
Starts Blood Bridge at **http://localhost:3000**, persists SQLite data in `./data`, and configures an automatic `/api/health` container healthcheck.

### Option 2: Direct Node Start (`npm start` or Start Scripts)
- **Cross-platform (`npm`)**:
  ```bash
  npm start
  ```
- **Windows PowerShell** (if `.ps1` npm shims are blocked by ExecutionPolicy, use `npm.cmd start` or the bundled launcher):
  ```powershell
  ./start.ps1
  # or: npm.cmd start
  ```
- **Linux / macOS**:
  ```bash
  ./start.sh
  ```
- **Development Watch Mode**:
  ```bash
  npm run dev
  ```

Once started, open **http://localhost:3000**.

---

## Commands to Run Tests & Check Coverage

- **Run all unit, Phase-2, integration, and performance tests** (`backend/server.test.js` + `backend/phase2.test.js`):
  ```bash
  npm test
  # Windows PowerShell with restricted ExecutionPolicy: npm.cmd test
  ```
- **Run full test suite with Node coverage report**:
  ```bash
  npm run test:coverage
  # or: node --test --experimental-test-coverage backend/server.test.js backend/phase2.test.js
  ```
- **Run standalone 1,000-donor performance benchmark**:
  ```bash
  npm run test:perf
  # or: node backend/perf.js
  ```

### Observed Coverage Results (`node --test --experimental-test-coverage`)
Measured across **20 / 20 passing tests** in `backend/server.test.js` and `backend/phase2.test.js`:

| Module | Line % | Branch % | Function % |
| --- | ---: | ---: | ---: |
| `backend/blood-logic.js` | 92.86% | 64.84% | 100.00% |
| `backend/config.js` | 100.00% | 66.67% | 100.00% |
| `backend/constants.js` | 98.62% | 72.97% | 97.44% |
| `backend/db.js` | 93.58% | 51.75% | 93.10% |
| `backend/perf.js` | 92.12% | 80.00% | 71.43% |
| `backend/providers.js` | 100.00% | 90.00% | 100.00% |
| `backend/seed.js` | 99.81% | 84.21% | 96.00% |
| `backend/server.js` | 91.33% | 67.26% | 86.05% |
| `backend/sse.js` | 87.14% | 80.00% | 83.33% |
| **All Backend Files** | **94.23%** | **68.49%** | **92.70%** |

---

## Performance Testing Results

Evaluated via `npm run test:perf` (`node backend/perf.js`) with **1,000 synthetic donors** loaded in SQLite:

| Benchmark | Target | Measured Result | Status |
| --- | --- | ---: | --- |
| `ranked()` match across 1,000 donors | `< 1,000 ms` | **1.08 ms** | Pass |
| `rankDonorsByCooldown()` across 1,000 donors | `< 1,000 ms` | **0.31 ms** | Pass |
| HTTP `GET /api/match` across 1,000 SQLite donors | `< 1,000 ms` | **17.79 ms** | Pass |
| End-to-end `POST /api/requests` + donor/patient notes + outbox + SSE push delivery | `< 10,000 ms` | **11.42 ms** | Pass |

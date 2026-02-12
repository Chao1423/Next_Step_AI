# FastAPI + React Data Visualization Dashboard

Project structure for a dashboard app using:
- FastAPI backend
- React frontend (Vite)
- SQLite database stored in `data/dashboard.db`

## Structure

- `backend/` API, data model, CSV-to-SQLite seeding
- `frontend/` dashboard UI (KPIs + charts)
- `data/` source CSVs and generated SQLite database

## Backend setup

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --reload-dir app --reload-exclude '.venv/**' --reload-exclude '**/.venv/**' --reload-exclude '**/site-packages/**'
```

Backend runs on `http://127.0.0.1:8000`.

Notes:
- On first startup, the backend creates `data/dashboard.db` and seeds it from `data/transactions.csv`.
- Optional: limit seed size with `SEED_MAX_ROWS` (default `200000`).

## Frontend setup

```bash
cd frontend
npm install
npm run dev
```

Frontend runs on `http://127.0.0.1:3000` and calls backend APIs.

## API endpoints

- `GET /api/health`
- `GET /api/overview`
- `GET /api/sales-trend`
- `GET /api/control-tower-data`

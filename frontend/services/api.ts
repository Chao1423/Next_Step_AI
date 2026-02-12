import { Client, Product, Stock, Transaction } from '../types';

const API_BASE = 'http://127.0.0.1:8000';

export interface ControlTowerDataResponse {
  clients: Client[];
  products: Product[];
  stocks: Stock[];
  transactions: Transaction[];
}

export interface AnalysisKpisResponse {
  latest_date: string;
  earliest_date: string;
  days: number;
  country: string;
  segment: string;
  revenue_current: number;
  revenue_previous: number;
  revenue_change_pct: number;
  churn_threshold_days: number;
  clients_total: number;
  clients_eligible: number;
  clients_churned: number;
  churn_rate: number;
  repeat_rate: number;
  stock_alerts: number;
  transactions_current: number;
}

export interface AnalysisChartsResponse {
  latest_date: string;
  days: number;
  country: string;
  segment: string;
  country_options: string[];
  segment_options: string[];
  qini_curve: Array<{ name: string; model: number; random: number }>;
  seasonality: Array<{ name: string; value: number }>;
  stockout_rate: Array<{ name: string; rate: number }>;
  ai_drivers: Array<{ name: string; value: number }>;
  strategic_client_potential: Array<{ name: string; count: number; fill: string }>;
  repurchase_cycle: Array<{ name: string; count: number }>;
  category_transition: {
    categories: string[];
    matrix: Array<{ from: string; to: string; prob: number }>;
  };
}

export async function fetchControlTowerData(
  signal?: AbortSignal,
  maxClients = 80,
  maxTransactions = 8000
): Promise<ControlTowerDataResponse> {
  const response = await fetch(
    `${API_BASE}/api/control-tower-data?max_clients=${maxClients}&max_transactions=${maxTransactions}`,
    {
      signal,
      cache: 'no-store',
    }
  );
  if (!response.ok) {
    throw new Error(`Backend error: ${response.status}`);
  }
  return response.json();
}

export async function fetchAnalysisKpis(
  days: 30 | 90 | 180,
  country: string,
  segment: string,
  signal?: AbortSignal
): Promise<AnalysisKpisResponse> {
  const params = new URLSearchParams({
    days: String(days),
    country,
    segment,
  });
  const response = await fetch(`${API_BASE}/api/analysis-kpis?${params.toString()}`, {
    signal,
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(`KPI backend error: ${response.status}`);
  }
  return response.json();
}

export async function fetchAnalysisCharts(
  days: 30 | 90 | 180,
  country: string,
  segment: string,
  signal?: AbortSignal
): Promise<AnalysisChartsResponse> {
  const params = new URLSearchParams({
    days: String(days),
    country,
    segment,
  });
  const response = await fetch(`${API_BASE}/api/analysis-charts?${params.toString()}`, {
    signal,
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(`Charts backend error: ${response.status}`);
  }
  return response.json();
}

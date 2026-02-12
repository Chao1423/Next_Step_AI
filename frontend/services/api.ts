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
  revenue_concentration: Array<{ name: string; share_pct: number; cumulative_pct: number }>;
  repurchase_timing: Array<{ name: string; count: number }>;
  loyalty_churn_balance: Array<{ name: string; count: number }>;
  category_preference: Array<{ name: string; revenue: number; transactions: number; share_pct: number }>;
  next_purchase_transition: {
    categories: string[];
    matrix: Array<{ from: string; to: string; prob: number }>;
  };
  stock_impact_conversion: Array<{
    name: string;
    sku_count: number;
    tx_count: number;
    buyers_per_sku: number;
    tx_share_pct: number;
  }>;
  value_risk_opportunity: Array<{ name: string; value: number }>;
  action_insight: string;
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

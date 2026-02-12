import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Briefcase, Clock, Filter, Grid, Target } from 'lucide-react';
import { Client, Country, Product, Stock, Transaction, ClientSegment } from '../types';
import { getReferenceDate } from '../services/engine';
import {
  AnalysisChartsResponse,
  AnalysisKpisResponse,
  fetchAnalysisCharts,
  fetchAnalysisKpis,
} from '../services/api';

interface AnalysisWindowProps {
  clients: Client[];
  products: Product[];
  stocks: Stock[];
  transactions: Transaction[];
  selectedCountry: Country | 'ALL';
  setCountry: (c: Country | 'ALL') => void;
  baselineComparison: { coverage: number; diversity: number; safety: number };
  personalizedComparison: { coverage: number; diversity: number; safety: number };
}

const formatCurrency = (val: number) =>
  `EUR ${val.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

const UnavailableChart: React.FC = () => (
  <div className="h-full flex items-center justify-center text-xs font-semibold text-slate-400 uppercase tracking-wide">
    Unavailable
  </div>
);

export const AnalysisWindow: React.FC<AnalysisWindowProps> = ({
  clients,
  products,
  stocks,
  transactions,
  selectedCountry,
  setCountry,
  baselineComparison,
  personalizedComparison,
}) => {
  const [selectedSegment, setSelectedSegment] = useState<ClientSegment | 'ALL'>('ALL');
  const [timeRange, setTimeRange] = useState<30 | 90 | 180>(90);
  const [dbKpis, setDbKpis] = useState<AnalysisKpisResponse | null>(null);
  const [dbCharts, setDbCharts] = useState<AnalysisChartsResponse | null>(null);
  const [kpiError, setKpiError] = useState('');
  const [chartsError, setChartsError] = useState('');

  const countryOptions = useMemo(() => {
    const set = new Set(clients.map((c) => c.ClientCountry));
    return Array.from(set).sort();
  }, [clients]);

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    products.forEach((p) => map.set(p.ProductID, p));
    return map;
  }, [products]);

  const clientById = useMemo(() => {
    const map = new Map<string, Client>();
    clients.forEach((c) => map.set(c.ClientID, c));
    return map;
  }, [clients]);

  const refDate = useMemo(() => getReferenceDate(transactions), [transactions]);
  const startDate = useMemo(
    () => new Date(refDate.getTime() - timeRange * 24 * 3600 * 1000),
    [refDate, timeRange]
  );

  const filteredClients = useMemo(() => {
    return clients.filter((c) => {
      if (selectedCountry !== 'ALL' && c.ClientCountry !== selectedCountry) return false;
      if (selectedSegment !== 'ALL' && c.ClientSegment !== selectedSegment) return false;
      return true;
    });
  }, [clients, selectedCountry, selectedSegment]);

  const filteredClientIdSet = useMemo(() => new Set(filteredClients.map((c) => c.ClientID)), [filteredClients]);

  const allClientTransactions = useMemo(
    () => transactions.filter((t) => filteredClientIdSet.has(t.ClientID)),
    [transactions, filteredClientIdSet]
  );

  const windowTransactions = useMemo(
    () => allClientTransactions.filter((t) => new Date(t.Date) >= startDate),
    [allClientTransactions, startDate]
  );

  const txByClient = useMemo(() => {
    const map = new Map<string, Transaction[]>();
    allClientTransactions.forEach((tx) => {
      const prev = map.get(tx.ClientID);
      if (prev) prev.push(tx);
      else map.set(tx.ClientID, [tx]);
    });
    map.forEach((arr) => arr.sort((a, b) => new Date(a.Date).getTime() - new Date(b.Date).getTime()));
    return map;
  }, [allClientTransactions]);

  const revenueFromTx = (tx: Transaction) => {
    if (typeof tx.SalesNetAmountEuro === 'number') return tx.SalesNetAmountEuro;
    const p = productById.get(tx.ProductID);
    const qty = typeof tx.Quantity === 'number' ? tx.Quantity : 1;
    return p ? p.Price * qty : 0;
  };

  const monthlyRevenue = useMemo(() => {
    const monthMap = new Map<string, number>();
    windowTransactions.forEach((tx) => {
      const d = new Date(tx.Date);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthMap.set(key, (monthMap.get(key) || 0) + revenueFromTx(tx));
    });
    return Array.from(monthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-12)
      .map(([name, value]) => ({ name, value: Math.round(value) }));
  }, [windowTransactions]);

  const seasonalityDataLocal = useMemo(() => {
    const counts = Array(7).fill(0);
    windowTransactions.forEach((tx) => {
      counts[new Date(tx.Date).getDay()] += 1;
    });
    const labels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return [1, 2, 3, 4, 5, 6, 0].map((i) => ({ name: labels[i], value: counts[i] }));
  }, [windowTransactions]);

  const stockoutByCountryLocal = useMemo(() => {
    return countryOptions.map((country) => {
      const rows = stocks.filter((s) => s.StoreCountry === country);
      const oos = rows.filter((s) => s.Quantity === 0).length;
      const rate = rows.length ? (oos / rows.length) * 100 : 0;
      return { name: country, rate: Math.round(rate) };
    });
  }, [stocks, countryOptions]);

  const categoryRevenue = useMemo(() => {
    const map = new Map<string, number>();
    windowTransactions.forEach((tx) => {
      const p = productById.get(tx.ProductID);
      if (!p) return;
      map.set(p.Category, (map.get(p.Category) || 0) + revenueFromTx(tx));
    });
    return Array.from(map.entries())
      .map(([name, value]) => ({ name, value: Math.round(value) }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [windowTransactions, productById]);

  const strategicSegmentsLocal = useMemo(() => {
    const values = filteredClients.map((c) => {
      const cTx = txByClient.get(c.ClientID) || [];
      const spend = cTx.reduce((s, tx) => s + revenueFromTx(tx), 0);
      const freq = cTx.length;
      const last = cTx.length ? new Date(cTx[cTx.length - 1].Date) : null;
      const recency = last ? (refDate.getTime() - last.getTime()) / (1000 * 3600 * 24) : 999;
      return { spend, freq, recency };
    });

    const spendMedian = values.length
      ? [...values].sort((a, b) => a.spend - b.spend)[Math.floor(values.length / 2)].spend
      : 0;

    let cashRockets = 0;
    let hiddenTreasures = 0;
    let newbies = 0;
    let general = 0;

    filteredClients.forEach((c) => {
      const cTx = txByClient.get(c.ClientID) || [];
      const spend = cTx.reduce((s, tx) => s + revenueFromTx(tx), 0);
      const last = cTx.length ? new Date(cTx[cTx.length - 1].Date) : null;
      const recency = last ? (refDate.getTime() - last.getTime()) / (1000 * 3600 * 24) : 999;

      if (cTx.length < 2) newbies += 1;
      else if (spend >= spendMedian && recency <= 90) cashRockets += 1;
      else if (spend >= spendMedian) hiddenTreasures += 1;
      else general += 1;
    });

    return [
      { name: 'Cash Rockets', count: cashRockets, fill: '#10b981' },
      { name: 'Hidden Treasures', count: hiddenTreasures, fill: '#f59e0b' },
      { name: 'Newbies', count: newbies, fill: '#3b82f6' },
      { name: 'General', count: general, fill: '#94a3b8' },
    ];
  }, [filteredClients, txByClient, refDate]);

  const repurchaseHistogramLocal = useMemo(() => {
    const bins = [
      { name: '0-30d', count: 0 },
      { name: '31-60d', count: 0 },
      { name: '61-90d', count: 0 },
      { name: '90d+', count: 0 },
    ];

    filteredClients.forEach((c) => {
      const cTx = txByClient.get(c.ClientID) || [];
      for (let i = 1; i < cTx.length; i++) {
        const delta =
          (new Date(cTx[i].Date).getTime() - new Date(cTx[i - 1].Date).getTime()) / (1000 * 3600 * 24);
        if (delta <= 30) bins[0].count += 1;
        else if (delta <= 60) bins[1].count += 1;
        else if (delta <= 90) bins[2].count += 1;
        else bins[3].count += 1;
      }
    });

    return bins;
  }, [filteredClients, txByClient]);

  useEffect(() => {
    const controller = new AbortController();
    setDbKpis(null);
    setKpiError('');
    fetchAnalysisKpis(
      timeRange,
      selectedCountry === 'ALL' ? 'ALL' : selectedCountry,
      selectedSegment === 'ALL' ? 'ALL' : selectedSegment,
      controller.signal
    )
      .then((data) => {
        setDbKpis(data);
        setKpiError('');
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setDbKpis(null);
        setKpiError('KPI service unavailable');
      });
    return () => controller.abort();
  }, [timeRange, selectedCountry, selectedSegment]);

  useEffect(() => {
    const controller = new AbortController();
    setDbCharts(null);
    setChartsError('');
    fetchAnalysisCharts(
      timeRange,
      selectedCountry === 'ALL' ? 'ALL' : selectedCountry,
      selectedSegment === 'ALL' ? 'ALL' : selectedSegment,
      controller.signal
    )
      .then((data) => {
        setDbCharts(data);
        setChartsError('');
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setDbCharts(null);
        setChartsError('Chart data service unavailable');
      });
    return () => controller.abort();
  }, [timeRange, selectedCountry, selectedSegment]);

  const hasKpiData = dbKpis !== null;
  const revenueValue = dbKpis?.revenue_current ?? null;
  const revenuePrevious = dbKpis?.revenue_previous ?? null;
  const revenueChangePct = dbKpis?.revenue_change_pct ?? null;
  const churnRateValue = dbKpis?.churn_rate ?? null;
  const repeatRateValue = dbKpis?.repeat_rate ?? null;
  const stockAlertsValue = dbKpis?.stock_alerts ?? null;
  const transactionsCurrentValue = dbKpis?.transactions_current ?? null;
  const uiCountryOptions = dbCharts?.country_options ?? countryOptions;
  const uiSegmentOptions = dbCharts?.segment_options ?? ['LOYAL', 'TOP', 'PROSPECT', 'INACTIVE_1Y'];
  const qiniData = dbCharts?.qini_curve ?? [];
  const seasonalityData = dbCharts?.seasonality ?? [];
  const stockoutByCountry = dbCharts?.stockout_rate ?? [];
  const aiDrivers = dbCharts?.ai_drivers ?? [];
  const strategicSegments = dbCharts?.strategic_client_potential ?? [];
  const repurchaseHistogram = dbCharts?.repurchase_cycle ?? [];
  const transitionMatrix = dbCharts?.category_transition ?? { categories: [], matrix: [] };

  const transitionMatrixLocal = useMemo(() => {
    const categories = Array.from(new Set(products.map((p) => p.Category))).sort();
    const matrix: Array<{ from: string; to: string; prob: number }> = [];
    if (!categories.length) return { categories: [], matrix };

    const counts: Record<string, Record<string, number>> = {};
    categories.forEach((from) => {
      counts[from] = {} as Record<string, number>;
      categories.forEach((to) => {
        counts[from][to] = 0;
      });
    });

    filteredClients.forEach((c) => {
      const cTx = txByClient.get(c.ClientID) || [];
      for (let i = 0; i < cTx.length - 1; i++) {
        const p1 = productById.get(cTx[i].ProductID);
        const p2 = productById.get(cTx[i + 1].ProductID);
        if (!p1 || !p2) continue;
        if (counts[p1.Category] && counts[p1.Category][p2.Category] !== undefined) {
          counts[p1.Category][p2.Category] += 1;
        }
      }
    });

    categories.forEach((from) => {
      const rowSum = Object.values(counts[from]).reduce((a, b) => a + b, 0);
      categories.forEach((to) => {
        const prob = rowSum > 0 ? (counts[from][to] || 0) / rowSum : 0;
        matrix.push({ from, to, prob });
      });
    });

    return { categories, matrix };
  }, [filteredClients, txByClient, productById, products]);

  const gainCurveLocal = useMemo(() => {
    const clientsWithScore = filteredClients.map((c) => {
      const cTx = txByClient.get(c.ClientID) || [];
      const value = cTx.reduce((s, tx) => s + revenueFromTx(tx), 0);
      return { id: c.ClientID, value };
    });

    clientsWithScore.sort((a, b) => b.value - a.value);
    const total = clientsWithScore.length || 1;
    const avg = clientsWithScore.reduce((s, c) => s + c.value, 0) / total;

    const points: Array<{ name: string; model: number; random: number }> = [];
    for (let i = 0; i <= 10; i++) {
      const pct = i * 10;
      const count = Math.floor((pct / 100) * total);
      const model = clientsWithScore.slice(0, count).reduce((s, c) => s + c.value, 0);
      const random = count * avg;
      points.push({ name: `${pct}%`, model: Math.round(model), random: Math.round(random) });
    }
    return points;
  }, [filteredClients, txByClient]);

  const hasGainCurveData = qiniData.some((d) => d.model > 0 || d.random > 0);
  const hasSeasonalityData = seasonalityData.some((d) => d.value > 0);
  const hasStockoutData = stockoutByCountry.length > 0;
  const hasAIDriversData = aiDrivers.some((d) => d.value !== 0);
  const hasStrategicSegmentData = strategicSegments.some((d) => d.count > 0);
  const hasRepurchaseData = repurchaseHistogram.some((d) => d.count > 0);
  const hasTransitionData =
    transitionMatrix.categories.length > 0 && transitionMatrix.matrix.some((cell) => cell.prob > 0);

  return (
    <div className="p-6 space-y-6 bg-slate-50 min-h-full font-sans text-slate-800">
      <div className="flex flex-col gap-6">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center">
          <div>
            <h2 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
              <Briefcase className="text-blue-600" /> Executive Value Dashboard
            </h2>
            <p className="text-xs text-slate-500 mt-1">Database-backed analytics view (7 charts).</p>
          </div>

          <div className="flex gap-3 mt-4 lg:mt-0">
            <div className="bg-white p-1 rounded-lg border border-slate-200 shadow-sm flex items-center">
              <Clock size={14} className="text-slate-400 ml-2 mr-2" />
              <div className="flex bg-slate-100 rounded p-0.5">
                {[30, 90, 180].map((days) => (
                  <button
                    key={days}
                    onClick={() => setTimeRange(days as 30 | 90 | 180)}
                    className={`px-3 py-1 text-[10px] font-bold rounded transition-all ${
                      timeRange === days ? 'bg-white shadow text-blue-700' : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    {days}d
                  </button>
                ))}
              </div>
            </div>

            <div className="flex gap-3 bg-white p-2 rounded-lg border border-slate-200 shadow-sm">
              <div className="flex items-center gap-2 px-3 border-r border-slate-100">
                <Filter size={14} className="text-slate-400" />
                <select
                  className="bg-transparent text-xs font-bold outline-none cursor-pointer"
                  value={selectedCountry}
                  onChange={(e) => setCountry(e.target.value as Country | 'ALL')}
                >
                  <option value="ALL">Global Region</option>
                  {uiCountryOptions.map((country) => (
                    <option key={country} value={country}>
                      {country}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2 px-3">
                <Target size={14} className="text-slate-400" />
                <select
                  className="bg-transparent text-xs font-bold outline-none cursor-pointer"
                  value={selectedSegment}
                  onChange={(e) => setSelectedSegment(e.target.value as ClientSegment | 'ALL')}
                >
                  <option value="ALL">All Segments</option>
                  {uiSegmentOptions.map((seg) => (
                    <option key={seg} value={seg}>
                      {seg}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm">
            <div className="text-xs text-slate-500 font-bold uppercase">Revenue ({timeRange}d)</div>
            <div className="text-3xl font-bold text-slate-900 mt-1 flex items-baseline gap-2">
              {hasKpiData && revenueValue !== null ? (
                <>
                  {formatCurrency(revenueValue)}
                  <span
                    className={`text-lg font-bold ${
                      (revenueChangePct || 0) >= 0 ? 'text-emerald-500' : 'text-red-500'
                    }`}
                  >
                    {(revenueChangePct || 0) >= 0 ? '+' : ''}
                    {(revenueChangePct || 0).toFixed(1)}%
                  </span>
                </>
              ) : (
                <span className="text-slate-400">Loading...</span>
              )}
            </div>
            <div className="text-[10px] text-slate-400 mt-2">
              {hasKpiData && revenuePrevious !== null && transactionsCurrentValue !== null
                ? `vs previous ${timeRange}d (${formatCurrency(revenuePrevious)}) • Transactions: ${transactionsCurrentValue}`
                : 'No KPI data for current scope'}
            </div>
          </div>

          <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm">
            <div className="text-xs text-slate-500 font-bold uppercase">Churn Rate</div>
            <div className="text-3xl font-bold text-pink-600 mt-1">
              {hasKpiData && churnRateValue !== null ? `${churnRateValue.toFixed(1)}%` : 'Loading...'}
            </div>
            <div className="text-[10px] text-slate-400 mt-2">
              Inactive &gt;{dbKpis?.churn_threshold_days ?? 365} days
            </div>
          </div>

          <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm">
            <div className="text-xs text-slate-500 font-bold uppercase">Repeat Rate</div>
            <div className="text-3xl font-bold text-green-600 mt-1">
              {hasKpiData && repeatRateValue !== null ? `${repeatRateValue.toFixed(1)}%` : 'Loading...'}
            </div>
            <div className="text-[10px] text-slate-400 mt-2">Clients with &ge;2 purchases</div>
          </div>

          <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm">
            <div className="text-xs text-slate-500 font-bold uppercase">Stock Alerts</div>
            <div className="text-3xl font-bold text-amber-600 mt-1">
              {hasKpiData && stockAlertsValue !== null ? stockAlertsValue : 'Loading...'}
            </div>
            <div className="text-[10px] text-slate-400 mt-2">Zero-stock active products</div>
          </div>
        </div>
        {kpiError ? <p className="text-xs text-amber-600">{kpiError}</p> : null}
        {chartsError ? <p className="text-xs text-amber-600">{chartsError}</p> : null}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-4 h-64">
          <h3 className="text-xs font-bold text-slate-700 uppercase mb-2">1. Target Efficiency: Profit-Qini Curve</h3>
          {hasGainCurveData ? (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={qiniData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" />
                <YAxis />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="model" stroke="#2563eb" strokeWidth={2} />
                <Line type="monotone" dataKey="random" stroke="#94a3b8" strokeWidth={2} strokeDasharray="4 4" />
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <UnavailableChart />
          )}
        </div>

        <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-4 h-64">
          <h3 className="text-xs font-bold text-slate-700 uppercase mb-2">2. Seasonality (Day of Week)</h3>
          {hasSeasonalityData ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={seasonalityData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" />
                <YAxis />
                <Tooltip />
                <Bar dataKey="value" fill="#0ea5e9" />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <UnavailableChart />
          )}
        </div>

        <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-4 h-64">
          <h3 className="text-xs font-bold text-slate-700 uppercase mb-2">3. Stockout Rate by Country</h3>
          {hasStockoutData ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stockoutByCountry}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" />
                <YAxis unit="%" />
                <Tooltip />
                <Bar dataKey="rate">
                  {stockoutByCountry.map((entry, idx) => (
                    <Cell key={idx} fill={entry.rate > 40 ? '#ef4444' : '#22c55e'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <UnavailableChart />
          )}
        </div>

        <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-4 h-64">
          <h3 className="text-xs font-bold text-slate-700 uppercase mb-2">4. AI Drivers</h3>
          {hasAIDriversData ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={aiDrivers} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis type="number" />
                <YAxis type="category" dataKey="name" />
                <Tooltip />
                <ReferenceLine x={0} stroke="#94a3b8" />
                <Bar dataKey="value">
                  {aiDrivers.map((entry, idx) => (
                    <Cell key={idx} fill={entry.value >= 0 ? '#3b82f6' : '#ef4444'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <UnavailableChart />
          )}
        </div>

        <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-4 h-64">
          <h3 className="text-xs font-bold text-slate-700 uppercase mb-2">5. Strategic Client Potential</h3>
          {hasStrategicSegmentData ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={strategicSegments}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" />
                <YAxis />
                <Tooltip />
                <Bar dataKey="count">
                  {strategicSegments.map((s, idx) => (
                    <Cell key={idx} fill={s.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <UnavailableChart />
          )}
        </div>

        <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-4 h-64">
          <h3 className="text-xs font-bold text-slate-700 uppercase mb-2">6. Repurchase Cycle</h3>
          {hasRepurchaseData ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={repurchaseHistogram}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" />
                <YAxis />
                <Tooltip />
                <Bar dataKey="count" fill="#14b8a6" />
                <ReferenceLine y={0} stroke="#94a3b8" />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <UnavailableChart />
          )}
        </div>
      </div>

      <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-4">
        <h3 className="text-xs font-bold text-slate-700 uppercase mb-3 flex items-center gap-2">
          <Grid size={14} /> 7. Category Transition (Next Buy) Matrix
        </h3>
        {!hasTransitionData ? (
          <p className="text-xs text-slate-500">Unavailable</p>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr>
                  <th className="p-2 text-left">From \ To</th>
                  {transitionMatrix.categories.map((cat) => (
                    <th key={cat} className="p-2 text-left">
                      {cat}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {transitionMatrix.categories.map((from) => (
                  <tr key={from}>
                    <td className="p-2 font-bold">{from}</td>
                    {transitionMatrix.categories.map((to) => {
                      const cell = transitionMatrix.matrix.find((m) => m.from === from && m.to === to);
                      const pct = cell ? Math.round(cell.prob * 100) : 0;
                      const bg = pct > 40 ? 'bg-blue-200' : pct > 20 ? 'bg-blue-100' : pct > 0 ? 'bg-slate-100' : 'bg-white';
                      return (
                        <td key={`${from}-${to}`} className={`p-2 ${bg}`}>
                          {pct}%
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-4">
        <h3 className="text-xs font-bold text-slate-700 uppercase mb-2">Engine Summary</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="bg-slate-50 rounded p-3 border">
            <div className="font-bold mb-1">Baseline</div>
            <div>Coverage: {baselineComparison.coverage}%</div>
            <div>Diversity: {baselineComparison.diversity}%</div>
            <div>Safety: {baselineComparison.safety}%</div>
          </div>
          <div className="bg-slate-50 rounded p-3 border">
            <div className="font-bold mb-1">Personalized</div>
            <div>Coverage: {personalizedComparison.coverage}%</div>
            <div>Diversity: {personalizedComparison.diversity}%</div>
            <div>Safety: {personalizedComparison.safety}%</div>
          </div>
        </div>
        <div className="text-[10px] text-slate-500 mt-3 flex items-center gap-1">
          <AlertTriangle size={12} /> All metrics are computed from loaded DB-backed API data in current scope.
        </div>
      </div>
    </div>
  );
};

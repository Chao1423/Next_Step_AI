import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Briefcase, Clock, Filter, Grid, Loader2, Target } from 'lucide-react';
import { Client, ClientSegment, Country, Product, Stock, Transaction } from '../types';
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

const cardClass = 'bg-white rounded-lg border border-slate-200 shadow-sm p-4 h-72';
const ANALYSIS_REFRESH_MS = 60000;
const ANALYSIS_CACHE_TTL_MS = 60000;
const TIME_RANGES: Array<30 | 90 | 180> = [30, 90, 180];

type CachedValue<T> = { value: T; updatedAt: number };
const analysisKpiCache = new Map<string, CachedValue<AnalysisKpisResponse>>();
const analysisChartCache = new Map<string, CachedValue<AnalysisChartsResponse>>();
const kpiInFlight = new Map<string, Promise<AnalysisKpisResponse>>();
const chartsInFlight = new Map<string, Promise<AnalysisChartsResponse>>();

const makeScopeKey = (days: 30 | 90 | 180, country: string, segment: string) =>
  `${days}|${country}|${segment}`;

const isFresh = <T,>(entry: CachedValue<T> | undefined) =>
  !!entry && Date.now() - entry.updatedAt <= ANALYSIS_CACHE_TTL_MS;

const loadKpis = async (
  days: 30 | 90 | 180,
  country: string,
  segment: string,
  forceRefresh = false,
  cacheFirst = false
): Promise<AnalysisKpisResponse> => {
  const key = makeScopeKey(days, country, segment);
  const cached = analysisKpiCache.get(key);
  if (!forceRefresh && cached && (cacheFirst || isFresh(cached))) return cached.value;
  const inFlight = kpiInFlight.get(key);
  if (inFlight) return inFlight;

  const request = fetchAnalysisKpis(days, country, segment)
    .then((data) => {
      analysisKpiCache.set(key, { value: data, updatedAt: Date.now() });
      return data;
    })
    .finally(() => {
      kpiInFlight.delete(key);
    });

  kpiInFlight.set(key, request);
  return request;
};

const loadCharts = async (
  days: 30 | 90 | 180,
  country: string,
  segment: string,
  forceRefresh = false,
  cacheFirst = false
): Promise<AnalysisChartsResponse> => {
  const key = makeScopeKey(days, country, segment);
  const cached = analysisChartCache.get(key);
  if (!forceRefresh && cached && (cacheFirst || isFresh(cached))) return cached.value;
  const inFlight = chartsInFlight.get(key);
  if (inFlight) return inFlight;

  const request = fetchAnalysisCharts(days, country, segment)
    .then((data) => {
      analysisChartCache.set(key, { value: data, updatedAt: Date.now() });
      return data;
    })
    .finally(() => {
      chartsInFlight.delete(key);
    });

  chartsInFlight.set(key, request);
  return request;
};

const preloadFilterScopes = (country: string, segment: string) => {
  TIME_RANGES.forEach((days) => {
    void loadKpis(days, country, segment).catch(() => undefined);
    void loadCharts(days, country, segment).catch(() => undefined);
  });
};

export const AnalysisWindow: React.FC<AnalysisWindowProps> = ({
  clients,
  products: _products,
  stocks: _stocks,
  transactions: _transactions,
  selectedCountry,
  setCountry,
  baselineComparison: _baselineComparison,
  personalizedComparison: _personalizedComparison,
}) => {
  const [selectedSegment, setSelectedSegment] = useState<ClientSegment | 'ALL'>('ALL');
  const [timeRange, setTimeRange] = useState<30 | 90 | 180>(90);
  const [dbKpis, setDbKpis] = useState<AnalysisKpisResponse | null>(null);
  const [dbCharts, setDbCharts] = useState<AnalysisChartsResponse | null>(null);
  const [kpiError, setKpiError] = useState('');
  const [chartsError, setChartsError] = useState('');
  const [isScopeLoading, setIsScopeLoading] = useState(false);
  const scopeCountry = selectedCountry === 'ALL' ? 'ALL' : selectedCountry;
  const scopeSegment = selectedSegment === 'ALL' ? 'ALL' : selectedSegment;
  const scopeKey = makeScopeKey(timeRange, scopeCountry, scopeSegment);

  const countryOptions = useMemo(() => {
    const set = new Set(clients.map((c) => c.ClientCountry));
    return Array.from(set).sort();
  }, [clients]);

  // Preload the three default pages once for Global + All Segments.
  useEffect(() => {
    preloadFilterScopes('ALL', 'ALL');
  }, []);

  useEffect(() => {
    let active = true;
    const cachedKpi = analysisKpiCache.get(scopeKey);
    const cachedCharts = analysisChartCache.get(scopeKey);
    const hasImmediateData = !!cachedKpi && !!cachedCharts;
    setIsScopeLoading(!hasImmediateData);

    if (cachedKpi) {
      setDbKpis(cachedKpi.value);
      setKpiError('');
    }
    if (cachedCharts) {
      setDbCharts(cachedCharts.value);
      setChartsError('');
    }

    void Promise.all([
      loadKpis(timeRange, scopeCountry, scopeSegment, false, true),
      loadCharts(timeRange, scopeCountry, scopeSegment, false, true),
    ])
      .then(([kpiData, chartData]) => {
        if (!active) return;
        setDbKpis(kpiData);
        setDbCharts(chartData);
        setKpiError('');
        setChartsError('');
        setIsScopeLoading(false);
      })
      .catch(() => {
        if (!active) return;
        if (!cachedKpi) setKpiError('KPI service unavailable');
        if (!cachedCharts) setChartsError('Chart data service unavailable');
        setIsScopeLoading(false);
      });

    const intervalId = window.setInterval(() => {
      loadKpis(timeRange, scopeCountry, scopeSegment, true)
        .then((data) => {
          if (!active) return;
          setDbKpis(data);
          setKpiError('');
        })
        .catch(() => undefined);

      loadCharts(timeRange, scopeCountry, scopeSegment, true)
        .then((data) => {
          if (!active) return;
          setDbCharts(data);
          setChartsError('');
        })
        .catch(() => undefined);
    }, ANALYSIS_REFRESH_MS);

    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [scopeKey, timeRange, scopeCountry, scopeSegment]);

  // For non-default filters, preload all 30/90/180 pages once per filter scope change.
  useEffect(() => {
    if (scopeCountry === 'ALL' && scopeSegment === 'ALL') return;
    preloadFilterScopes(scopeCountry, scopeSegment);
  }, [scopeCountry, scopeSegment]);

  const hasKpiData = dbKpis !== null;
  const revenueValue = dbKpis?.revenue_current ?? null;
  const revenuePrevious = dbKpis?.revenue_previous ?? null;
  const revenueChangePct = dbKpis?.revenue_change_pct ?? null;
  const churnRateValue = dbKpis?.churn_rate ?? null;
  const repeatRateValue = dbKpis?.repeat_rate ?? null;
  const stockAlertsValue = dbKpis?.stock_alerts ?? null;
  const transactionsCurrentValue = dbKpis?.transactions_current ?? null;

  const uiCountryOptions = dbCharts?.country_options ?? countryOptions;
  const uiSegmentOptions = dbCharts?.segment_options ?? ['LOYAL', 'VIP', 'PROSPECT', 'INACTIVE_1Y'];

  const revenueConcentration = dbCharts?.revenue_concentration ?? [];
  const repurchaseTiming = dbCharts?.repurchase_timing ?? [];
  const loyaltyChurnBalance = dbCharts?.loyalty_churn_balance ?? [];
  const categoryPreference = dbCharts?.category_preference ?? [];
  const transitionMatrix = dbCharts?.next_purchase_transition ?? { categories: [], matrix: [] };
  const stockImpact = dbCharts?.stock_impact_conversion ?? [];
  const valueRisk = dbCharts?.value_risk_opportunity ?? [];
  const actionInsight = dbCharts?.action_insight ?? 'Action insight unavailable for current scope.';

  const transitionLookup = useMemo(() => {
    const map = new Map<string, number>();
    transitionMatrix.matrix.forEach((cell) => {
      map.set(`${cell.from}__${cell.to}`, cell.prob);
    });
    return map;
  }, [transitionMatrix.matrix]);

  const hasRevenueConcentration = revenueConcentration.some((d) => d.share_pct > 0 || d.cumulative_pct > 0);
  const hasRepurchaseTiming = repurchaseTiming.some((d) => d.count > 0);
  const hasLoyaltyChurn = loyaltyChurnBalance.some((d) => d.count > 0);
  const hasCategoryPreference = categoryPreference.some((d) => d.share_pct > 0);
  const hasTransitionData =
    transitionMatrix.categories.length > 0 && transitionMatrix.matrix.some((cell) => cell.prob > 0);
  const hasStockImpact = stockImpact.some((d) => d.tx_count > 0 || d.buyers_per_sku > 0);
  const hasValueRisk = valueRisk.some((d) => d.value > 0);

  return (
    <div className="bg-slate-50 min-h-full text-slate-800 relative">
      {isScopeLoading && (
        <>

          <div className="absolute inset-0 z-20 bg-slate-900/20 backdrop-blur-[1px] pointer-events-none" />
          <div className="sticky top-1/3 z-30 flex justify-center">
            <div className="bg-white rounded-lg border border-slate-200 shadow-lg px-5 py-4 flex items-center gap-3">
              <Loader2 size={16} className="animate-spin text-blue-600" />
              <div>
                <p className="text-sm font-semibold text-slate-800">
                  Applying Filters...
                </p>
                <p className="text-xs text-slate-500">
                  Loading KPI and chart data for selected scope.
                </p>
              </div>
            </div>
          </div>
        </>
      )}

      <div className="sticky top-0 z-20 bg-slate-50/95 backdrop-blur border-b border-slate-200">
        <div className="p-6 space-y-4">
          <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
            <div>
              <h2 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
                <Briefcase className="text-blue-600" /> Executive Value Dashboard
              </h2>
              <p className="text-xs text-slate-500 mt-1">Filter-safe analytics view (7 invariant charts).</p>
            </div>

            <div className="flex flex-wrap gap-3">
              <div className="bg-white p-1 rounded-lg border border-slate-200 shadow-sm flex items-center">
                <Clock size={14} className="text-slate-400 ml-2 mr-2" />
                <div className="flex bg-slate-100 rounded p-0.5">
                  {[30, 90, 180].map((days) => (
                    <button
                      key={days}
                      onClick={() => setTimeRange(days as 30 | 90 | 180)}
                      disabled={isScopeLoading}
                      className={`px-3 py-1 text-[10px] font-bold rounded transition-all ${
                        timeRange === days ? 'bg-white shadow text-blue-700' : 'text-slate-500 hover:text-slate-700'
                      } ${isScopeLoading ? 'opacity-60 cursor-not-allowed' : ''}`}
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
                    disabled={isScopeLoading}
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
                    disabled={isScopeLoading}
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
      </div>

      <div className="p-6 space-y-6">
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          <div className={cardClass}>
            <h3 className="text-xs font-bold text-slate-700 uppercase mb-2">1. Revenue Concentration (Client Deciles)</h3>
            {hasRevenueConcentration ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={revenueConcentration}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis yAxisId="left" tickFormatter={(value) => `${value}%`} />
                  <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tickFormatter={(value) => `${value}%`} />
                  <Tooltip
                    formatter={(value: number, name: string) => [`${Number(value).toFixed(1)}%`, name]}
                    labelFormatter={(label) => `Decile ${label}`}
                  />
                  <Legend />
                  <Bar yAxisId="left" dataKey="share_pct" name="Revenue Share" fill="#2563eb" />
                  <Line yAxisId="right" type="monotone" dataKey="cumulative_pct" name="Cumulative" stroke="#0f172a" strokeWidth={2} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            ) : (
              <UnavailableChart />
            )}
          </div>

          <div className={cardClass}>
            <h3 className="text-xs font-bold text-slate-700 uppercase mb-2">2. Repurchase Timing (Interpurchase Days)</h3>
            {hasRepurchaseTiming ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={repurchaseTiming}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#14b8a6" />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <UnavailableChart />
            )}
          </div>

          <div className={cardClass}>
            <h3 className="text-xs font-bold text-slate-700 uppercase mb-2">3. Loyalty vs Churn Balance</h3>
            {hasLoyaltyChurn ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={loyaltyChurnBalance}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="count">
                    {loyaltyChurnBalance.map((entry) => {
                      const colorByName: Record<string, string> = {
                        Loyal: '#10b981',
                        Active: '#3b82f6',
                        'At Risk': '#f59e0b',
                        Churned: '#ef4444',
                      };
                      return <Cell key={entry.name} fill={colorByName[entry.name] || '#94a3b8'} />;
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <UnavailableChart />
            )}
          </div>

          <div className={cardClass}>
            <h3 className="text-xs font-bold text-slate-700 uppercase mb-2">4. Category Preference Mix</h3>
            {hasCategoryPreference ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={categoryPreference} layout="vertical" margin={{ left: 12, right: 12 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis type="number" tickFormatter={(value) => `${value}%`} />
                  <YAxis type="category" dataKey="name" width={90} />
                  <Tooltip formatter={(value: number, name: string) => (name === 'share_pct' ? `${Number(value).toFixed(1)}%` : value)} />
                  <Bar dataKey="share_pct" fill="#7c3aed" />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <UnavailableChart />
            )}
          </div>

          <div className={`${cardClass} xl:col-span-2 h-[23rem]`}>
            <h3 className="text-xs font-bold text-slate-700 uppercase mb-3 flex items-center gap-2">
              <Grid size={14} /> 5. Next-Purchase Transitions
            </h3>
            {!hasTransitionData ? (
              <UnavailableChart />
            ) : (
              <div className="overflow-auto h-[18rem]">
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
                          const prob = transitionLookup.get(`${from}__${to}`) || 0;
                          const pct = Math.round(prob * 100);
                          const bg =
                            pct >= 40
                              ? 'bg-blue-200'
                              : pct >= 20
                                ? 'bg-blue-100'
                                : pct > 0
                                  ? 'bg-slate-100'
                                  : 'bg-white';
                          return (
                            <td key={`${from}-${to}`} className={`p-2 ${bg}`}>
                              {pct > 0 ? `${pct}%` : '–'}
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

          <div className={cardClass}>
            <h3 className="text-xs font-bold text-slate-700 uppercase mb-2">6. Stock Impact on Conversion (Proxy)</h3>
            {hasStockImpact ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={stockImpact}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis yAxisId="left" allowDecimals={false} />
                  <YAxis yAxisId="right" orientation="right" tickFormatter={(value) => `${value}%`} domain={[0, 100]} />
                  <Tooltip
                    formatter={(value: number, name: string) => {
                      if (name === 'tx_share_pct') return [`${Number(value).toFixed(1)}%`, 'Transaction Share'];
                      return [Number(value).toFixed(2), name === 'buyers_per_sku' ? 'Buyers/SKU' : name];
                    }}
                  />
                  <Legend />
                  <Bar yAxisId="left" dataKey="buyers_per_sku" name="Buyers/SKU" fill="#0ea5e9" />
                  <Line yAxisId="right" type="monotone" dataKey="tx_share_pct" name="Transaction Share" stroke="#0f172a" strokeWidth={2} dot={{ r: 3 }} />
                </ComposedChart>
              </ResponsiveContainer>
            ) : (
              <UnavailableChart />
            )}
          </div>

          <div className={cardClass}>
            <h3 className="text-xs font-bold text-slate-700 uppercase mb-2">7. Value at Risk and Opportunity</h3>
            {hasValueRisk ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={valueRisk}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis tickFormatter={(value) => `${Math.round(Number(value) / 1000)}k`} />
                  <Tooltip formatter={(value: number) => formatCurrency(Number(value))} />
                  <ReferenceLine y={0} stroke="#94a3b8" />
                  <Bar dataKey="value">
                    {valueRisk.map((entry) => {
                      const colorByName: Record<string, string> = {
                        'Retained Value': '#10b981',
                        'Value at Risk': '#ef4444',
                        'Upside Opportunity': '#3b82f6',
                      };
                      return <Cell key={entry.name} fill={colorByName[entry.name] || '#94a3b8'} />;
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <UnavailableChart />
            )}
          </div>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-4">
          <h3 className="text-xs font-bold text-slate-700 uppercase mb-2 flex items-center gap-2">
            <AlertTriangle size={14} className="text-amber-600" /> Recommended Action
          </h3>
          <p className="text-sm text-slate-700">{actionInsight}</p>
          <p className="text-[11px] text-slate-500 mt-2">
            Keep this action tied to the selected filters to support regional and segment-level decisions.
          </p>
        </div>
      </div>
    </div>
  );
};

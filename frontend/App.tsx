import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { 
  Client, Product, Stock, Transaction, AppEvent, Country, 
  CounterfactualState, GovernanceState, Recommendation, Channel, RecoMode, ClusterInfo
} from './types';
import { fetchControlTowerData } from './services/api';
import { 
  getClientStats, getRecommendations, getSimilarClients, getReferenceDate, performClustering 
} from './services/engine';
import { AnalysisWindow } from './components/AnalysisWindow';
import { ControlTowerWindow } from './components/ControlTowerWindow';
import { SimulationWindow } from './components/SimulationWindow';
import { BarChart2, Radio, Smartphone } from 'lucide-react';
import logo from './src/logo.jpeg';

export default function App() {
  // --- Data State ---
  const [data, setData] = useState<{
    clients: Client[];
    products: Product[];
    stocks: Stock[];
    transactions: Transaction[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadingMessage, setLoadingMessage] = useState('Initializing...');
  const [lastSync, setLastSync] = useState('');
  const [clusterMap, setClusterMap] = useState<Map<string, ClusterInfo> | undefined>(undefined);

  // --- UI State ---
  const [activeTab, setActiveTab] = useState<'ANALYSIS' | 'TOWER' | 'SIMULATION'>('ANALYSIS');
  
  // --- Global Logic State ---
  const [selectedCountry, setSelectedCountry] = useState<Country | "ALL">("ALL");
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [events, setEvents] = useState<AppEvent[]>([]);
  
  // --- Recommendation State ---
  const [recoMode, setRecoMode] = useState<RecoMode>('INDIVIDUAL');
  const [currentRecs, setCurrentRecs] = useState<Recommendation[]>([]);
  const [activeRecommendation, setActiveRecommendation] = useState<Recommendation | null>(null); // The one shown on phone

  // --- Configuration State ---
  const [counterfactuals, setCounterfactuals] = useState<CounterfactualState>({
    forceTopStockZero: false,
    simulatedCountry: null,
    excludedCategories: [],
    budgetCap: 1000,
  });

  const [governance, setGovernance] = useState<GovernanceState>({
    maxContacts30d: 2,
    pauseDaysAfterIgnores: 30,
    ignoreStreakToPause: 2,
    channelOptIn: { email: true, push: true, web: true },
  });

  // --- Initialization ---
  const loadData = useCallback(async (signal?: AbortSignal) => {
    const startedAt = performance.now();
    try {
      setLoadingMessage('Fetching control tower data...');
      const response = await fetchControlTowerData(signal, 80, 8000);
      console.info('[loadData] API response received', {
        clients: response.clients.length,
        products: response.products.length,
        stocks: response.stocks.length,
        transactions: response.transactions.length,
      });
      setData(response);
      if (!selectedClient && response.clients.length > 0) {
        setSelectedClient(response.clients[0]);
      }
      if (selectedClient) {
        const stillExists = response.clients.some((c) => c.ClientID === selectedClient.ClientID);
        if (!stillExists) {
          setSelectedClient(response.clients.length > 0 ? response.clients[0] : null);
        }
      }
      setLastSync(new Date().toLocaleTimeString());
      setLoadingMessage('Preparing dashboard...');
      setError('');
    } catch (err) {
      if (signal?.aborted) return;
      setError('Failed to load backend dashboard data. Confirm FastAPI is running on port 8000.');
    } finally {
      console.info('[loadData] Completed in ms', Math.round(performance.now() - startedAt));
      setLoading(false);
    }
  }, [selectedClient]);

  useEffect(() => {
    const controller = new AbortController();
    loadData(controller.signal);

    const intervalId = window.setInterval(() => {
      loadData();
    }, 60000);

    return () => {
      controller.abort();
      window.clearInterval(intervalId);
    };
  }, [loadData]);

  // --- Logic Computations ---

  // 1. Derived Stats for Selected Client
  const clientStats = useMemo(() => {
    if (!data || !selectedClient) return null;
    return getClientStats(selectedClient, data.transactions, data.products, getReferenceDate(data.transactions));
  }, [data, selectedClient]);

  // 2. Similar Clients
  const similarClients = useMemo(() => {
    if (!data || !selectedClient) return [];
    const statsMap = new Map();
    const candidates = data.clients.filter(c => c.ClientCountry === selectedClient.ClientCountry);
    candidates.forEach(c => {
       statsMap.set(c.ClientID, getClientStats(c, data.transactions, data.products, getReferenceDate(data.transactions)));
    });
    return getSimilarClients(selectedClient, candidates, statsMap);
  }, [data, selectedClient]);

  // 3. Cluster Map (async to avoid blocking initial render)
  useEffect(() => {
    if (!data) {
      setClusterMap(undefined);
      return;
    }
    const shouldCluster = activeTab === 'TOWER' || recoMode === 'CLUSTER';
    if (!shouldCluster) {
      return;
    }

    let cancelled = false;
    const start = performance.now();
    console.info('[cluster] Starting clustering', {
      clients: data.clients.length,
      transactions: data.transactions.length,
      products: data.products.length,
    });

    const timer = window.setTimeout(() => {
      try {
        const map = performClustering(data.clients, data.transactions, data.products);
        if (cancelled) return;
        setClusterMap(map);
        console.info('[cluster] Completed in ms', Math.round(performance.now() - start), {
          clusteredClients: map.size,
        });
      } catch (e) {
        if (cancelled) return;
        console.error('[cluster] Failed; continuing without cluster mode', e);
        setClusterMap(undefined);
      }
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [data, activeTab, recoMode]);

  // 4. Generate Recommendations whenever dependencies change
  useEffect(() => {
    if (!data || !selectedClient || !clientStats) {
        setCurrentRecs([]);
        setActiveRecommendation(null);
        return;
    }

    const recs = getRecommendations(
        selectedClient,
        recoMode,
        data.products,
        data.stocks,
        data.transactions,
        counterfactuals,
        clientStats,
        similarClients,
        data.transactions,
        clusterMap
    );
    setCurrentRecs(recs);
    setActiveRecommendation(recs.length > 0 ? recs[0] : null);

  }, [data, selectedClient, clientStats, counterfactuals, similarClients, recoMode, clusterMap]);

  // 5. Baseline Comparison Metrics (Window 1)
  const baselineMetrics = useMemo(() => {
    if (!data) return { baseline: { coverage: 0, diversity: 0, safety: 0 }, personalized: { coverage: 0, diversity: 0, safety: 0 } };
    
    const sampleClients = selectedCountry === 'ALL' 
        ? data.clients.slice(0, 8) 
        : data.clients.filter(c => c.ClientCountry === selectedCountry).slice(0, 8);

    if (sampleClients.length === 0) return { baseline: { coverage: 0, diversity: 0, safety: 0 }, personalized: { coverage: 0, diversity: 0, safety: 0 } };

    const runEngine = (mode: RecoMode) => {
        let clientsWithRecs = 0;
        const uniqueCats = new Set<string>();
        let totalRecs = 0;
        let inStockRecs = 0;

        sampleClients.forEach(c => {
             const stats = getClientStats(c, data.transactions, data.products, getReferenceDate(data.transactions));
             const recs = getRecommendations(c, mode, data.products, data.stocks, data.transactions, 
                { forceTopStockZero: false, simulatedCountry: null, excludedCategories: [], budgetCap: 9999 }, 
                stats, [], data.transactions
             );
             
             if (recs.length > 0 && recs[0].stockStatus === 'In Stock') clientsWithRecs++;
             
             recs.slice(0,3).forEach(r => {
                 uniqueCats.add(r.product.Category);
                 totalRecs++;
                 if (r.stockStatus === 'In Stock') inStockRecs++;
             });
        });

        return {
            coverage: Math.round((clientsWithRecs / sampleClients.length) * 100),
            diversity: Math.round((uniqueCats.size / Math.max(1, totalRecs)) * 100),
            safety: Math.round((inStockRecs / Math.max(1, totalRecs)) * 100)
        };
    };

    return {
        baseline: runEngine('SEGMENT'),
        personalized: runEngine('INDIVIDUAL')
    };

  }, [data, selectedCountry]);


  // --- Event Handlers ---

  const handleDeploy = (rec: Recommendation) => {
    if (!selectedClient) return;
    
    const newEvent: AppEvent = {
        timestamp: new Date().toISOString(),
        type: 'DeployEmail',
        clientID: selectedClient.ClientID,
        productID: rec.product.ProductID,
        channel: 'email',
        uplift: 0
    };
    setEvents(prev => [...prev, newEvent]);
    
    if (governance.channelOptIn.email) {
         setEvents(prev => [...prev, { ...newEvent, type: 'Impression', timestamp: new Date().toISOString() }]);
         setActiveRecommendation(rec);
         setActiveTab('SIMULATION');
    } else {
        setEvents(prev => [...prev, { ...newEvent, type: 'Suppressed', timestamp: new Date().toISOString() }]);
    }
  };

  const handleSendToChannel = (channel: Channel) => {
      if (!selectedClient || !activeRecommendation) return;

      const newEvent: AppEvent = {
          timestamp: new Date().toISOString(),
          type: 'DeployEmail', // Generic deploy type, channel field differentiates
          clientID: selectedClient.ClientID,
          productID: activeRecommendation.product.ProductID,
          channel: channel,
          uplift: 0
      };
      setEvents(prev => [...prev, newEvent]);

      if (governance.channelOptIn[channel]) {
           setEvents(prev => [...prev, { ...newEvent, type: 'Impression', timestamp: new Date().toISOString() }]);
      } else {
          setEvents(prev => [...prev, { ...newEvent, type: 'Suppressed', timestamp: new Date().toISOString() }]);
      }
  };

  const handleSimulation = (type: 'Click' | 'Purchase' | 'Ignore' | 'AddToCart' | 'PurchaseOther') => {
      if (!selectedClient || !activeRecommendation) return;

      const lastChannel = events.filter(e => e.clientID === selectedClient.ClientID).pop()?.channel || 'email';

      const newEvent: AppEvent = {
        timestamp: new Date().toISOString(),
        type: type as any,
        clientID: selectedClient.ClientID,
        productID: activeRecommendation.product.ProductID,
        channel: lastChannel,
        uplift: (type === 'Purchase' || type === 'PurchaseOther') ? activeRecommendation.product.Price : 0
    };
    setEvents(prev => [...prev, newEvent]);

    if (type === 'Purchase' || type === 'PurchaseOther') {
        if (data) {
            const newTx: Transaction = {
                ClientID: selectedClient.ClientID,
                ProductID: activeRecommendation.product.ProductID,
                Date: new Date().toISOString()
            };
            setData({ ...data, transactions: [...data.transactions, newTx] });
        }
    }
  };

  if (loading) return <div className="flex h-screen items-center justify-center text-slate-500">{loadingMessage}</div>;
  if (error) return <div className="flex h-screen items-center justify-center text-red-600">{error}</div>;
  if (!data) return <div className="flex h-screen items-center justify-center text-slate-500">No data available.</div>;

  return (
    <div className="flex h-screen w-full bg-slate-100 overflow-hidden font-sans text-slate-900">
      
      <aside className="w-64 flex-shrink-0 bg-slate-900 text-slate-300 flex flex-col">
        <div className="p-6 border-b border-slate-800 text-center">
            <div className="flex items-center gap-2 text-white font-bold text-xl">
                <img src={logo} alt="NextPlay.AI logo" className="w-60 h-40 rounded-md object-cover" />
            </div>
            <p className="text-xs text-slate-500 mt-1"> Your Next Purchase v1.0</p>
        </div>
        
        <nav className="flex-1 p-4 space-y-2">
            <button 
                onClick={() => setActiveTab('ANALYSIS')}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${activeTab === 'ANALYSIS' ? 'bg-blue-600 text-white shadow-lg shadow-blue-900/50' : 'hover:bg-slate-800'}`}
            >
                <BarChart2 size={20} />
                <span className="font-medium">Business Analysis</span>
            </button>
            <button 
                onClick={() => setActiveTab('TOWER')}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${activeTab === 'TOWER' ? 'bg-blue-600 text-white shadow-lg shadow-blue-900/50' : 'hover:bg-slate-800'}`}
            >
                <Radio size={20} />
                <span className="font-medium">Control Tower</span>
            </button>
            <button 
                onClick={() => setActiveTab('SIMULATION')}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${activeTab === 'SIMULATION' ? 'bg-blue-600 text-white shadow-lg shadow-blue-900/50' : 'hover:bg-slate-800'}`}
            >
                <Smartphone size={20} />
                <span className="font-medium">Customer View</span>
            </button>
        </nav>

        <div className="p-6 border-t border-slate-800 text-xs">
            <p className="font-bold text-slate-500 uppercase mb-2">System Status</p>
            <div className="flex justify-between mb-1">
                <span>Data Source</span>
                <span className="text-green-400">FastAPI Backend</span>
            </div>
            <div className="flex justify-between mb-1">
                <span>Latency</span>
                <span className="text-green-400">Live API</span>
            </div>
            <div className="flex justify-between mb-1">
                <span>Last Sync</span>
                <span className="text-green-400">{lastSync || '--:--:--'}</span>
            </div>
             <div className="flex justify-between">
                <span>Models</span>
                <span className="text-blue-400">Rules Engine</span>
            </div>
        </div>
      </aside>

      <main className="flex-1 overflow-auto relative">
         {activeTab === 'ANALYSIS' && (
             <AnalysisWindow 
                clients={data.clients}
                products={data.products}
                stocks={data.stocks}
                transactions={data.transactions}
                selectedCountry={selectedCountry}
                setCountry={setSelectedCountry}
                baselineComparison={baselineMetrics.baseline}
                personalizedComparison={baselineMetrics.personalized}
             />
         )}
         
         {activeTab === 'TOWER' && (
             <ControlTowerWindow 
                clients={data.clients}
                selectedClient={selectedClient}
                setSelectedClient={setSelectedClient}
                clientStats={clientStats}
                recommendations={currentRecs}
                counterfactuals={counterfactuals}
                setCounterfactuals={setCounterfactuals}
                governance={governance}
                setGovernance={setGovernance}
                events={events}
                onDeploy={handleDeploy}
                similarClients={similarClients}
                 recoMode={recoMode}
                 setRecoMode={setRecoMode}
                 stocks={data.stocks}
                 transactions={data.transactions}
                 products={data.products}
                 clusterMap={clusterMap}
              />
          )}

         {activeTab === 'SIMULATION' && (
             <SimulationWindow 
                client={selectedClient}
                recommendation={activeRecommendation}
                recommendations={currentRecs}
                events={events}
                onSimulate={handleSimulation}
                onSend={handleSendToChannel}
                governance={governance}
                setGovernance={setGovernance}
             />
         )}
      </main>

    </div>
  );
}

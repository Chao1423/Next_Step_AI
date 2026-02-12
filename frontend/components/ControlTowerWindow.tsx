
import React, { useMemo, useState } from 'react';
import { 
    Client, Stock, DerivedClientStats, Recommendation, 
    AppEvent, CounterfactualState, GovernanceState, Country, Transaction, RecoMode, ClusterInfo, ProductCategory, StrategyLabel
} from '../types';
import { 
    Search, AlertTriangle, CheckCircle, Info, Sliders, User, 
    Shield, Activity, Users, AlertOctagon, TrendingUp, HelpCircle, Package, LineChart as ChartIcon, Layers,
    Clock, Tag, Globe, Zap, Image as ImageIcon, X, Calendar, DollarSign, Battery
} from 'lucide-react';
import { 
    getGovernanceStatus, checkStock, getSegmentTimeSeries, 
    getAffinityMatrix, getNextPurchasePrediction, getCumulativeGain
} from '../services/engine';
import { 
    BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, 
    ComposedChart, Area, CartesianGrid, Line, ScatterChart, Scatter, ReferenceLine, ZAxis, LineChart, Legend
} from 'recharts';

interface ControlTowerProps {
    clients: Client[];
    selectedClient: Client | null;
    setSelectedClient: (c: Client | null) => void;
    clientStats: DerivedClientStats | null;
    recommendations: Recommendation[];
    counterfactuals: CounterfactualState;
    setCounterfactuals: React.Dispatch<React.SetStateAction<CounterfactualState>>;
    governance: GovernanceState;
    setGovernance: React.Dispatch<React.SetStateAction<GovernanceState>>;
    events: AppEvent[];
    onDeploy: (rec: Recommendation) => void;
    similarClients: Client[];
    recoMode: RecoMode;
    setRecoMode: (m: RecoMode) => void;
    stocks: Stock[];
    transactions: Transaction[]; 
    products: any[]; 
    clusterMap?: Map<string, ClusterInfo>;
}

const PREVIEW_IMAGE_BASE = "https://picsum.photos/seed";

// Strategy Badge Helper
const StrategyBadge: React.FC<{ label: StrategyLabel }> = ({ label }) => {
    const styles = {
        "Cash Rocket": "bg-emerald-100 text-emerald-800 border-emerald-200",
        "Hidden Treasure": "bg-purple-100 text-purple-800 border-purple-200",
        "Impulse Responder": "bg-amber-100 text-amber-800 border-amber-200",
        "Low Priority": "bg-slate-100 text-slate-500 border-slate-200",
        "N/A": "bg-slate-50 text-slate-400"
    };
    return (
        <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${styles[label] || styles["N/A"]}`}>
            {label}
        </span>
    );
};

export const ControlTowerWindow: React.FC<ControlTowerProps> = ({
    clients, selectedClient, setSelectedClient, clientStats, recommendations,
    counterfactuals, setCounterfactuals, governance, setGovernance, events, onDeploy,
    similarClients, recoMode, setRecoMode, stocks, transactions, products, clusterMap: clusterMapProp
}) => {
    const countryOptions = useMemo(() => {
        const countrySet = new Set(clients.map((c) => c.ClientCountry));
        return Array.from(countrySet).sort();
    }, [clients]);
    
    // --- Local State ---
    const [searchTerm, setSearchTerm] = useState("");
    const [previewRec, setPreviewRec] = useState<Recommendation | null>(null);
    const clusterMap = clusterMapProp ?? new Map<string, ClusterInfo>();

    // --- Computed Analytics ---
    const currentCluster = selectedClient ? clusterMap.get(selectedClient.ClientID) : null;
    
    const segmentData = useMemo(() => {
        if (!selectedClient) return null;
        let scopeType: 'BUSINESS' | 'CLUSTER' = 'BUSINESS';
        let scopeValue: string | number = selectedClient.ClientSegment;
        if (recoMode === 'CLUSTER' && currentCluster) {
            scopeType = 'CLUSTER';
            scopeValue = currentCluster.clusterId;
        }
        return getSegmentTimeSeries(scopeType, scopeValue, selectedClient.ClientCountry, transactions, clients, products, clusterMap);
    }, [selectedClient, transactions, clients, products, recoMode, currentCluster]);

    const affinityScope = useMemo(() => {
        if (!selectedClient) {
            return { label: 'Global', clientIds: null as Set<string> | null };
        }

        if (recoMode === 'CLUSTER' && currentCluster) {
            const clientIds = new Set(
                clients
                    .filter((c) => c.ClientCountry === selectedClient.ClientCountry && clusterMap.get(c.ClientID)?.clusterId === currentCluster.clusterId)
                    .map((c) => c.ClientID)
            );
            clientIds.add(selectedClient.ClientID);
            return { label: `Cluster ${currentCluster.clusterId + 1}`, clientIds };
        }

        if (recoMode === 'SEGMENT') {
            const clientIds = new Set(
                clients
                    .filter((c) => c.ClientCountry === selectedClient.ClientCountry && c.ClientSegment === selectedClient.ClientSegment)
                    .map((c) => c.ClientID)
            );
            clientIds.add(selectedClient.ClientID);
            return { label: `${selectedClient.ClientSegment} (${selectedClient.ClientCountry})`, clientIds };
        }

        const clientIds = new Set([selectedClient.ClientID, ...similarClients.map((c) => c.ClientID)]);
        return { label: 'Personalized', clientIds };
    }, [selectedClient, recoMode, currentCluster, clients, clusterMap, similarClients]);

    const affinityTransactions = useMemo(() => {
        if (!affinityScope.clientIds) return transactions;
        const filtered = transactions.filter((t) => affinityScope.clientIds?.has(t.ClientID));
        return filtered.length > 0 ? filtered : transactions;
    }, [transactions, affinityScope]);

    const affinityData = useMemo(() => getAffinityMatrix(affinityTransactions, products), [affinityTransactions, products]);
    
    const prediction = useMemo(() => selectedClient ? getNextPurchasePrediction(selectedClient, transactions) : null, [selectedClient, transactions]);
    
    // Profit-Qini Curve
    const qiniData = useMemo(() => {
        const ranked = recommendations
            .filter((r) => !r.isGhost)
            .sort((a, b) => b.expectedUplift - a.expectedUplift)
            .slice(0, 10)
            .map((r) => Math.max(0, r.expectedUplift));

        if (!selectedClient || ranked.length === 0) {
            return getCumulativeGain(clients, events);
        }

        const total = ranked.reduce((sum, v) => sum + v, 0);
        const steps = Array.from({ length: 11 }, (_, i) => i * 10);
        if (total <= 0) return steps.map((pct) => ({ name: `${pct}%`, model: 0, random: 0 }));

        return steps.map((pct) => {
            const fraction = pct / 100;
            const take = Math.ceil(ranked.length * fraction);
            const model = ranked.slice(0, take).reduce((sum, v) => sum + v, 0);
            const random = total * fraction;
            return {
                name: `${pct}%`,
                model: Number(model.toFixed(2)),
                random: Number(random.toFixed(2))
            };
        });
    }, [selectedClient, recommendations, clients, events]);

    // --- Filtered Client List ---
    const filteredClients = clients.filter(c => 
        c.ClientID.toLowerCase().includes(searchTerm.toLowerCase()) ||
        c.ClientCountry.toLowerCase().includes(searchTerm.toLowerCase())
    );

    // --- Governance & Scheduling Status ---
    const govStatus = selectedClient ? getGovernanceStatus(selectedClient, events, 'email', governance) : { eligible: false, reason: "No Client" };
    
    const shouldSchedule = clientStats && (
        clientStats.marketingFatigue > 70 || 
        (clientStats.nextOptimalWindow > 3 && clientStats.nextOptimalWindow < 20)
    );

    // --- Top Recommendation Breakdown (Chart 1 Data - Arbitration) ---
    // Look for the first non-ghost item
    const topActiveRec = recommendations.find(r => !r.isGhost);
    const breakdownData = topActiveRec ? [
        { name: 'Base', value: topActiveRec.scoreBreakdown.base, fill: '#cbd5e1' },
        { name: 'Seq.', value: topActiveRec.scoreBreakdown.recency, fill: '#3b82f6' },
        { name: 'Bskt.', value: topActiveRec.scoreBreakdown.affinity, fill: '#8b5cf6' },
        { name: 'Pop.', value: topActiveRec.scoreBreakdown.popularity, fill: '#10b981' },
        { name: 'Price', value: topActiveRec.scoreBreakdown.priceFit, fill: topActiveRec.scoreBreakdown.priceFit < 0 ? '#ef4444' : '#f59e0b' },
    ].filter(d => Math.abs(d.value) > 0) : [];

    // --- Handlers ---
    const toggleExclusion = (cat: ProductCategory) => {
        setCounterfactuals(prev => {
            const exists = prev.excludedCategories.includes(cat);
            return {
                ...prev,
                excludedCategories: exists 
                    ? prev.excludedCategories.filter(c => c !== cat)
                    : [...prev.excludedCategories, cat]
            };
        });
    };

    return (
        <div className="p-4 bg-slate-50 h-full grid grid-cols-12 gap-4 font-sans text-slate-800 overflow-hidden">
            
            {/* --- COLUMN 1: CONTEXT & CONTROLS (3 Cols) --- */}
            <div className="col-span-12 lg:col-span-3 flex flex-col gap-4 overflow-y-auto pr-1">
                
                {/* Search & List */}
                <div className="bg-white rounded border border-slate-200 shadow-sm h-64 flex flex-col">
                    <div className="p-3 border-b bg-slate-50">
                        <div className="relative">
                            <Search size={14} className="absolute left-2 top-2 text-slate-400"/>
                            <input 
                                className="w-full bg-white border border-slate-200 rounded pl-8 pr-2 py-1.5 text-xs focus:ring-2 focus:ring-blue-500 outline-none" 
                                placeholder="Search Client ID..."
                                value={searchTerm}
                                onChange={e => setSearchTerm(e.target.value)}
                            />
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto">
                        {filteredClients.map(c => (
                            <div 
                                key={c.ClientID}
                                onClick={() => setSelectedClient(c)}
                                className={`px-4 py-3 border-l-4 cursor-pointer hover:bg-slate-50 transition-colors ${selectedClient?.ClientID === c.ClientID ? 'border-blue-600 bg-blue-50/50' : 'border-transparent'}`}
                            >
                                <div className="flex justify-between items-center mb-1">
                                    <span className="font-bold text-xs text-slate-800">{c.ClientID}</span>
                                    <span className="text-[10px] px-1.5 py-0.5 bg-slate-100 rounded text-slate-500 font-bold">{c.ClientCountry}</span>
                                </div>
                                <div className="text-[10px] text-slate-500 flex gap-2">
                                    <span>{c.ClientSegment}</span>
                                    <span>•</span>
                                    <span>{c.Age} yo</span>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Client Profile & Strategy */}
                {selectedClient && clientStats && (
                    <div className="bg-white rounded border border-slate-200 shadow-sm p-4 space-y-4">
                        <div className="flex justify-between items-start">
                            <div>
                                <h3 className="font-bold text-sm text-slate-800 flex items-center gap-2">
                                    <User size={14} className="text-blue-600"/> {selectedClient.ClientID}
                                </h3>
                                <div className="mt-1">
                                    <StrategyBadge label={clientStats.strategyLabel} />
                                </div>
                            </div>
                            {prediction && (
                                <div className="text-right">
                                    <div className="text-[10px] text-slate-400 uppercase font-bold">Next Event</div>
                                    <div className="text-xs font-bold text-green-600">~{prediction.daysToNext} days</div>
                                    <div className="w-16 h-1 bg-slate-100 rounded mt-1 overflow-hidden">
                                        <div className="h-full bg-green-500" style={{width: `${prediction.confidence * 100}%`}}></div>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Fatigue Index */}
                        <div>
                             <div className="flex justify-between items-end mb-1">
                                <span className="text-[10px] font-bold text-slate-400 uppercase">Marketing Fatigue</span>
                                <span className={`text-[10px] font-bold ${clientStats.marketingFatigue > 70 ? 'text-red-500' : 'text-slate-600'}`}>{Math.round(clientStats.marketingFatigue)}%</span>
                             </div>
                             <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                                 <div 
                                    className={`h-full ${clientStats.marketingFatigue > 70 ? 'bg-red-500' : 'bg-blue-500'}`} 
                                    style={{width: `${clientStats.marketingFatigue}%`}}
                                 ></div>
                             </div>
                             {shouldSchedule && (
                                 <div className="mt-1 text-[9px] text-amber-600 flex items-center gap-1">
                                     <Calendar size={9}/> Suggest scheduling in {clientStats.nextOptimalWindow}d
                                 </div>
                             )}
                        </div>

                        {/* Stats Grid */}
                        <div className="grid grid-cols-2 gap-2 text-[10px]">
                            <div className="bg-slate-50 p-2 rounded">
                                <span className="block text-slate-400">Recency</span>
                                <strong className="text-slate-700">{clientStats.recencyDays} days</strong>
                            </div>
                            <div className="bg-slate-50 p-2 rounded">
                                <span className="block text-slate-400">Frequency (90d)</span>
                                <strong className="text-slate-700">{clientStats.frequency90d} tx</strong>
                            </div>
                            <div className="bg-slate-50 p-2 rounded">
                                <span className="block text-slate-400">Avg Spend</span>
                                <strong className="text-slate-700">€{clientStats.avgPrice.toFixed(0)}</strong>
                            </div>
                            <div className="bg-slate-50 p-2 rounded">
                                <span className="block text-slate-400">Fav Category</span>
                                <strong className="text-blue-600">{clientStats.favoriteCategory || 'N/A'}</strong>
                            </div>
                        </div>
                    </div>
                )}

                {/* Counterfactual Controls */}
                <div className="bg-white rounded border border-slate-200 shadow-sm p-4 space-y-4">
                    <h3 className="font-bold text-xs text-slate-700 uppercase flex items-center gap-2 border-b border-slate-100 pb-2">
                        <Sliders size={12}/> Simulation Controls
                    </h3>

                    {/* Country & Stock Force */}
                    <div className="space-y-3">
                        <div className="flex justify-between items-center">
                            <span className="text-xs font-medium text-slate-600">Simulated Region</span>
                            <div className="flex items-center gap-1 bg-slate-100 rounded px-2 py-1">
                                <Globe size={10} className="text-slate-400"/>
                                <select 
                                    className="bg-transparent text-xs font-bold outline-none"
                                    value={counterfactuals.simulatedCountry || ""}
                                    onChange={e => setCounterfactuals(prev => ({...prev, simulatedCountry: e.target.value as Country || null}))}
                                >
                                    <option value="">Original ({selectedClient?.ClientCountry})</option>
                                    {countryOptions.map((country) => (
                                        <option key={country} value={country}>{country}</option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        <div className="flex justify-between items-center">
                            <span className="text-xs font-medium text-slate-600">Force #1 Stockout</span>
                            <button 
                                onClick={() => setCounterfactuals(prev => ({...prev, forceTopStockZero: !prev.forceTopStockZero}))}
                                className={`w-8 h-4 rounded-full relative transition-colors ${counterfactuals.forceTopStockZero ? 'bg-red-500' : 'bg-slate-300'}`}
                            >
                                <div className={`w-2.5 h-2.5 bg-white rounded-full absolute top-0.5 transition-all ${counterfactuals.forceTopStockZero ? 'left-5' : 'left-0.5'}`}/>
                            </button>
                        </div>
                        {counterfactuals.forceTopStockZero && (
                            <p className="text-[9px] text-red-500 italic">Visualizing Substitute Fallback Strategy</p>
                        )}
                    </div>

                    {/* Budget & Exclusions */}
                    <div className="space-y-2 pt-2 border-t border-slate-50">
                        <div className="flex justify-between text-xs">
                            <span className="text-slate-600">Budget Cap</span>
                            <span className="font-bold text-slate-800">€{counterfactuals.budgetCap}</span>
                        </div>
                        <input 
                            type="range" min="50" max="500" step="10" 
                            value={counterfactuals.budgetCap}
                            onChange={(e) => setCounterfactuals(prev => ({...prev, budgetCap: Number(e.target.value)}))}
                            className="w-full h-1 bg-slate-200 rounded-lg appearance-none cursor-pointer"
                        />
                        
                        <div className="text-xs mt-2">
                            <span className="text-slate-600 block mb-1">Category Exclusions</span>
                            <div className="flex flex-wrap gap-1">
                                {(['Football', 'Cycling', 'Running', 'Tennis'] as ProductCategory[]).map(cat => (
                                    <button 
                                        key={cat}
                                        onClick={() => toggleExclusion(cat)}
                                        className={`px-2 py-1 rounded text-[9px] font-bold border ${counterfactuals.excludedCategories.includes(cat) ? 'bg-red-50 border-red-200 text-red-600 line-through' : 'bg-white border-slate-200 text-slate-500 hover:border-slate-300'}`}
                                    >
                                        {cat}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* --- COLUMN 2: STRATEGY & EXECUTION (6 Cols) --- */}
            <div className="col-span-12 lg:col-span-6 flex flex-col gap-4">
                
                {/* Strategy Toggle */}
                <div className="bg-white p-1.5 rounded-lg border border-slate-200 shadow-sm flex gap-1">
                    {[
                        { id: 'INDIVIDUAL', label: 'Personalized', icon: User, color: 'text-blue-600', desc: 'History-based' },
                        { id: 'SEGMENT', label: 'Segment Fallback', icon: Users, color: 'text-purple-600', desc: 'Cold Start' },
                        { id: 'CLUSTER', label: 'Cluster Lookalike', icon: Layers, color: 'text-indigo-600', desc: 'ML Groups' }
                    ].map(mode => (
                        <button
                            key={mode.id}
                            onClick={() => setRecoMode(mode.id as RecoMode)}
                            className={`flex-1 flex flex-col items-center justify-center py-2 rounded-md transition-all ${recoMode === mode.id ? 'bg-slate-50 shadow-inner border border-slate-100' : 'hover:bg-slate-50'}`}
                        >
                            <div className={`flex items-center gap-1.5 font-bold text-xs ${recoMode === mode.id ? mode.color : 'text-slate-400'}`}>
                                <mode.icon size={12}/> {mode.label}
                            </div>
                            <span className="text-[9px] text-slate-400 mt-0.5">{mode.desc}</span>
                        </button>
                    ))}
                </div>

                {/* XAI Chart: Arbitration */}
                {topActiveRec && (
                    <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-4 h-56">
                        <div className="mb-2">
                            <h4 className="font-bold text-xs text-slate-700 uppercase flex items-center gap-2">
                                <HelpCircle size={12}/> Stacking Arbitration
                            </h4>
                            <p className="text-[10px] text-slate-500 mt-1 italic">
                                {topActiveRec.arbitrationText}
                            </p>
                        </div>
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart layout="vertical" data={breakdownData} margin={{top: 5, right: 30, left: 40, bottom: 5}}>
                                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9"/>
                                <XAxis type="number" fontSize={10} axisLine={false} tickLine={false}/>
                                <YAxis dataKey="name" type="category" fontSize={10} axisLine={false} tickLine={false} width={40}/>
                                <Tooltip cursor={{fill: 'transparent'}} contentStyle={{fontSize: '11px', borderRadius: '4px'}}/>
                                <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={16}>
                                    {breakdownData.map((entry, index) => (
                                        <Cell key={`cell-${index}`} fill={entry.fill} />
                                    ))}
                                </Bar>
                            </BarChart>
                        </ResponsiveContainer>
                    </div>
                )}

                {/* Main Recommendation Table */}
                <div className="bg-white rounded-lg border border-slate-200 shadow-sm flex-1 flex flex-col min-h-[300px]">
                    <div className="p-3 border-b border-slate-100 flex justify-between items-center">
                        <h3 className="font-bold text-sm text-slate-800 flex items-center gap-2">
                            <CheckCircle size={14} className="text-green-600"/> Ranked Candidates
                        </h3>
                        <span className="text-[10px] bg-slate-100 text-slate-500 px-2 py-1 rounded font-bold">
                            Sorted by: Expected Uplift
                        </span>
                    </div>
                    
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-100">
                                <tr>
                                    <th className="px-3 py-2">Rank</th>
                                    <th className="px-3 py-2">Product</th>
                                    <th className="px-3 py-2 group cursor-help relative">
                                        <span className="border-b border-dotted border-slate-400">Exp. Uplift (€)</span>
                                        <div className="absolute hidden group-hover:block bg-slate-800 text-white p-2 rounded z-50 w-48 top-6 left-0 shadow-xl">
                                            <p className="font-normal text-[10px]">Formula: P(conv) * Price - Cost</p>
                                        </div>
                                    </th>
                                    <th className="px-3 py-2">Status</th>
                                    <th className="px-3 py-2 text-right">Action</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-50">
                                {recommendations.map((rec, index) => {
                                    const isOOS = rec.stockStatus === 'Out of Stock';
                                    // Ghost Row Styling (Revenue at Risk)
                                    if (rec.isGhost) {
                                        return (
                                            <tr key="ghost" className="bg-red-50/50 opacity-60">
                                                <td className="px-3 py-3 font-bold text-red-400">#1</td>
                                                <td className="px-3 py-3 line-through text-red-400">
                                                    {rec.product.FamilyLevel1}
                                                    <span className="block text-[9px] no-underline text-red-500 font-bold mt-1">
                                                        Revenue at Risk
                                                    </span>
                                                </td>
                                                <td className="px-3 py-3 line-through text-red-400">€{rec.expectedUplift}</td>
                                                <td className="px-3 py-3 text-red-500 font-bold text-[10px]">OOS</td>
                                                <td className="px-3 py-3 text-right">
                                                    <span className="text-[9px] text-red-400 font-bold">Unfulfillable</span>
                                                </td>
                                            </tr>
                                        );
                                    }

                                    return (
                                        <tr key={index} className={`group hover:bg-slate-50 transition-colors ${rec.isSubstitute ? 'bg-green-50/50 ring-1 ring-inset ring-green-100' : ''}`}>
                                            <td className="px-3 py-3 font-bold text-slate-400 relative">
                                                #{rec.rank}
                                            </td>
                                            <td className="px-3 py-3">
                                                <div className="font-bold text-slate-800 flex items-center gap-2">
                                                    {rec.product.FamilyLevel1}
                                                    {rec.alertBadges.map(b => (
                                                        <span key={b} className={`text-[8px] px-1 rounded font-bold border ${rec.isSubstitute ? 'bg-green-100 border-green-200 text-green-700' : 'bg-red-50 border-red-100 text-red-600'}`}>
                                                            {b}
                                                        </span>
                                                    ))}
                                                </div>
                                                <div className="text-[10px] text-slate-500 flex items-center gap-2">
                                                    {rec.product.Category} • €{rec.product.Price}
                                                    <span className={`px-1 rounded text-[8px] font-bold ${rec.confidenceZone === 'High' ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
                                                        {rec.confidenceZone}
                                                    </span>
                                                </div>
                                            </td>
                                            <td className="px-3 py-3 font-bold text-slate-700">
                                                €{rec.expectedUplift.toFixed(2)}
                                            </td>
                                            <td className="px-3 py-3">
                                                {isOOS ? (
                                                    <div className="flex flex-col">
                                                        <span className="flex items-center gap-1 text-[10px] font-bold text-red-600">
                                                            <X size={10}/> OOS
                                                        </span>
                                                        {rec.fallbackProduct && (
                                                            <span className="text-[9px] text-slate-400 flex items-center gap-1 mt-0.5">
                                                                <TrendingUp size={8}/> Alt: {rec.fallbackProduct.FamilyLevel1}
                                                            </span>
                                                        )}
                                                    </div>
                                                ) : (
                                                    <span className="flex items-center gap-1 text-[10px] font-bold text-green-600">
                                                        <CheckCircle size={10}/> In Stock
                                                    </span>
                                                )}
                                            </td>
                                            <td className="px-3 py-3 text-right flex justify-end gap-2">
                                                <button 
                                                    onClick={() => setPreviewRec(rec)}
                                                    className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors"
                                                    title="Preview Creative"
                                                >
                                                    <ImageIcon size={14}/>
                                                </button>
                                                <button 
                                                    onClick={() => onDeploy(rec)}
                                                    disabled={!govStatus.eligible || (isOOS && !rec.fallbackProduct)}
                                                    className={`px-3 py-1 rounded text-[10px] font-bold shadow-sm disabled:bg-slate-300 disabled:cursor-not-allowed text-white ${shouldSchedule ? 'bg-amber-500 hover:bg-amber-600' : 'bg-blue-600 hover:bg-blue-700'}`}
                                                >
                                                    {shouldSchedule ? 'Schedule' : 'Deploy'}
                                                </button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            {/* --- COLUMN 3: ANALYTICS & OUTLOOK (3 Cols) --- */}
            <div className="col-span-12 lg:col-span-3 flex flex-col gap-4 overflow-y-auto pl-1">
                
                {/* Chart 2: Profit-Qini Curve */}
                <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-4 h-52">
                    <h4 className="font-bold text-xs text-slate-700 uppercase flex items-center gap-2">
                        <TrendingUp size={12}/> Target Efficiency: Profit-Qini
                    </h4>
                    <p className="text-[9px] text-slate-400 mb-2">
                        {selectedClient ? `Scope: selected recommendation stack for ${selectedClient.ClientID}` : 'Scope: global benchmark'}
                    </p>
                    <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={qiniData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false}/>
                            <XAxis dataKey="name" fontSize={9} axisLine={false} tickLine={false}/>
                            <YAxis fontSize={9} axisLine={false} tickLine={false} tickFormatter={(v) => `€${v}`}/>
                            <Tooltip contentStyle={{fontSize: '10px'}}/>
                            <Legend wrapperStyle={{fontSize: '9px'}}/>
                            <Line type="monotone" dataKey="model" stroke="#2563eb" strokeWidth={2} dot={false} name="AI Model (€)"/>
                            <Line type="monotone" dataKey="random" stroke="#94a3b8" strokeDasharray="3 3" dot={false} name="Random (€)"/>
                        </LineChart>
                    </ResponsiveContainer>
                </div>

                {/* Chart 3: Affinity Heatmap (Context) */}
                <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-4 h-48">
                    <h4 className="font-bold text-xs text-slate-700 uppercase flex items-center gap-2">
                        <Layers size={12}/> Category Affinity
                    </h4>
                    <p className="text-[9px] text-slate-400 mb-2">Scope: {affinityScope.label}</p>
                    <ResponsiveContainer width="100%" height="100%">
                        <ScatterChart margin={{ top: 10, right: 10, bottom: 10, left: 10 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9"/>
                            <XAxis type="category" dataKey="x" name="Category" fontSize={9} axisLine={false} tickLine={false}/>
                            <YAxis type="category" dataKey="y" name="Paired With" fontSize={9} axisLine={false} tickLine={false} width={50}/>
                            <ZAxis type="number" dataKey="z" range={[20, 200]} name="Strength" />
                            <Tooltip cursor={{ strokeDasharray: '3 3' }} contentStyle={{fontSize: '10px'}}/>
                            <Scatter data={affinityData} fill="#8884d8">
                                {affinityData.map((entry, index) => (
                                    <Cell key={`cell-${index}`} fill={entry.z > 70 ? '#4f46e5' : '#a5b4fc'} />
                                ))}
                            </Scatter>
                        </ScatterChart>
                    </ResponsiveContainer>
                </div>

                {/* Chart 4: Segment Outlook (Existing) */}
                {selectedClient && segmentData && (
                    <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-4 h-56">
                        <div className="flex justify-between items-center mb-2">
                            <h4 className="font-bold text-xs text-slate-700 uppercase flex items-center gap-2">
                                <Clock size={12}/> {recoMode === 'CLUSTER' ? 'Cluster Outlook' : 'Segment Trend'}
                            </h4>
                            {segmentData.lowDataWarning && <span className="text-[8px] bg-amber-50 text-amber-700 px-1 rounded border border-amber-100">Low Data</span>}
                        </div>
                        <ResponsiveContainer width="100%" height="100%">
                            <ComposedChart data={segmentData.history}>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                                <XAxis dataKey="monthLabel" fontSize={9} axisLine={false} tickLine={false} />
                                <YAxis fontSize={9} axisLine={false} tickLine={false} tickFormatter={(val) => `${(val*100).toFixed(0)}%`} />
                                <Tooltip contentStyle={{fontSize: '10px'}} />
                                <Area type="monotone" dataKey="ci" stroke="none" fill={recoMode === 'CLUSTER' ? '#e0e7ff' : '#bfdbfe'} />
                                <Line type="monotone" dataKey="meanShare" stroke={recoMode === 'CLUSTER' ? '#4f46e5' : '#2563eb'} strokeWidth={2} dot={{r:2}} />
                            </ComposedChart>
                        </ResponsiveContainer>
                    </div>
                )}
            </div>

            {/* --- MODAL: CREATIVE PREVIEW --- */}
            {previewRec && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
                    <div className="bg-white rounded-xl shadow-2xl max-w-sm w-full overflow-hidden animate-in zoom-in-95 duration-200">
                        <div className="p-3 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                            <h3 className="font-bold text-sm text-slate-800 flex items-center gap-2">
                                <Zap size={14} className="text-yellow-500"/> Creative Preview
                            </h3>
                            <button onClick={() => setPreviewRec(null)} className="text-slate-400 hover:text-slate-600">
                                <X size={18}/>
                            </button>
                        </div>
                        <div className="p-0">
                            <div className="relative h-48 bg-slate-100">
                                <img 
                                    src={`${PREVIEW_IMAGE_BASE}/${previewRec.product.ProductID}/600/400`} 
                                    alt="Product"
                                    className="w-full h-full object-cover"
                                />
                                {previewRec.stockStatus === 'Out of Stock' && (
                                    <div className="absolute inset-0 bg-white/60 flex items-center justify-center">
                                        <span className="bg-red-600 text-white px-3 py-1 rounded font-bold text-xs shadow-lg">OUT OF STOCK</span>
                                    </div>
                                )}
                            </div>
                            <div className="p-5">
                                <div className="flex justify-between items-start mb-2">
                                    <div>
                                        <div className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">{previewRec.product.Category}</div>
                                        <h2 className="text-lg font-bold text-slate-900 leading-tight">{previewRec.product.FamilyLevel1}</h2>
                                    </div>
                                    <span className="text-lg font-bold text-blue-600">€{previewRec.product.Price}</span>
                                </div>
                                <p className="text-xs text-slate-600 mb-4 bg-slate-50 p-2 rounded border border-slate-100 italic">
                                    "{previewRec.proofs[0]}"
                                </p>
                                <div className="space-y-2">
                                    <button className={`w-full text-white py-2.5 rounded-lg font-bold text-sm shadow-sm ${shouldSchedule ? 'bg-amber-500 hover:bg-amber-600' : 'bg-blue-600 hover:bg-blue-700'}`}>
                                        {shouldSchedule ? `Schedule Email (Optimal: +${clientStats?.nextOptimalWindow}d)` : 'Send Email Now'}
                                    </button>
                                    <button className="w-full bg-white border border-slate-200 text-slate-700 py-2.5 rounded-lg font-bold text-sm hover:bg-slate-50">
                                        Test Push
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

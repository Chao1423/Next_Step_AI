
import React, { useState, useMemo } from 'react';
import { Client, Recommendation, AppEvent, GovernanceState, Product, Channel } from '../types';
import { 
    Monitor, MousePointer, Mail, Bell, Shield, Zap, ShoppingCart, 
    CheckCircle, AlertOctagon, Send, Lock, X, Check
} from 'lucide-react';
import { BarChart, Bar, Tooltip, ResponsiveContainer, Cell } from 'recharts';

interface SimulationProps {
    client: Client | null;
    recommendation: Recommendation | null; 
    recommendations: Recommendation[]; 
    events: AppEvent[];
    onSimulate: (type: 'Click' | 'Purchase' | 'Ignore' | 'AddToCart' | 'PurchaseOther') => void;
    onSend: (channel: Channel) => void;
    governance: GovernanceState;
    setGovernance: React.Dispatch<React.SetStateAction<GovernanceState>>;
}

// --- IMAGE MAPPING LIBRARY (CATEGORY-ONLY) ---

const categoryImageMap: Record<string, string> = {
    Football: "https://images.unsplash.com/photo-1579952363873-27f3bade9f55?auto=format&fit=crop&w=800&q=80",
    Cycling: "https://images.unsplash.com/photo-1517649763962-0c623066013b?auto=format&fit=crop&w=800&q=80",
    Running: "https://images.unsplash.com/photo-1452626038306-9aae5e071dd3?auto=format&fit=crop&w=800&q=80",
    Tennis: "https://images.unsplash.com/photo-1595435934249-5df7ed86e1c0?auto=format&fit=crop&w=800&q=80",
    Rugby: "https://images.unsplash.com/photo-1652107990078-71ac8b908302?auto=format&fit=crop&fm=jpg&ixlib=rb-4.1.0&q=80&w=1200",
    Handball: "https://images.unsplash.com/photo-1553627220-92f0446b6a5f?auto=format&fit=crop&fm=jpg&ixlib=rb-4.1.0&q=80&w=1200",
    Badminton: "https://images.unsplash.com/photo-1626224583764-f87db24ac4ea?auto=format&fit=crop&w=800&q=80",
    Softball: "https://images.unsplash.com/photo-1508344928928-7165b67de128?auto=format&fit=crop&w=800&q=80",
    Hockey: "https://images.unsplash.com/photo-1515703407324-5f753afd8be8?auto=format&fit=crop&w=800&q=80",
    Beach: "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=800&q=80",
    Basketball: "https://images.unsplash.com/photo-1546519638-68e109498ffc?auto=format&fit=crop&w=800&q=80",
    Baseball: "https://images.unsplash.com/photo-1471295253337-3ceaaedca402?auto=format&fit=crop&w=800&q=80",
    Volleyball: "https://images.unsplash.com/photo-1703146173916-ed35259d1f29?ixlib=rb-4.1.0&q=85&fm=jpg&crop=entropy&cs=srgb",
    Golf: "https://images.unsplash.com/photo-1535131749006-b7f58c99034b?auto=format&fit=crop&w=800&q=80",
    Cricket: "https://images.unsplash.com/photo-1540747913346-19e32dc3e97e?auto=format&fit=crop&w=800&q=80",
    Skating: "https://unsplash.com/photos/person-wearing-white-nike-sneakers-3k4PyCfGDLs",
    Skiing: "https://images.unsplash.com/photo-1550047510-250d106d1ac8?ixlib=rb-4.1.0&q=85&fm=jpg&crop=entropy&cs=srgb",
    Gymnastics: "https://images.unsplash.com/photo-1505619730259-b1288d154955?auto=format&fit=crop&fm=jpg&ixid=M3wxMjA3fDB8MHxzZWFyY2h8Mnx8Z3ltbmFzdGljc3xlbnwwfHwwfHx8MA%3D%3D&ixlib=rb-4.1.0&q=60&w=3000",
    Swimming: "https://images.unsplash.com/photo-1600965962102-9d260a71890d?auto=format&fit=crop&w=800&q=80",
};

const genericImage = "https://placehold.co/600x400/e2e8f0/64748b?text=Sports+Gear";

const getProductImage = (product: Product | null | undefined): string => {
    if (!product) return "https://placehold.co/600x400/e2e8f0/94a3b8?text=No+Product";
    if (categoryImageMap[product.Category]) return categoryImageMap[product.Category];
    return genericImage;
};

const getProductImageFallback = (product: Product | null | undefined): string => {
    if (!product) return genericImage;
    const categoryText = encodeURIComponent(product.Category || "Sports");
    return `https://placehold.co/600x400/e2e8f0/64748b?text=${categoryText}`;
};

// --- FRAMES ---

const PhoneFrame: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="w-[300px] h-[550px] bg-slate-900 rounded-[2.5rem] p-3 border-4 border-slate-800 shadow-2xl mx-auto relative ring-4 ring-slate-200/50">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-32 h-6 bg-slate-900 rounded-b-xl z-20"></div>
        <div className="bg-slate-100 w-full h-full rounded-[2rem] overflow-hidden relative flex flex-col font-sans">
            <div className="h-8 bg-slate-900 text-white text-[10px] flex justify-between items-center px-6 pt-2">
                <span>9:41</span>
                <span>5G</span>
            </div>
            {children}
            <div className="mt-auto h-1 bg-slate-900/10 mx-20 mb-2 rounded-full"></div>
        </div>
    </div>
);

const BrowserFrame: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="w-full h-[550px] bg-white rounded-lg shadow-xl border border-slate-200 flex flex-col overflow-hidden font-sans">
        <div className="bg-slate-100 border-b border-slate-200 p-2 flex items-center gap-2">
            <div className="flex gap-1.5">
                <div className="w-2.5 h-2.5 rounded-full bg-red-400"></div>
                <div className="w-2.5 h-2.5 rounded-full bg-amber-400"></div>
                <div className="w-2.5 h-2.5 rounded-full bg-green-400"></div>
            </div>
            <div className="flex-1 bg-white border border-slate-200 rounded h-6 mx-4 text-[10px] flex items-center px-2 text-slate-400">
                <Lock size={8} className="mr-1"/> secure.nextplay-ai.com/shop
            </div>
        </div>
        <div className="flex-1 overflow-y-auto relative bg-white">
            {children}
        </div>
    </div>
);

const EmailFrame: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="w-full h-[550px] bg-white rounded-lg shadow-xl border border-slate-200 flex flex-col overflow-hidden font-sans">
         <div className="bg-blue-600 p-3 text-white flex justify-between items-center shadow-sm z-10">
             <div className="flex items-center gap-2 text-xs font-bold"><Mail size={14}/> Inbox (1)</div>
             <div className="w-6 h-6 bg-blue-500 rounded-full text-[10px] flex items-center justify-center">JP</div>
         </div>
         <div className="flex-1 bg-slate-50 p-4 overflow-y-auto">
             {children}
         </div>
    </div>
);

// --- PREVIEW COMPONENTS (STRICT LAYOUTS) ---

const PushPreview: React.FC<{ item: { product: Product, isFallback: boolean } }> = ({ item }) => (
    <div className="relative h-full bg-[url('https://images.unsplash.com/photo-1550989460-0adf9ea622e2?q=80&w=600&auto=format&fit=crop')] bg-cover">
        <div className="absolute inset-0 bg-black/20 backdrop-blur-[2px]"></div>
        <div className="mt-4 mx-3 bg-white/95 backdrop-blur-md rounded-2xl p-3 shadow-xl animate-in slide-in-from-top-4 duration-500">
            <div className="flex justify-between items-start mb-2">
                <div className="flex items-center gap-2">
                    <div className="w-5 h-5 bg-black rounded-md flex items-center justify-center text-white text-[10px] font-bold">R</div>
                    <span className="text-xs font-bold text-slate-800">NextPlay AI</span>
                </div>
                <span className="text-[10px] text-slate-500">Now</span>
            </div>
            
            <div className="flex gap-3">
                <div className="w-12 h-12 flex-shrink-0 bg-slate-100 rounded-lg overflow-hidden border border-slate-200">
                    <img 
                        src={getProductImage(item.product)} 
                        alt={item.product.FamilyLevel1}
                        onError={(e) => {
                            e.currentTarget.onerror = null;
                            e.currentTarget.src = getProductImageFallback(item.product);
                        }}
                        className="w-full h-full object-cover"
                    />
                </div>
                <div className="flex-1 min-w-0">
                    <h4 className="text-xs font-bold text-slate-900 mb-0.5 truncate">
                        Picked for you {item.isFallback && '(Alt)'}
                    </h4>
                    <p className="text-[11px] text-slate-700 leading-tight line-clamp-2">
                        Because you like {item.product.Category}, check out the <strong>{item.product.FamilyLevel1}</strong>.
                    </p>
                </div>
            </div>

            <div className="flex gap-2 mt-3">
                <button className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-800 text-[10px] font-bold py-2 rounded-lg transition-colors">Dismiss</button>
                <button className="flex-1 bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-bold py-2 rounded-lg transition-colors">Open</button>
            </div>
        </div>
    </div>
);

const EmailPreview: React.FC<{ item: { product: Product, isFallback: boolean } }> = ({ item }) => (
    <div className="max-w-md mx-auto bg-white shadow-sm border border-slate-200 rounded-md overflow-hidden font-sans">
        <div className="border-b border-slate-100 p-4">
            <h2 className="font-bold text-lg text-slate-900 mb-1">Your next favorite gear is here.</h2>
            <div className="text-xs text-slate-500 flex gap-2">
                <span>From: <strong>NextPlay AI</strong></span>
                <span>•</span>
                <span>To: <strong>You</strong></span>
            </div>
        </div>
        <div className="p-6 bg-slate-50/50">
            <div className="bg-white p-6 rounded-lg border border-slate-200 text-center">
                <div className="w-full h-40 bg-slate-100 rounded mb-4 overflow-hidden relative">
                    <img 
                        src={getProductImage(item.product)}
                        alt={item.product.FamilyLevel1}
                        onError={(e) => {
                            e.currentTarget.onerror = null;
                            e.currentTarget.src = getProductImageFallback(item.product);
                        }}
                        className="w-full h-full object-cover"
                    />
                </div>
                <h3 className="text-xl font-bold text-slate-900 mb-2">{item.product.FamilyLevel1}</h3>
                <p className="text-sm text-slate-600 mb-6 px-4">
                    We noticed you've been looking at {item.product.Category}. Check out our latest arrival in {item.product.Universe}s.
                </p>
                {item.isFallback && (
                    <div className="mb-4 inline-block bg-amber-50 text-amber-700 px-3 py-1 rounded-full text-[10px] font-bold border border-amber-100">
                        Popular Item: Selling Fast
                    </div>
                )}
                <div className="mb-6">
                    <span className="text-3xl font-bold text-slate-900">€{item.product.Price}</span>
                </div>
                <button className="bg-blue-600 text-white px-8 py-3 rounded-md font-bold text-sm hover:bg-blue-700 shadow-sm w-full">
                    View Product
                </button>
            </div>
            <div className="mt-8 text-center">
                <p className="text-[10px] text-slate-400">
                    You received this email because you opted in to marketing updates.
                    <br/>
                    <a href="#" className="underline hover:text-slate-600">Unsubscribe</a> • <a href="#" className="underline hover:text-slate-600">Privacy Policy</a>
                </p>
            </div>
        </div>
    </div>
);

const WebPreview: React.FC<{ items: ({ product: Product, isFallback: boolean } | null)[] }> = ({ items }) => (
    <div className="font-sans">
        {/* Fake Nav */}
        <div className="border-b border-slate-100 p-4 flex justify-between items-center sticky top-0 bg-white/95 backdrop-blur z-20">
            <span className="font-bold text-lg tracking-tight text-slate-900">NEXTPLAY<span className="text-blue-600"> AI</span></span>
            <div className="flex gap-4 text-xs font-bold text-slate-500">
                <span>New</span><span>Men</span><span>Women</span><span>Sale</span>
            </div>
            <ShoppingCart size={18} className="text-slate-700"/>
        </div>

        {/* Hero Banner (Generic) */}
        <div className="bg-slate-900 text-white p-8 text-center mb-8 relative overflow-hidden">
            <div className="absolute inset-0 opacity-20">
                <img src="https://images.unsplash.com/photo-1519389950473-47ba0277781c?auto=format&fit=crop&w=800&q=80" className="w-full h-full object-cover" alt="Background"/>
            </div>
            <div className="relative z-10">
                <h1 className="text-2xl font-bold mb-2">New Season Arrivals</h1>
                <p className="text-slate-300 text-sm mb-4">Gear up for your next record.</p>
                <button className="bg-white text-slate-900 px-6 py-2 rounded-full text-xs font-bold hover:bg-slate-100">Shop Collection</button>
            </div>
        </div>

        {/* Carousel / Grid - Strictly 3 Items */}
        <div className="max-w-4xl mx-auto px-4 mb-12">
            <div className="flex items-center gap-2 mb-4">
                <div className="h-4 w-1 bg-blue-600 rounded-full"></div>
                <h2 className="text-lg font-bold text-slate-800">Top 3 Recommendations for You</h2>
            </div>
            
            <div className="grid grid-cols-3 gap-4">
                {items.map((slot, i) => {
                    if (!slot) {
                        return (
                            <div key={i} className="bg-slate-50 border border-slate-200 border-dashed rounded-lg flex flex-col items-center justify-center h-64 text-slate-400">
                                <AlertOctagon size={24} className="mb-2 opacity-50"/>
                                <span className="text-xs font-bold">Slot #{i+1} Empty</span>
                            </div>
                        );
                    }
                    const { product, isFallback } = slot;
                    return (
                        <div key={product.ProductID} className="bg-white border border-slate-200 rounded-lg overflow-hidden group hover:shadow-md transition-all">
                            <div className="h-40 bg-slate-100 relative overflow-hidden">
                                <img 
                                    src={getProductImage(product)} 
                                    alt={product.FamilyLevel1}
                                    onError={(e) => {
                                        e.currentTarget.onerror = null;
                                        e.currentTarget.src = getProductImageFallback(product);
                                    }}
                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                                />
                                {isFallback && (
                                    <div className="absolute top-2 right-2 bg-amber-100 text-amber-800 text-[9px] font-bold px-1.5 py-0.5 rounded border border-amber-200">
                                        Alt
                                    </div>
                                )}
                            </div>
                            <div className="p-4">
                                <h3 className="font-bold text-slate-900 text-sm truncate mb-1">{product.FamilyLevel1}</h3>
                                <p className="text-xs text-slate-500 mb-3">{product.Category}</p>
                                <div className="flex justify-between items-center">
                                    <span className="font-bold text-slate-900">€{product.Price}</span>
                                    <button className="bg-slate-900 text-white p-1.5 rounded hover:bg-slate-800">
                                        <ShoppingCart size={14}/>
                                    </button>
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    </div>
);

// --- MAIN COMPONENT ---

function channelTopN(channel: Channel) {
  if (channel === "web") return 3;
  return 1; // email + push
}

export const SimulationWindow: React.FC<SimulationProps> = ({
    client, recommendation, recommendations, events, onSimulate, onSend, governance, setGovernance
}) => {
    
    // 1. Single source of truth for channel
    const [selectedChannel, setSelectedChannel] = useState<Channel>('email');

    const orderedRecommendations = useMemo(() => {
        if (!recommendation) return recommendations;
        const selectedProductId = recommendation.product.ProductID;
        const remaining = recommendations.filter((rec) => rec.product.ProductID !== selectedProductId);
        return [recommendation, ...remaining];
    }, [recommendation, recommendations]);

    // 2. Deterministic Display Logic
    const displayProducts = useMemo(() => {
        const topN = channelTopN(selectedChannel);
        const slots: ({ product: Product, isFallback: boolean } | null)[] = [];
        
        // Loop through recommendations strictly by rank
        for (const rec of orderedRecommendations) {
            if (slots.length >= topN) break;
            
            // Logic: In Stock -> Fallback -> Skip
            if (rec.stockStatus === 'In Stock') {
                slots.push({ product: rec.product, isFallback: false });
            } else if (rec.fallbackProduct) {
                slots.push({ product: rec.fallbackProduct, isFallback: true });
            }
            // Else: unavailable, do not add to slots (try next rec)
        }

        // Pad with nulls if Web needs 3 and found fewer
        while (slots.length < topN) {
            slots.push(null);
        }

        return slots;
    }, [selectedChannel, orderedRecommendations]);

    // Derived state for Action Panel & Metrics
    const effectiveItem = displayProducts.length > 0 ? displayProducts[0] : null;
    const isUnavailable = !effectiveItem;

    // --- Metrics & Governance Checks (Existing Logic Preserved) ---
    const channelEvents = useMemo(() => events.filter(e => e.channel === selectedChannel), [events, selectedChannel]);
    const impressions = channelEvents.filter(e => e.type === 'Impression').length;
    const clicks = channelEvents.filter(e => e.type === 'Click').length;
    const purchases = channelEvents.filter(e => e.type === 'Purchase').length;
    const ctr = impressions > 0 ? ((clicks / impressions) * 100).toFixed(1) : "—";
    const cvr = clicks > 0 ? ((purchases / clicks) * 100).toFixed(1) : "—";
    
    const funnelData = [
        { name: 'Sent', value: channelEvents.filter(e => e.type === 'DeployEmail').length, fill: '#cbd5e1' },
        { name: 'Open/Imp', value: impressions, fill: '#60a5fa' },
        { name: 'Click', value: clicks, fill: '#3b82f6' },
        { name: 'Purchase', value: purchases, fill: '#10b981' }
    ];

    const channelOptIn = governance.channelOptIn[selectedChannel];
    const recentSends = events.filter(e => 
        e.channel === selectedChannel && 
        (e.type === 'DeployEmail') && 
        new Date(e.timestamp) > new Date(Date.now() - 30*24*3600*1000)
    ).length;
    const isFatigued = recentSends >= governance.maxContacts30d;
    
    let statusText = "Ready";
    let statusColor = "text-green-600";
    let isSuppressed = false;

    if (!channelOptIn) {
        statusText = "Opted Out";
        statusColor = "text-red-500";
        isSuppressed = true;
    } else if (isFatigued) {
        statusText = "Fatigue Capped";
        statusColor = "text-amber-500";
        isSuppressed = true;
    }

    return (
        <div className="p-4 bg-slate-50 min-h-full flex flex-col xl:flex-row gap-6 items-start font-sans text-slate-800">
            
            {/* LEFT: CHANNEL CONFIG & PREVIEW */}
            <div className="flex-1 w-full space-y-6">
                
                {/* 1. Channel Switcher with Explicit Layout Labels */}
                <div className="bg-white p-2 rounded-lg shadow-sm border border-slate-200 flex justify-center gap-4">
                    <button 
                        onClick={() => setSelectedChannel('email')}
                        className={`flex flex-col items-center px-4 py-2 rounded-md transition-all ${selectedChannel === 'email' ? 'bg-blue-100 text-blue-700 shadow-sm ring-1 ring-blue-200' : 'text-slate-500 hover:bg-slate-50'}`}
                    >
                        <div className="flex items-center gap-2 font-bold text-sm"><Mail size={16}/> Email</div>
                        <span className="text-[9px] opacity-75 font-medium">Hero (Top 1)</span>
                    </button>
                    <button 
                        onClick={() => setSelectedChannel('push')}
                        className={`flex flex-col items-center px-4 py-2 rounded-md transition-all ${selectedChannel === 'push' ? 'bg-indigo-100 text-indigo-700 shadow-sm ring-1 ring-indigo-200' : 'text-slate-500 hover:bg-slate-50'}`}
                    >
                        <div className="flex items-center gap-2 font-bold text-sm"><Bell size={16}/> Push</div>
                        <span className="text-[9px] opacity-75 font-medium">Hero (Top 1)</span>
                    </button>
                    <button 
                        onClick={() => setSelectedChannel('web')}
                        className={`flex flex-col items-center px-4 py-2 rounded-md transition-all ${selectedChannel === 'web' ? 'bg-purple-100 text-purple-700 shadow-sm ring-1 ring-purple-200' : 'text-slate-500 hover:bg-slate-50'}`}
                    >
                        <div className="flex items-center gap-2 font-bold text-sm"><Zap size={16}/> Web</div>
                        <span className="text-[9px] opacity-75 font-medium">Carousel (Top 3)</span>
                    </button>
                </div>

                {/* 2. Visual Preview Area */}
                <div className="flex justify-center items-start min-h-[600px] pt-4">
                    
                    {/* EMAIL: Hero (1 Item) */}
                    {selectedChannel === 'email' && (
                        <div className="w-full max-w-xl animate-in fade-in zoom-in-95 duration-300">
                            <EmailFrame>
                                {effectiveItem ? (
                                    <EmailPreview item={effectiveItem} />
                                ) : (
                                    <div className="flex flex-col items-center justify-center h-full text-slate-400 gap-2">
                                        <AlertOctagon size={32}/>
                                        <span className="font-bold">Item Unavailable (OOS + No Fallback)</span>
                                    </div>
                                )}
                            </EmailFrame>
                        </div>
                    )}

                    {/* PUSH: Hero (1 Item) */}
                    {selectedChannel === 'push' && (
                        <div className="animate-in fade-in zoom-in-95 duration-300">
                            <PhoneFrame>
                                {effectiveItem ? (
                                    <PushPreview item={effectiveItem} />
                                ) : (
                                    <div className="p-4 text-center text-slate-400 mt-20">
                                        <span className="text-xs font-bold">No Notification Sent (Unavailable)</span>
                                    </div>
                                )}
                            </PhoneFrame>
                        </div>
                    )}

                    {/* WEB: Carousel (3 Items) */}
                    {selectedChannel === 'web' && (
                        <div className="w-full max-w-4xl animate-in fade-in zoom-in-95 duration-300">
                            <BrowserFrame>
                                <WebPreview items={displayProducts} />
                            </BrowserFrame>
                        </div>
                    )}
                </div>
            </div>

            {/* RIGHT: CONTROLS & METRICS */}
            <div className="w-full xl:w-96 space-y-6 flex-shrink-0">
                
                {/* Governance Panel */}
                <div className="bg-white p-4 rounded-lg shadow-sm border border-slate-200 text-xs">
                    <h3 className="font-bold text-slate-700 uppercase flex items-center gap-2 mb-3 border-b pb-2">
                        <Shield size={14}/> Preferences & Controls
                    </h3>
                    
                    <div className="space-y-3">
                        <div className={`flex justify-between items-center p-2 rounded border ${isSuppressed ? 'bg-red-50 border-red-100' : 'bg-green-50 border-green-100'}`}>
                            <span className="font-bold text-slate-700">Channel Status</span>
                            <span className={`font-bold ${statusColor} flex items-center gap-1`}>
                                {isSuppressed ? <Lock size={10}/> : <CheckCircle size={10}/>} {statusText}
                            </span>
                        </div>

                        <div className="space-y-2">
                            <div className="flex justify-between items-center">
                                <span>Email Opt-in</span>
                                <button onClick={() => setGovernance(prev => ({...prev, channelOptIn: {...prev.channelOptIn, email: !prev.channelOptIn.email}}))} className={`w-8 h-4 rounded-full relative transition-colors ${governance.channelOptIn.email ? 'bg-green-500' : 'bg-slate-300'}`}>
                                    <div className={`w-2.5 h-2.5 bg-white rounded-full absolute top-0.5 transition-all ${governance.channelOptIn.email ? 'left-5' : 'left-0.5'}`}/>
                                </button>
                            </div>
                            <div className="flex justify-between items-center">
                                <span>Push Opt-in</span>
                                <button onClick={() => setGovernance(prev => ({...prev, channelOptIn: {...prev.channelOptIn, push: !prev.channelOptIn.push}}))} className={`w-8 h-4 rounded-full relative transition-colors ${governance.channelOptIn.push ? 'bg-green-500' : 'bg-slate-300'}`}>
                                    <div className={`w-2.5 h-2.5 bg-white rounded-full absolute top-0.5 transition-all ${governance.channelOptIn.push ? 'left-5' : 'left-0.5'}`}/>
                                </button>
                            </div>
                            <div className="flex justify-between items-center">
                                <span>Web Personalization</span>
                                <button onClick={() => setGovernance(prev => ({...prev, channelOptIn: {...prev.channelOptIn, web: !prev.channelOptIn.web}}))} className={`w-8 h-4 rounded-full relative transition-colors ${governance.channelOptIn.web ? 'bg-green-500' : 'bg-slate-300'}`}>
                                    <div className={`w-2.5 h-2.5 bg-white rounded-full absolute top-0.5 transition-all ${governance.channelOptIn.web ? 'left-5' : 'left-0.5'}`}/>
                                </button>
                            </div>
                        </div>
                        <div className="pt-2 border-t mt-2 flex justify-between text-slate-500">
                            <span>Fatigue Cap (30d)</span>
                            <strong>{recentSends} / {governance.maxContacts30d}</strong>
                        </div>
                    </div>
                </div>

                {/* Action Panel */}
                <div className="bg-white p-4 rounded-lg shadow-sm border border-slate-200">
                    <h3 className="text-xs font-bold text-slate-700 uppercase mb-3 flex items-center gap-2">
                        <Zap size={14}/> Actions
                    </h3>
                    <button 
                        onClick={() => onSend(selectedChannel)}
                        disabled={isSuppressed || isUnavailable}
                        className="w-full bg-blue-600 text-white py-2 rounded font-bold text-xs hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                    >
                        <Send size={12}/> 
                        {isSuppressed ? 'Suppressed' : isUnavailable ? 'Item Unavailable' : `Send to ${selectedChannel.toUpperCase()}`}
                    </button>
                    <p className="text-[10px] text-center text-slate-400 mt-2">
                        Logs "Send" & "Impression" for {selectedChannel}.
                    </p>
                </div>

                {/* Simulator Interaction */}
                <div className="bg-white p-4 rounded-lg shadow-sm border border-slate-200">
                    <h3 className="text-xs font-bold text-slate-700 uppercase mb-3 flex items-center gap-2">
                        <MousePointer size={14}/> User Reaction
                    </h3>
                    <div className="space-y-2">
                        {selectedChannel !== 'push' && (
                             <button disabled={isUnavailable} onClick={() => onSimulate('Purchase')} className="w-full py-2 border border-green-200 bg-green-50 hover:bg-green-100 text-green-800 rounded font-bold text-xs">
                                Buy Now (Purchase)
                             </button>
                        )}
                        {selectedChannel === 'web' && (
                             <button disabled={isUnavailable} onClick={() => onSimulate('AddToCart')} className="w-full py-2 border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 rounded font-bold text-xs">
                                Add to Cart
                             </button>
                        )}
                        <button disabled={isUnavailable} onClick={() => onSimulate('Click')} className="w-full py-2 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded font-bold text-xs">
                            {selectedChannel === 'push' ? 'Open App (Click)' : 'View Product (Click)'}
                        </button>
                        <button disabled={isUnavailable} onClick={() => onSimulate('Ignore')} className="w-full py-2 border border-slate-200 hover:bg-slate-50 text-slate-500 rounded font-bold text-xs">
                            Ignore
                        </button>
                    </div>
                </div>

                {/* Live Metrics */}
                <div className="bg-slate-900 text-slate-300 p-4 rounded-lg shadow-md font-mono text-xs">
                    <div className="flex justify-between items-center mb-4 border-b border-slate-700 pb-2">
                        <span className="font-bold text-white flex items-center gap-2"><Monitor size={12}/> Live Stats ({selectedChannel})</span>
                    </div>
                    <div className="grid grid-cols-2 gap-4 mb-4">
                        <div className="bg-slate-800 p-2 rounded text-center">
                            <div className="text-[10px] text-slate-400">CTR</div>
                            <div className="text-lg font-bold text-white">{ctr}%</div>
                        </div>
                        <div className="bg-slate-800 p-2 rounded text-center">
                            <div className="text-[10px] text-slate-400">CVR</div>
                            <div className="text-lg font-bold text-white">{cvr}%</div>
                        </div>
                    </div>
                    <div className="h-24">
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={funnelData}>
                                <Tooltip cursor={{fill: 'transparent'}} contentStyle={{fontSize: '10px', color: '#000', borderRadius: '4px'}} />
                                <Bar dataKey="value" radius={[2, 2, 0, 0]}>
                                    {funnelData.map((entry, index) => <Cell key={`cell-${index}`} fill={entry.fill} />)}
                                </Bar>
                            </BarChart>
                        </ResponsiveContainer>
                    </div>
                </div>

            </div>
        </div>
    );
};

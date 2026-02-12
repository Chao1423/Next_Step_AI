
import { 
  Client, Product, Stock, Transaction, DerivedClientStats, 
  Recommendation, Country, AppEvent, CounterfactualState, ProductUniverse, ProductCategory, GovernanceState, ClientSegment, RecoMode, ClusterInfo, Channel, ScoreBreakdown, StrategyLabel
} from '../types';

// --- Helpers ---

export const getReferenceDate = (transactions: Transaction[]): Date => {
  if (transactions.length === 0) return new Date();
  const timestamps = transactions.map(t => new Date(t.Date).getTime());
  return new Date(Math.max(...timestamps));
};

export const getClientStrategyLabel = (avgPrice: number, recency: number, freq: number): StrategyLabel => {
    // FVDE-like Logic: 
    // Value = AvgPrice * Freq (Monetary Proxy)
    // Potential = Recency (Recent = High Prob)
    
    const monetaryProxy = avgPrice * (freq || 1);
    const isHighValue = monetaryProxy > 150;
    const isHighProb = recency < 90;

    if (isHighValue && isHighProb) return "Cash Rocket";
    if (isHighValue && !isHighProb) return "Hidden Treasure";
    if (!isHighValue && isHighProb) return "Impulse Responder";
    return "Low Priority";
};

export const getClientStats = (client: Client, transactions: Transaction[], products: Product[], refDate: Date): DerivedClientStats => {
  const clientTx = transactions.filter(t => t.ClientID === client.ClientID);
  
  // Basic Stats Defaults
  let recencyDays = 999;
  let frequency90d = 0;
  let totalRev = 0;
  let avgPrice = 0;
  let favoriteCategory: ProductCategory | null = null;
  let lastDate: string | null = null;

  if (clientTx.length > 0) {
      // Sort tx by date desc
      clientTx.sort((a, b) => new Date(b.Date).getTime() - new Date(a.Date).getTime());
      lastDate = clientTx[0].Date;
      recencyDays = Math.floor((refDate.getTime() - new Date(lastDate).getTime()) / (1000 * 3600 * 24));
      
      const ninetyDaysAgo = new Date(refDate.getTime() - 90 * 24 * 3600 * 1000);
      frequency90d = clientTx.filter(t => new Date(t.Date) >= ninetyDaysAgo).length;

      const catCounts: Record<string, number> = {};
      let totalPrice = 0;
      
      clientTx.forEach(tx => {
        const prod = products.find(p => p.ProductID === tx.ProductID);
        if (prod) {
          catCounts[prod.Category] = (catCounts[prod.Category] || 0) + 1;
          totalRev += prod.Price;
          totalPrice += prod.Price;
        }
      });

      let maxCount = -1;
      Object.entries(catCounts).forEach(([cat, count]) => {
        if (count > maxCount) {
          maxCount = count;
          favoriteCategory = cat as ProductCategory;
        }
      });
      avgPrice = totalPrice / clientTx.length;
  }

  // Fatigue & Next Window Calculation
  // Simple heuristic: Fatigue increases if contacted recently, decreases over time
  // This is a static proxy for the demo. In real app, we'd look at 'events' log.
  const marketingFatigue = Math.min(100, Math.max(0, frequency90d * 10 + (300/(recencyDays+1))));
  
  // Optimal Window: If recency is 30-60 days, they are due. If <7 days, wait.
  let nextOptimalWindow = 0;
  if (recencyDays < 7) nextOptimalWindow = 7 - recencyDays;
  else if (recencyDays > 100) nextOptimalWindow = 0; // Immediate (Winback)

  return {
    lastPurchaseDate: lastDate,
    recencyDays,
    frequency90d,
    favoriteCategory,
    avgPrice,
    isAtRisk: recencyDays > 180,
    totalRevenue: totalRev,
    strategyLabel: getClientStrategyLabel(avgPrice, recencyDays, frequency90d),
    marketingFatigue,
    nextOptimalWindow
  };
};

export const checkStock = (product: Product, country: Country, stocks: Stock[]): number => {
  const stockRecord = stocks.find(s => s.ProductID === product.ProductID && s.StoreCountry === country);
  return stockRecord ? stockRecord.Quantity : 0;
};

// --- Advanced Analytics Helpers ---

export const getAffinityMatrix = (transactions: Transaction[], products: Product[]): { x: string, y: string, z: number }[] => {
    // 1. Group by Client
    const clientBaskets: Record<string, string[]> = {};
    transactions.forEach(t => {
        const p = products.find(prod => prod.ProductID === t.ProductID);
        if(p) {
            if(!clientBaskets[t.ClientID]) clientBaskets[t.ClientID] = [];
            clientBaskets[t.ClientID].push(p.Category);
        }
    });

    // 2. Count Pairs
    const pairs: Record<string, number> = {};
    const categories: ProductCategory[] = ["Football", "Cycling", "Running", "Tennis"];
    
    // Init grid
    categories.forEach(c1 => {
        categories.forEach(c2 => {
            pairs[`${c1}|${c2}`] = 0;
        });
    });

    Object.values(clientBaskets).forEach(cats => {
        const uniqueCats = Array.from(new Set(cats));
        for(let i=0; i<uniqueCats.length; i++) {
            for(let j=0; j<uniqueCats.length; j++) {
                // Directional or simple co-occurrence
                pairs[`${uniqueCats[i]}|${uniqueCats[j]}`]++;
            }
        }
    });

    // 3. Convert to Scatter Data
    const maxVal = Math.max(...Object.values(pairs), 1);
    const data: { x: string, y: string, z: number }[] = [];
    
    categories.forEach(c1 => {
        categories.forEach(c2 => {
            const count = pairs[`${c1}|${c2}`];
            // Only push if significant or diagonal
            if (count > 0) {
                data.push({ x: c1, y: c2, z: Math.round((count / maxVal) * 100) });
            }
        });
    });
    
    return data;
};

export const getNextPurchasePrediction = (client: Client, transactions: Transaction[]): { daysToNext: number, confidence: number } => {
    const clientTx = transactions
        .filter(t => t.ClientID === client.ClientID)
        .sort((a,b) => new Date(a.Date).getTime() - new Date(b.Date).getTime());
    
    if (clientTx.length < 2) return { daysToNext: 14, confidence: 0.2 }; // Cold start default

    const deltas: number[] = [];
    for(let i=1; i<clientTx.length; i++) {
        const d1 = new Date(clientTx[i-1].Date).getTime();
        const d2 = new Date(clientTx[i].Date).getTime();
        deltas.push((d2-d1)/(1000*3600*24));
    }

    deltas.sort((a,b)=>a-b);
    const median = deltas[Math.floor(deltas.length/2)];
    
    // Time since last
    const refDate = getReferenceDate(transactions);
    const lastDate = new Date(clientTx[clientTx.length-1].Date);
    const daysSince = (refDate.getTime() - lastDate.getTime())/(1000*3600*24);
    
    const daysToNext = Math.max(1, Math.round(median - daysSince));
    return { daysToNext, confidence: Math.min(0.9, 0.2 + (clientTx.length * 0.1)) };
};

export const getCumulativeGain = (clients: Client[], events: AppEvent[]): { name: string, model: number, random: number }[] => {
    // PROFIT-QINI CURVE (Simulated)
    // X axis: % of Population Targeted
    // Y axis: Cumulative Profit Uplift (€)
    
    const steps = 10;
    const data = [];
    
    // Simulate Total Potential Profit in the base
    const avgProfitPerConversion = 45; // Approx margin
    const contactCost = 0.10;
    const totalPopulation = clients.length;
    const purchases = events.filter(e => e.type === 'Purchase').length * 2; // Amplify for demo visual
    const totalProfitAvailable = purchases * avgProfitPerConversion;

    for(let i=0; i<=steps; i++) {
        const pct = i * 10; // 0, 10, 20...
        const fraction = i/steps;

        // Model Curve (Qini-style): Models identify best targets first.
        // Steep slope initially, then plateaus (or drops if cost > margin).
        // Formula: Profit = (Conversions_at_pct * Margin) - (Population_at_pct * Cost)
        
        // We model 'Conversions_at_pct' as a log function (80% of val in top 20% of list)
        const capturedConversions = totalProfitAvailable * (1 - Math.exp(-4 * fraction));
        const costAtPct = (totalPopulation * fraction) * contactCost;
        
        const modelProfit = Math.max(0, capturedConversions - costAtPct);

        // Random Curve: Linear capture of profit
        const randomProfit = (totalProfitAvailable * fraction) - costAtPct;
        
        data.push({
            name: `${pct}%`,
            model: Math.round(modelProfit),
            random: Math.round(randomProfit)
        });
    }
    return data;
};

// --- Governance ---

export const getGovernanceStatus = (
    client: Client, 
    events: AppEvent[], 
    channel: Channel, 
    rules: GovernanceState
): { eligible: boolean, reason: string } => {
    
    // 1. Opt-In Check
    if (!rules.channelOptIn[channel]) {
        return { eligible: false, reason: `Opted Out (${channel})` };
    }

    // 2. Frequency Cap (Max Contacts in 30d)
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 3600 * 1000);
    
    const recentSends = events.filter(e => 
        e.clientID === client.ClientID &&
        e.channel === channel &&
        e.type === 'DeployEmail' &&
        new Date(e.timestamp) >= thirtyDaysAgo
    ).length;

    if (recentSends >= rules.maxContacts30d) {
        return { eligible: false, reason: "Frequency Cap" };
    }

    // 3. Ignore Streak
    const history = events
        .filter(e => e.clientID === client.ClientID && e.channel === channel)
        .sort((a,b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    let consecutiveIgnores = 0;
    for (const e of history) {
        if (e.type === 'Ignore') consecutiveIgnores++;
        else if (e.type === 'Click' || e.type === 'Purchase' || e.type === 'AddToCart') {
            consecutiveIgnores = 0;
            break;
        }
    }

    if (consecutiveIgnores >= rules.ignoreStreakToPause) {
        const lastIgnore = history.find(e => e.type === 'Ignore');
        if (lastIgnore) {
             const daysSince = (now.getTime() - new Date(lastIgnore.timestamp).getTime()) / (1000 * 3600 * 24);
             if (daysSince < rules.pauseDaysAfterIgnores) {
                 return { eligible: false, reason: "Paused (Ignores)" };
             }
        }
    }

    return { eligible: true, reason: "Active" };
};

// --- Clustering Logic ---

export const performClustering = (clients: Client[], transactions: Transaction[], products: Product[]): Map<string, ClusterInfo> => {
    // (Implementation unchanged for brevity, reusing existing valid logic)
    // ... [Same K-Means Logic as previous version] ...
    const result = new Map<string, ClusterInfo>();
    if (clients.length === 0) return result;

    const refDate = getReferenceDate(transactions);
    
    interface ClientFeatures { clientId: string; recencyNorm: number; freqNorm: number; priceNorm: number; gender: number; }
    const features: ClientFeatures[] = clients.map(c => {
        const stats = getClientStats(c, transactions, products, refDate);
        return {
            clientId: c.ClientID,
            recencyNorm: Math.max(0, 365 - stats.recencyDays) / 365,
            freqNorm: Math.min(stats.frequency90d, 10) / 10,
            priceNorm: Math.min(stats.avgPrice, 200) / 200,
            gender: c.ClientGender === 'F' ? 1 : 0
        };
    });
    if (features.length === 0) return result;

    const k = 5;
    features.sort((a,b) => a.clientId.localeCompare(b.clientId));
    const seedPositions = Array.from({ length: k }, (_, i) => {
        if (features.length === 1) return 0;
        return Math.floor((i * (features.length - 1)) / (k - 1));
    });
    let centroids = seedPositions.map((pos) => ({ ...features[pos] }));
    const assignments = new Map<string, { cluster: number, dist: number }>();
    for(let iter=0; iter<5; iter++) {
        features.forEach(f => {
            let minDist = Infinity; let cluster = 0;
            centroids.forEach((c, idx) => {
                const dist = Math.sqrt(Math.pow(f.recencyNorm - c.recencyNorm, 2) + Math.pow(f.freqNorm - c.freqNorm, 2) + Math.pow(f.priceNorm - c.priceNorm, 2) + Math.pow(f.gender - c.gender, 2) * 0.5);
                if(dist < minDist) { minDist = dist; cluster = idx; }
            });
            assignments.set(f.clientId, { cluster, dist: minDist });
        });
        const newCentroids = Array(k).fill(0).map(() => ({ recencyNorm:0, freqNorm:0, priceNorm:0, gender:0, count:0 }));
        features.forEach(f => {
            const assign = assignments.get(f.clientId);
            if(assign) {
                const c = newCentroids[assign.cluster];
                c.recencyNorm += f.recencyNorm; c.freqNorm += f.freqNorm; c.priceNorm += f.priceNorm; c.gender += f.gender; c.count++;
            }
        });
        centroids = newCentroids.map((c, i) => c.count > 0 ? { clientId: `centroid-${i}`, recencyNorm: c.recencyNorm / c.count, freqNorm: c.freqNorm / c.count, priceNorm: c.priceNorm / c.count, gender: c.gender / c.count } : centroids[i]);
    }
    const clusterMeta = centroids.map((c, i) => {
        let label = `Cluster ${i+1}`;
        if (c.freqNorm > 0.5 && c.priceNorm > 0.4) label = "High Value / Active";
        else if (c.recencyNorm < 0.3) label = "Dormant / At Risk";
        else if (c.freqNorm < 0.2 && c.recencyNorm > 0.7) label = "New / Low Freq";
        else if (c.priceNorm < 0.3) label = "Price Sensitive";
        else label = "Mid-Tier / Mixed";
        return { label, ...c };
    });
    const clusterStats = Array(k).fill(0).map(() => ({ size: 0, topCatCounts: {} as Record<string,number>, avgRec: 0, avgSpd: 0 }));
    const clientById = new Map(clients.map((c) => [c.ClientID, c]));
    features.forEach(f => {
        const assign = assignments.get(f.clientId)!;
        const stats = clusterStats[assign.cluster];
        stats.size++; stats.avgRec += (365 - f.recencyNorm * 365); stats.avgSpd += (f.priceNorm * 200);
        const client = clientById.get(f.clientId);
        if (!client) return;
        const cStats = getClientStats(client, transactions, products, refDate);
        if(cStats.favoriteCategory) { stats.topCatCounts[cStats.favoriteCategory] = (stats.topCatCounts[cStats.favoriteCategory]||0)+1; }
    });
    features.forEach(f => {
        const assign = assignments.get(f.clientId)!;
        const meta = clusterMeta[assign.cluster];
        const stats = clusterStats[assign.cluster];
        const sortedCats = Object.entries(stats.topCatCounts).sort((a,b)=>b[1]-a[1]);
        const topCat = sortedCats.length > 0 ? sortedCats[0][0] : 'None';
        result.set(f.clientId, { clusterId: assign.cluster, label: meta.label, confidence: Math.max(0, 1 - assign.dist), size: stats.size, topCategory: topCat, avgRecency: stats.avgRec / (stats.size || 1), avgSpend: stats.avgSpd / (stats.size || 1) });
    });
    return result;
};

// --- Recommender & Proofs ---

const mapGenderToUniverse = (g: "M" | "F"): ProductUniverse => g === "M" ? "Men" : "Women";

export const getSimilarClients = (target: Client, allClients: Client[], clientStats: Map<string, DerivedClientStats>): Client[] => {
  const targetStats = clientStats.get(target.ClientID);
  const scored = allClients
    .filter(c => c.ClientID !== target.ClientID)
    .map(c => {
      let score = 0;
      if (c.ClientCountry === target.ClientCountry) score += 50;
      if (c.ClientGender === target.ClientGender) score += 30;
      score -= Math.abs(c.Age - target.Age); 
      const cStats = clientStats.get(c.ClientID);
      if (cStats && targetStats && cStats.favoriteCategory === targetStats.favoriteCategory) {
        score += 20;
      }
      return { client: c, score };
    });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 3).map(s => s.client);
};

export const getRecommendations = (
  client: Client,
  requestedMode: RecoMode,
  products: Product[],
  stocks: Stock[],
  transactions: Transaction[],
  counterfactuals: CounterfactualState,
  clientStats: DerivedClientStats,
  similarClients: Client[],
  allTransactions: Transaction[],
  clusterMap?: Map<string, ClusterInfo>
): Recommendation[] => {
  
  // 0. Auto-Fallback / Mode Logic
  const isColdStart = (clientStats.frequency90d === 0 && !clientStats.lastPurchaseDate);
  let mode = requestedMode;
  
  if (requestedMode === 'INDIVIDUAL' && isColdStart) mode = 'SEGMENT'; 

  const effectiveCountry = counterfactuals.simulatedCountry || client.ClientCountry;
  const targetUniverse = mapGenderToUniverse(client.ClientGender);
  
  // 1. Initial Filtering
  const eligible = products.filter(p => p.Universe === targetUniverse);

  // Calculate Popularity Maps
  const popularityMap = new Map<string, number>();
  if (mode === 'CLUSTER' && clusterMap) {
      const cInfo = clusterMap.get(client.ClientID);
      if (cInfo) {
          allTransactions.forEach(tx => {
             const txClientCluster = clusterMap.get(tx.ClientID)?.clusterId;
             if (txClientCluster === cInfo.clusterId) {
                 popularityMap.set(tx.ProductID, (popularityMap.get(tx.ProductID) || 0) + 1);
             }
          });
      }
  } else {
      allTransactions.forEach(tx => {
          popularityMap.set(tx.ProductID, (popularityMap.get(tx.ProductID) || 0) + 1);
      });
  }
  const maxPop = Math.max(...popularityMap.values(), 1);

  // 2. Scoring Loop
  const scoredProducts = eligible.map(p => {
    let breakdown: ScoreBreakdown = { base: 20, recency: 0, affinity: 0, popularity: 0, priceFit: 0, diversity: 0, penalty: 0 };
    const alertBadges: string[] = [];
    const reasonCodes: string[] = [];

    // Base Logic by Mode
    const popRaw = popularityMap.get(p.ProductID) || 0;
    const popNorm = (popRaw / maxPop) * 30; // Max 30 pts

    if (mode === 'SEGMENT') {
        breakdown.popularity = popNorm;
        reasonCodes.push("Segment Top Seller");
    } else if (mode === 'CLUSTER') {
        breakdown.popularity = popNorm * 1.2; // Boost for cluster
        const cInfo = clusterMap?.get(client.ClientID);
        if (cInfo && cInfo.topCategory === p.Category) {
            breakdown.affinity = 20;
            reasonCodes.push("Cluster Affinity");
        }
    } else {
        // INDIVIDUAL
        breakdown.popularity = popNorm * 0.5; // Less weight
        if (clientStats.favoriteCategory === p.Category) {
            breakdown.affinity = 25;
            reasonCodes.push("Category Affinity");
        }
        
        // Recency boost if category bought recently
        const recentTx = transactions
            .filter(t => t.ClientID === client.ClientID)
            .sort((a,b)=>new Date(b.Date).getTime()-new Date(a.Date).getTime())[0];
        
        if (recentTx) {
            const lastProd = products.find(prod => prod.ProductID === recentTx.ProductID);
            if (lastProd && lastProd.Category === p.Category) {
                breakdown.recency = 15;
            }
        }
    }

    // Price Fit
    if (clientStats.avgPrice > 0) {
        const diff = Math.abs(p.Price - clientStats.avgPrice);
        const pctDiff = diff / clientStats.avgPrice;
        if (pctDiff < 0.2) breakdown.priceFit = 10;
        else if (pctDiff > 1.5) {
            breakdown.priceFit = -10;
            alertBadges.push("High Price");
        }
    }

    // Stock & Constraint Penalties
    let qty = checkStock(p, effectiveCountry, stocks);
    
    // NOTE: We check 'forceTopStockZero' later in post-processing to simulate the "Resilience" effect.
    // For now, score based on real data.
    if (qty === 0) {
        breakdown.penalty -= 50; 
        alertBadges.push("Out of Stock");
    } else if (qty < 5) {
        alertBadges.push("Low Stock");
    }

    if (p.Price > counterfactuals.budgetCap) {
        breakdown.penalty -= 100;
        alertBadges.push("Over Budget");
    }

    if (counterfactuals.excludedCategories.includes(p.Category)) {
        breakdown.penalty -= 100;
        alertBadges.push("Excluded Category");
    }

    const totalScore = Math.max(0, breakdown.base + breakdown.recency + breakdown.affinity + breakdown.popularity + breakdown.priceFit + breakdown.diversity + breakdown.penalty);

    // Uplift Calculation
    // P(conv) proxy: Max score around 150. Normalize to 0 - 0.75
    const pConv = Math.min(totalScore / 180, 0.75);
    const contactCost = 0.10; // Email cost per current specs
    const expectedUplift = Math.max(0, (pConv * p.Price) - contactCost);

    return {
      product: p,
      score: totalScore,
      expectedUplift,
      breakdown,
      reasonCodes,
      qty,
      alertBadges
    };
  });

  scoredProducts.sort((a, b) => b.expectedUplift - a.expectedUplift); // Rank by Uplift (Profit)

  // 3. Post-Process (Diversity & Ranking)
  let finalCandidates: typeof scoredProducts = [];
  const usedFamilies = new Set<string>();
  
  // Diversity Filter
  for (const cand of scoredProducts) {
      if (finalCandidates.length >= 5) break;
      if (usedFamilies.has(cand.product.FamilyLevel1)) continue; 
      finalCandidates.push(cand);
      usedFamilies.add(cand.product.FamilyLevel1);
  }

  // 4. Resilience Simulation (Revenue Protection)
  // If Force Top Stock Zero is active, we need to:
  // 1. Identify the REAL #1
  // 2. Clone it as a "Ghost" row (Revenue at Risk)
  // 3. Find the next best substitute
  
  if (counterfactuals.forceTopStockZero && finalCandidates.length > 0) {
      const originalTop = finalCandidates[0];
      const ghost: typeof originalTop = {
          ...originalTop,
          qty: 0,
          alertBadges: [...originalTop.alertBadges, "Simulated OOS"]
      };

      // Find substitute (Same Category, In Stock)
      const substitute = scoredProducts.find(p => 
          p.product.ProductID !== originalTop.product.ProductID && 
          p.product.Category === originalTop.product.Category &&
          checkStock(p.product, effectiveCountry, stocks) > 0
      );

      // Rebuild list: [Ghost, Substitute (Promoted), ...Rest]
      const rest = finalCandidates.slice(1);
      finalCandidates = [ghost];
      
      if (substitute) {
          finalCandidates.push({...substitute, alertBadges: [...substitute.alertBadges, "Best Substitute"]});
      }
      
      // Add rest until length is 6 (to allow ghost + 5)
      for (const r of rest) {
          if (finalCandidates.length < 6) finalCandidates.push(r);
      }
  }

  // 5. Final Mapping
  return finalCandidates.map((item, idx) => {
    // Determine Resilience Flags
    const isGhost = counterfactuals.forceTopStockZero && idx === 0;
    const isSubstitute = counterfactuals.forceTopStockZero && idx === 1;

    const inStock = item.qty > 0 && !isGhost;
    
    // Fallback Logic (Standard)
    let fallback: Product | undefined = undefined;
    if (!inStock && !isGhost) { // Don't calc standard fallback for Ghost, as Ghost IS the fallback scenario visualization
        const fallbacks = products.filter(p => 
            p.Category === item.product.Category && 
            p.Universe === item.product.Universe &&
            p.ProductID !== item.product.ProductID &&
            checkStock(p, effectiveCountry, stocks) > 0 &&
            !counterfactuals.excludedCategories.includes(p.Category) &&
            p.Price <= counterfactuals.budgetCap
        );
        fallbacks.sort((a,b) => Math.abs(a.Price - item.product.Price) - Math.abs(b.Price - item.product.Price));
        fallback = fallbacks[0];
    }

    // Proofs & Arbitration Text
    const proofs: string[] = [];
    if (mode === 'INDIVIDUAL' && item.breakdown.affinity > 10) proofs.push(`Strong personal affinity to ${item.product.Category}.`);
    if (mode === 'CLUSTER') proofs.push(`Popular in ${clusterMap?.get(client.ClientID)?.label || 'Cluster'}.`);
    if (item.breakdown.priceFit > 5) proofs.push("Matches your average spending.");
    if (proofs.length === 0) proofs.push("General bestseller in your region.");
    
    // Arbitration Narrative
    let arbitrationText = "Balanced Score.";
    if (item.breakdown.affinity > 15) arbitrationText = `Basket Rules dominated: Customers who bought X often buy ${item.product.Category}.`;
    else if (item.breakdown.recency > 10) arbitrationText = "Sequence dominated: Based on recent purchase timing.";
    else if (item.breakdown.popularity > 15) arbitrationText = "Cold-start: Popularity in segment.";
    
    const confidenceZone = item.score > 70 ? 'High' : item.score > 40 ? 'Medium' : 'Low';
    let whyType: Recommendation['whyType'] = 'Hybrid';
    if (isColdStart) whyType = 'Cold Start';
    else if (item.breakdown.recency > 10) whyType = 'Sequence';
    else if (item.breakdown.affinity > 15) whyType = 'Basket Rule';

    return {
      product: item.product,
      score: Math.round(item.score),
      expectedUplift: parseFloat(item.expectedUplift.toFixed(2)),
      scoreBreakdown: item.breakdown,
      reasonCodes: item.reasonCodes,
      stockStatus: inStock ? 'In Stock' : 'Out of Stock',
      fallbackProduct: fallback,
      rank: isGhost ? 1 : (isSubstitute ? 1 : idx + (counterfactuals.forceTopStockZero ? 0 : 1)), // Rank adjustment for display
      originalRank: idx + 1,
      proofs: proofs.slice(0, 3),
      confidenceZone,
      alertBadges: item.alertBadges,
      whyType,
      isGhost,
      isSubstitute,
      arbitrationText
    };
  });
};

// --- Segment Outlook (Existing) ---
export interface SegmentMonthData {
  monthLabel: string;
  meanShare: number;
  ci: [number, number]; 
  topProductLabel: string;
  n: number;
}
export interface SegmentForecast {
    base: { share: number, ci80: [number, number] };
    optimistic: { share: number, ci80: [number, number] };
    conservative: { share: number, ci80: [number, number] };
    volatility: number;
}

const performBootstrap = (txs: Transaction[], favProductId: string): { mean: number, low: number, high: number, std: number } => {
    const B = 300;
    const n = txs.length;
    if (n === 0) return { mean: 0, low: 0, high: 0, std: 0 };
    const population = txs.map(t => t.ProductID === favProductId ? 1 : 0);
    const shares: number[] = [];
    for (let i = 0; i < B; i++) {
        let sum = 0;
        for (let j = 0; j < n; j++) {
            sum += population[Math.floor(Math.random() * n)];
        }
        shares.push(sum / n);
    }
    shares.sort((a, b) => a - b);
    const mean = shares.reduce((a, b) => a + b, 0) / B;
    const variance = shares.reduce((sum, x) => sum + Math.pow(x - mean, 2), 0) / B;
    return { mean, low: shares[Math.floor(0.025 * B)], high: shares[Math.floor(0.975 * B)], std: Math.sqrt(variance) };
};

export const getSegmentTimeSeries = (
  scopeType: 'BUSINESS' | 'CLUSTER',
  scopeValue: string | number,
  country: Country,
  transactions: Transaction[],
  clients: Client[],
  products: Product[],
  clusterMap?: Map<string, ClusterInfo>
): { history: SegmentMonthData[], forecast: SegmentForecast, lowDataWarning: boolean } => {
   const refDate = getReferenceDate(transactions);
   let segmentClientIDs: Set<string>;

   if (scopeType === 'BUSINESS') {
        segmentClientIDs = new Set(clients.filter(c => c.ClientSegment === scopeValue && c.ClientCountry === country).map(c => c.ClientID));
   } else {
        segmentClientIDs = new Set();
        clients.forEach(c => {
            const info = clusterMap?.get(c.ClientID);
            if(info && info.clusterId === scopeValue && c.ClientCountry === country) segmentClientIDs.add(c.ClientID);
        });
   }

   const history: SegmentMonthData[] = [];
   const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
   let lowDataWarning = false;

   for (let i = 5; i >= 0; i--) {
       const d = new Date(refDate.getFullYear(), refDate.getMonth() - i, 1);
       const nextMonth = new Date(refDate.getFullYear(), refDate.getMonth() - i + 1, 1);
       const monthTxs = transactions.filter(t => segmentClientIDs.has(t.ClientID) && new Date(t.Date) >= d && new Date(t.Date) < nextMonth);
       const n = monthTxs.length;
       if (n < 5) lowDataWarning = true;
       if (n === 0) {
           history.push({ monthLabel: monthNames[d.getMonth()], meanShare: 0, ci: [0, 0], topProductLabel: "N/A", n: 0 });
           continue;
       }
       const counts: Record<string, number> = {};
       monthTxs.forEach(t => counts[t.ProductID] = (counts[t.ProductID] || 0) + 1);
       const topPid = Object.entries(counts).sort((a,b) => b[1] - a[1])[0][0];
       const topProd = products.find(p => p.ProductID === topPid);
       const stats = performBootstrap(monthTxs, topPid);
       history.push({
           monthLabel: monthNames[d.getMonth()],
           meanShare: stats.mean,
           ci: [stats.low, stats.high],
           topProductLabel: topProd ? topProd.FamilyLevel1 : "Unknown",
           n
       });
   }

   const ninetyDaysAgo = new Date(refDate.getTime() - 90 * 24 * 3600 * 1000);
   const recentTxs = transactions.filter(t => segmentClientIDs.has(t.ClientID) && new Date(t.Date) >= ninetyDaysAgo);
   let forecast: SegmentForecast;
   if (recentTxs.length > 0) {
        const counts: Record<string, number> = {};
        recentTxs.forEach(t => counts[t.ProductID] = (counts[t.ProductID] || 0) + 1);
        const topPid = Object.entries(counts).sort((a,b) => b[1] - a[1])[0][0];
        const stats = performBootstrap(recentTxs, topPid);
        const ciWidth = 1.28 * stats.std;
        forecast = {
            volatility: stats.std,
            base: { share: stats.mean, ci80: [Math.max(0, stats.mean - ciWidth), Math.min(1, stats.mean + ciWidth)] },
            optimistic: { share: Math.min(1, stats.mean + stats.std), ci80: [Math.max(0, stats.mean + stats.std - ciWidth), Math.min(1, stats.mean + stats.std + ciWidth)] },
            conservative: { share: Math.max(0, stats.mean - stats.std), ci80: [Math.max(0, stats.mean - stats.std - ciWidth), Math.min(1, stats.mean - stats.std + ciWidth)] }
        };
   } else {
       forecast = { volatility: 0, base: { share: 0, ci80: [0,0] }, optimistic: { share: 0, ci80: [0,0] }, conservative: { share: 0, ci80: [0,0] } };
   }

   return { history, forecast, lowDataWarning };
};

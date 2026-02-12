
export type ClientSegment = "LOYAL" | "INACTIVE_1Y" | "PROSPECT" | "VIP";
export type Country = string;
export type Gender = "M" | "F";
export type ProductCategory = string;
export type ProductFamily = string;
export type ProductUniverse = string;
export type Channel = "email" | "push" | "web";
export type EventType = "DeployEmail" | "Impression" | "Click" | "AddToCart" | "Purchase" | "Ignore" | "Suppressed";
export type RecoMode = "INDIVIDUAL" | "SEGMENT" | "CLUSTER";
export type StrategyLabel = "Cash Rocket" | "Hidden Treasure" | "Impulse Responder" | "Low Priority" | "N/A";

export interface Client {
  ClientID: string;
  ClientSegment: ClientSegment;
  ClientCountry: Country;
  ClientGender: Gender;
  Age: number;
}

export interface Product {
  ProductID: string;
  Category: ProductCategory;
  FamilyLevel1: ProductFamily;
  Universe: ProductUniverse;
  Price: number;
}

export interface Stock {
  ProductID: string;
  StoreCountry: Country;
  Quantity: number;
}

export interface Transaction {
  ClientID: string;
  ProductID: string;
  Date: string; // ISO string
  Quantity?: number;
  SalesNetAmountEuro?: number;
}

export interface AppEvent {
  timestamp: string;
  type: EventType;
  clientID: string;
  productID: string;
  channel: Channel;
  uplift: number; // 0 if not purchase
}

export interface DerivedClientStats {
  lastPurchaseDate: string | null;
  recencyDays: number;
  frequency90d: number;
  favoriteCategory: ProductCategory | null;
  avgPrice: number;
  isAtRisk: boolean;
  totalRevenue: number;
  strategyLabel: StrategyLabel;
  marketingFatigue: number; // 0-100 score
  nextOptimalWindow: number; // Days from now
}

export interface ClusterInfo {
    clusterId: number;
    label: string;
    confidence: number; // 0-1 distance based
    size: number;
    topCategory: string;
    avgRecency: number;
    avgSpend: number;
}

export interface ScoreBreakdown {
    base: number;
    recency: number;
    affinity: number;
    popularity: number;
    priceFit: number;
    diversity: number;
    penalty: number; // Stock or Exclusion
}

export interface Recommendation {
  product: Product;
  score: number; // Raw Score 0-100+
  expectedUplift: number; // Financial Proxy in Euros
  scoreBreakdown: ScoreBreakdown;
  reasonCodes: string[];
  stockStatus: 'In Stock' | 'Out of Stock';
  fallbackProduct?: Product;
  rank: number;
  originalRank: number; // For tracking displacement
  proofs: string[];
  confidenceZone: 'High' | 'Medium' | 'Low';
  alertBadges: string[]; 
  whyType: 'Sequence' | 'Basket Rule' | 'Cold Start' | 'Hybrid';
  // Resilience Flags
  isGhost?: boolean; // Represents a "Revenue at Risk" item that was removed
  isSubstitute?: boolean; // Represents a promoted item
  arbitrationText?: string; // Narrative for the XAI
}

export interface CounterfactualState {
  forceTopStockZero: boolean;
  simulatedCountry: Country | null; // If null, use client real country
  excludedCategories: ProductCategory[];
  budgetCap: number;
}

export interface GovernanceState {
  maxContacts30d: number;
  pauseDaysAfterIgnores: number;
  ignoreStreakToPause: number;
  channelOptIn: {
    email: boolean;
    push: boolean;
    web: boolean;
  };
}

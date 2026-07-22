export type ProductType = 'PRODUCTO' | 'PESABLE' | 'SERVICIO';
export type ProductUnit = 'PZA' | 'KG' | 'SERV';
export type PaymentMethod = 'EFECTIVO' | 'TARJETA' | 'TRANSFERENCIA' | 'MIXTO';
export type UserRole = 'admin' | 'manager' | 'cashier';

export interface UserSession {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  active?: boolean;
  managedBy?: string | null;
}

export interface AuthSession {
  token: string;
  user: UserSession;
}

export interface ApiEnvelope<T> {
  ok: boolean;
  data: T;
  error?: string;
}

export interface Product {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  category: string;
  supplierId: string | null;
  supplierSku: string;
  unit: ProductUnit;
  type: ProductType;
  price: number;
  cost: number;
  stock: number | null;
  minStock: number;
  targetStock: number | null;
  taxRate: number;
  quickSale: boolean;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProductPayload {
  sku: string;
  barcode: string;
  name: string;
  category: string;
  supplierId: string | null;
  supplierSku: string;
  unit: ProductUnit;
  type: ProductType;
  price: number;
  cost: number;
  stock: number | null;
  minStock: number;
  targetStock: number | null;
  taxRate: number;
  quickSale: boolean;
  active: boolean;
}

export interface Supplier {
  id: string;
  name: string;
  contactName: string;
  email: string;
  phone: string;
  address: string;
  notes: string;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface SupplierPayload {
  name: string;
  contactName: string;
  email: string;
  phone: string;
  address: string;
  notes: string;
  active: boolean;
}

export interface ProductImportResult {
  created: number;
  updated: number;
  skipped: number;
  errors: Array<{
    row: number;
    error: string;
  }>;
  sample: Product[];
}

export interface CartItem {
  productId: string;
  sku: string;
  barcode: string;
  name: string;
  quantity: number;
  unit: ProductUnit;
  type: ProductType;
  unitPrice: number;
  total: number;
  stock: number | null;
}

export interface SaleItemRequest {
  productId: string;
  quantity: number;
}

export interface SaleRequest {
  items: SaleItemRequest[];
  discount: number;
  tax: number;
  payment: {
    method: PaymentMethod;
    received: number;
    reference?: string;
  };
  notes?: string;
}

export interface Sale {
  id: string;
  folio: string;
  items: CartItem[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  payment: {
    method: PaymentMethod;
    received: number;
    change: number;
    reference: string;
  };
  cashier: {
    id: string;
    name: string;
    username: string;
  };
  status: 'PAID' | 'CANCELLED';
  notes: string;
  createdAt: string;
  businessDate?: string;
}

export interface ManagedUser {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  active: boolean;
  managedBy: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface UserPayload {
  username: string;
  password?: string;
  name: string;
  role: UserRole;
  active: boolean;
  managedBy?: string | null;
}

export interface SalesPaymentSummary {
  method: PaymentMethod | string;
  count: number;
  total: number;
}

export interface TopProductSummary {
  productId: string | null;
  sku?: string;
  name: string;
  quantity: number;
  total: number;
}

export interface SalesSummary {
  salesCount: number;
  grossSales: number;
  discounts: number;
  taxes: number;
  netSales: number;
  cashSales: number;
  itemsSold: number;
  averageTicket: number;
  payments: SalesPaymentSummary[];
  topProducts: TopProductSummary[];
}

export interface CashClosure {
  id: string;
  businessDate: string;
  userId: string;
  cashier: {
    id: string;
    name: string;
    username: string;
  };
  startingCash: number;
  withdrawals: number;
  declaredCash: number;
  expectedCash: number;
  difference: number;
  shortage: number;
  surplus: number;
  sales: SalesSummary;
  notes: string;
  closedBy: {
    id: string;
    name: string;
    username: string;
  };
  closedAt: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CashClosurePayload {
  userId?: string;
  businessDate?: string;
  startingCash: number;
  withdrawals: number;
  declaredCash: number;
  notes?: string;
}

export interface DailyCashReport {
  businessDate: string;
  sales: SalesSummary;
  closures: CashClosure[];
  pendingUsers: ManagedUser[];
  totals: {
    expectedCash: number;
    declaredCash: number;
    difference: number;
    shortage: number;
    surplus: number;
    closedCount: number;
    pendingCount: number;
  };
}

export interface CashClosurePrintReport {
  businessDate: string;
  generatedAt: string;
  store: {
    name: string;
    address: string;
    phone: string;
  };
  closure: CashClosure;
  sales: Array<Sale & { cashCollected: number }>;
  payments: SalesPaymentSummary[];
  products: TopProductSummary[];
}

export interface DailyCashPrintReport {
  businessDate: string;
  generatedAt: string;
  store: {
    name: string;
    address: string;
    phone: string;
  };
  report: DailyCashReport;
  sales: Array<Sale & { cashCollected: number }>;
  payments: SalesPaymentSummary[];
  products: TopProductSummary[];
  closureReports: CashClosurePrintReport[];
}

export interface AdminDashboard {
  businessDate: string;
  generatedAt: string;
  today: SalesSummary;
  yesterday: SalesSummary;
  month: SalesSummary;
  inventory: {
    activeProducts: number;
    stockedProducts: number;
    lowStockCount: number;
    inventoryValue: number;
    lowStock: Product[];
  };
  people: {
    activeUsers: number;
    cashiers: number;
    managers: number;
    pendingClosures: ManagedUser[];
    closedToday: number;
    shortageToday: number;
    surplusToday: number;
  };
  closures: {
    today: DailyCashReport;
    recent: CashClosure[];
  };
}

export interface SalesTrendPoint {
  date: string;
  salesCount: number;
  grossSales: number;
  discounts: number;
  taxes: number;
  netSales: number;
  itemsSold: number;
  averageTicket: number;
}

export interface SalesStatistics {
  range: {
    from: string;
    to: string;
    days: number;
    timezone: string;
  };
  summary: SalesSummary;
  series: SalesTrendPoint[];
  sales: Sale[];
  totalSales: number;
  truncated: boolean;
}

export interface SupplierSummary extends Omit<Pick<Supplier, 'id' | 'name' | 'contactName' | 'email' | 'phone' | 'address'>, 'id'> {
  id: string | null;
}

export interface LowStockOrderItem {
  productId: string;
  sku: string;
  supplierSku: string;
  name: string;
  unit: ProductUnit;
  currentStock: number;
  minStock: number;
  targetStock: number;
  suggestedQuantity: number;
  unitCost: number;
  estimatedTotal: number;
}

export interface LowStockOrderSupplierGroup {
  supplier: SupplierSummary;
  items: LowStockOrderItem[];
  estimatedTotal: number;
}

export interface LowStockOrderReport {
  generatedAt: string;
  store: {
    name: string;
    address: string;
    phone: string;
  };
  lowStockCount: number;
  supplierCount: number;
  unassignedCount: number;
  estimatedTotal: number;
  suppliers: LowStockOrderSupplierGroup[];
}

export interface ScaleReading {
  source: 'manual' | 'simulada';
  grossWeight: number;
  tareWeight: number;
  netWeight: number;
  unit: 'KG';
  stable: boolean;
  capturedAt: string;
}

export interface Ticket {
  store: {
    name: string;
    address: string;
    phone: string;
  };
  sale: Sale;
  footer: string;
}

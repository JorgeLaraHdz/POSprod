import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams } from '@angular/common/http';
import { Observable, catchError, map, throwError } from 'rxjs';

import { environment } from '../../environments/environment';
import {
  AdminDashboard,
  ApiEnvelope,
  CashClosure,
  CashClosurePayload,
  CashClosurePrintReport,
  DailyCashPrintReport,
  DailyCashReport,
  LowStockOrderReport,
  ManagedUser,
  Product,
  ProductImportResult,
  ProductPayload,
  Sale,
  SaleRequest,
  SalesStatistics,
  ScaleReading,
  Supplier,
  SupplierPayload,
  Ticket,
  UserPayload,
} from '../models/pos.models';
import { AuthService } from './auth.service';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly baseUrl = environment.apiBaseUrl;

  listProducts(options: { q?: string; quick?: boolean; lowStock?: boolean; includeInactive?: boolean } = {}): Observable<Product[]> {
    let params = new HttpParams();
    if (options.q) {
      params = params.set('q', options.q);
    }
    if (options.quick) {
      params = params.set('quick', '1');
    }
    if (options.lowStock) {
      params = params.set('lowStock', '1');
    }
    if (options.includeInactive) {
      params = params.set('includeInactive', '1');
    }

    return this.unwrap(this.http.get<ApiEnvelope<Product[]>>(`${this.baseUrl}/products`, { headers: this.headers(), params }));
  }

  lookupProduct(code: string): Observable<Product> {
    return this.unwrap(this.http.get<ApiEnvelope<Product>>(`${this.baseUrl}/products/lookup/${encodeURIComponent(code)}`, { headers: this.headers() }));
  }

  createProduct(payload: ProductPayload): Observable<Product> {
    return this.unwrap(this.http.post<ApiEnvelope<Product>>(`${this.baseUrl}/products`, payload, { headers: this.headers() }));
  }

  importProducts(file: File): Observable<ProductImportResult> {
    const form = new FormData();
    form.append('file', file);
    return this.unwrap(this.http.post<ApiEnvelope<ProductImportResult>>(`${this.baseUrl}/products/import`, form, { headers: this.headers() }));
  }

  updateProduct(productId: string, payload: Partial<ProductPayload>): Observable<Product> {
    return this.unwrap(this.http.put<ApiEnvelope<Product>>(`${this.baseUrl}/products/${productId}`, payload, { headers: this.headers() }));
  }

  deleteProduct(productId: string): Observable<Product> {
    return this.unwrap(this.http.delete<ApiEnvelope<Product>>(`${this.baseUrl}/products/${productId}`, { headers: this.headers() }));
  }

  listSuppliers(options: { includeInactive?: boolean } = {}): Observable<Supplier[]> {
    let params = new HttpParams();
    if (options.includeInactive) {
      params = params.set('includeInactive', '1');
    }

    return this.unwrap(this.http.get<ApiEnvelope<Supplier[]>>(`${this.baseUrl}/suppliers`, { headers: this.headers(), params }));
  }

  createSupplier(payload: SupplierPayload): Observable<Supplier> {
    return this.unwrap(this.http.post<ApiEnvelope<Supplier>>(`${this.baseUrl}/suppliers`, payload, { headers: this.headers() }));
  }

  updateSupplier(supplierId: string, payload: Partial<SupplierPayload>): Observable<Supplier> {
    return this.unwrap(this.http.put<ApiEnvelope<Supplier>>(`${this.baseUrl}/suppliers/${supplierId}`, payload, { headers: this.headers() }));
  }

  listUsers(options: { includeInactive?: boolean } = {}): Observable<ManagedUser[]> {
    let params = new HttpParams();
    if (options.includeInactive) {
      params = params.set('includeInactive', '1');
    }

    return this.unwrap(this.http.get<ApiEnvelope<ManagedUser[]>>(`${this.baseUrl}/users`, { headers: this.headers(), params }));
  }

  createUser(payload: UserPayload): Observable<ManagedUser> {
    return this.unwrap(this.http.post<ApiEnvelope<ManagedUser>>(`${this.baseUrl}/users`, payload, { headers: this.headers() }));
  }

  updateUser(userId: string, payload: Partial<UserPayload>): Observable<ManagedUser> {
    return this.unwrap(this.http.put<ApiEnvelope<ManagedUser>>(`${this.baseUrl}/users/${userId}`, payload, { headers: this.headers() }));
  }

  createSale(payload: SaleRequest): Observable<Sale> {
    return this.unwrap(this.http.post<ApiEnvelope<Sale>>(`${this.baseUrl}/sales`, payload, { headers: this.headers() }));
  }

  createCashClosure(payload: CashClosurePayload): Observable<CashClosure> {
    return this.unwrap(this.http.post<ApiEnvelope<CashClosure>>(`${this.baseUrl}/cash-closures`, payload, { headers: this.headers() }));
  }

  listCashClosures(options: { date?: string; userId?: string } = {}): Observable<CashClosure[]> {
    let params = new HttpParams();
    if (options.date) {
      params = params.set('date', options.date);
    }
    if (options.userId) {
      params = params.set('userId', options.userId);
    }

    return this.unwrap(this.http.get<ApiEnvelope<CashClosure[]>>(`${this.baseUrl}/cash-closures`, { headers: this.headers(), params }));
  }

  getDailyCashReport(date?: string): Observable<DailyCashReport> {
    let params = new HttpParams();
    if (date) {
      params = params.set('date', date);
    }

    return this.unwrap(this.http.get<ApiEnvelope<DailyCashReport>>(`${this.baseUrl}/reports/daily-cash`, { headers: this.headers(), params }));
  }

  getCashClosurePrintReport(closureId: string): Observable<CashClosurePrintReport> {
    return this.unwrap(this.http.get<ApiEnvelope<CashClosurePrintReport>>(`${this.baseUrl}/reports/cash-closures/${closureId}/print`, { headers: this.headers() }));
  }

  getDailyCashPrintReport(date?: string): Observable<DailyCashPrintReport> {
    let params = new HttpParams();
    if (date) {
      params = params.set('date', date);
    }

    return this.unwrap(this.http.get<ApiEnvelope<DailyCashPrintReport>>(`${this.baseUrl}/reports/daily-cash/print`, { headers: this.headers(), params }));
  }

  getAdminDashboard(date?: string): Observable<AdminDashboard> {
    let params = new HttpParams();
    if (date) {
      params = params.set('date', date);
    }

    return this.unwrap(this.http.get<ApiEnvelope<AdminDashboard>>(`${this.baseUrl}/admin/dashboard`, { headers: this.headers(), params }));
  }

  getSalesStatistics(from: string, to: string): Observable<SalesStatistics> {
    const params = new HttpParams().set('from', from).set('to', to);
    return this.unwrap(this.http.get<ApiEnvelope<SalesStatistics>>(`${this.baseUrl}/reports/sales-statistics`, { headers: this.headers(), params }));
  }

  getLowStockOrderReport(): Observable<LowStockOrderReport> {
    return this.unwrap(this.http.get<ApiEnvelope<LowStockOrderReport>>(`${this.baseUrl}/reports/low-stock-orders`, { headers: this.headers() }));
  }

  readScale(payload: { grossWeight?: number; tareWeight?: number } = {}): Observable<ScaleReading> {
    return this.unwrap(this.http.post<ApiEnvelope<ScaleReading>>(`${this.baseUrl}/scale/read`, payload, { headers: this.headers() }));
  }

  getTicket(saleId: string): Observable<Ticket> {
    return this.unwrap(this.http.get<ApiEnvelope<Ticket>>(`${this.baseUrl}/sales/${saleId}/ticket`, { headers: this.headers() }));
  }

  private headers(): HttpHeaders {
    const token = this.auth.token;
    return token ? new HttpHeaders({ Authorization: `Bearer ${token}` }) : new HttpHeaders();
  }

  private unwrap<T>(request$: Observable<ApiEnvelope<T>>): Observable<T> {
    return request$.pipe(
      map((response) => response.data),
      catchError((error: HttpErrorResponse) => throwError(() => new Error(this.errorMessage(error))))
    );
  }

  private errorMessage(error: HttpErrorResponse): string {
    if (error.status === 401) {
      this.auth.logout();
      return 'Tu sesión expiró. Vuelve a iniciar sesión.';
    }
    if (error.error?.error) {
      return String(error.error.error);
    }
    return 'No se pudo conectar con la API.';
  }
}

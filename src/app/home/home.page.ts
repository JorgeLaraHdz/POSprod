import { CommonModule } from '@angular/common';
import { Component, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonButton, IonContent, IonIcon } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  alertCircleOutline,
  calendarOutline,
  cashOutline,
  cubeOutline,
  logOutOutline,
  peopleOutline,
  personAddOutline,
  printOutline,
  pricetagOutline,
  receiptOutline,
  refreshOutline,
  statsChartOutline,
  storefrontOutline,
  walletOutline,
} from 'ionicons/icons';

import {
  AdminDashboard,
  CashClosurePrintReport,
  DailyCashPrintReport,
  DailyCashReport,
  LowStockOrderReport,
  ManagedUser,
  Sale,
  SalesStatistics,
  SalesTrendPoint,
  UserPayload,
  UserRole,
} from '../models/pos.models';
import { ApiService } from '../services/api.service';
import { AuthService } from '../services/auth.service';

@Component({
  selector: 'app-home',
  templateUrl: 'home.page.html',
  styleUrls: ['home.page.scss'],
  imports: [CommonModule, FormsModule, RouterLink, IonButton, IonContent, IonIcon],
})
export class HomePage implements OnInit {
  private readonly chartWidth = 760;
  private readonly chartHeight = 240;
  private readonly chartPadding = { top: 18, right: 18, bottom: 38, left: 58 };
  private statisticsRequestId = 0;
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  dashboard: AdminDashboard | null = null;
  dailyReport: DailyCashReport | null = null;
  dailyPrintReport: DailyCashPrintReport | null = null;
  closurePrintReport: CashClosurePrintReport | null = null;
  salesStatistics: SalesStatistics | null = null;
  lowStockOrderReport: LowStockOrderReport | null = null;
  users: ManagedUser[] = [];
  selectedDate = this.todayLocalDate();
  readonly historyMaxDate = this.todayLocalDate();
  selectedTo = this.historyMaxDate;
  selectedFrom = this.shiftLocalDate(this.selectedTo, -29);
  activeHistoryPreset: 7 | 30 | 90 | null = 30;
  userForm: UserPayload = this.emptyUserForm();
  trendChartPoints: Array<{
    date: string;
    label: string;
    ariaLabel: string;
    netSales: number;
    x: number;
    y: number;
    showLabel: boolean;
  }> = [];
  trendPolyline = '';
  trendAxisMax = 0;
  paymentMaxTotal = 0;

  loadingDashboard = false;
  loadingUsers = false;
  loadingReport = false;
  loadingStatistics = false;
  savingUser = false;
  loadingPrintReport = false;
  loadingOrderReport = false;
  message = '';
  error = '';
  statisticsError = '';

  constructor() {
    addIcons({
      alertCircleOutline,
      calendarOutline,
      cashOutline,
      cubeOutline,
      logOutOutline,
      peopleOutline,
      personAddOutline,
      printOutline,
      pricetagOutline,
      receiptOutline,
      refreshOutline,
      statsChartOutline,
      storefrontOutline,
      walletOutline,
    });
  }

  ngOnInit(): void {
    if (this.auth.currentUser?.role === 'cashier') {
      void this.router.navigateByUrl('/pos');
      return;
    }

    this.loadDashboard();
    this.loadUsers();
    this.loadDailyReport();
    this.loadSalesStatistics();
  }

  get currentUserName(): string {
    return this.auth.currentUser?.name || 'Admin';
  }

  get currentUserId(): string | undefined {
    return this.auth.currentUser?.id;
  }

  get roleOptions(): UserRole[] {
    return this.auth.currentUser?.role === 'admin' ? ['cashier', 'manager', 'admin'] : ['cashier'];
  }

  get salesDelta(): number {
    const today = this.dashboard?.today.netSales || 0;
    const yesterday = this.dashboard?.yesterday.netSales || 0;
    return Math.round((today - yesterday) * 100) / 100;
  }

  loadDashboard(): void {
    this.loadingDashboard = true;
    this.error = '';

    this.api.getAdminDashboard(this.selectedDate).subscribe({
      next: (dashboard) => {
        this.dashboard = dashboard;
        this.loadingDashboard = false;
      },
      error: (error: Error) => {
        this.error = error.message;
        this.loadingDashboard = false;
      },
    });
  }

  loadUsers(): void {
    this.loadingUsers = true;

    this.api.listUsers({ includeInactive: true }).subscribe({
      next: (users) => {
        this.users = users;
        this.loadingUsers = false;
      },
      error: (error: Error) => {
        this.error = error.message;
        this.loadingUsers = false;
      },
    });
  }

  loadDailyReport(): void {
    this.loadingReport = true;

    this.api.getDailyCashReport(this.selectedDate).subscribe({
      next: (report) => {
        this.dailyReport = report;
        this.loadingReport = false;
      },
      error: (error: Error) => {
        this.error = error.message;
        this.loadingReport = false;
      },
    });
  }

  loadSalesStatistics(): void {
    const requestId = ++this.statisticsRequestId;
    this.statisticsError = '';

    if (!this.selectedFrom || !this.selectedTo) {
      this.statisticsError = 'Selecciona las fechas inicial y final.';
      this.loadingStatistics = false;
      return;
    }

    if (this.selectedFrom > this.selectedTo) {
      this.statisticsError = 'La fecha inicial no puede ser posterior a la fecha final.';
      this.loadingStatistics = false;
      return;
    }

    this.loadingStatistics = true;
    this.salesStatistics = null;
    this.clearChartData();

    this.api.getSalesStatistics(this.selectedFrom, this.selectedTo).subscribe({
      next: (statistics) => {
        if (requestId !== this.statisticsRequestId) {
          return;
        }
        this.salesStatistics = statistics;
        this.prepareChartData(statistics.series);
        this.paymentMaxTotal = Math.max(0, ...statistics.summary.payments.map((payment) => payment.total));
        this.loadingStatistics = false;
      },
      error: (error: Error) => {
        if (requestId !== this.statisticsRequestId) {
          return;
        }
        this.statisticsError = error.message;
        this.loadingStatistics = false;
      },
    });
  }

  applyHistoryPreset(days: 7 | 30 | 90): void {
    this.activeHistoryPreset = days;
    this.selectedTo = this.historyMaxDate;
    this.selectedFrom = this.shiftLocalDate(this.selectedTo, -(days - 1));
    this.loadSalesStatistics();
  }

  markHistoryRangeCustom(): void {
    this.activeHistoryPreset = null;
  }

  refreshAll(): void {
    this.loadDashboard();
    this.loadUsers();
    this.loadDailyReport();
    this.loadSalesStatistics();
  }

  createUser(): void {
    this.error = '';
    this.message = '';

    const payload = {
      ...this.userForm,
      username: this.userForm.username.trim().toLowerCase(),
      name: this.userForm.name.trim(),
      password: this.userForm.password?.trim(),
    };

    if (!payload.username || !payload.name || !payload.password) {
      this.error = 'Usuario, nombre y contrasena son obligatorios.';
      return;
    }

    this.savingUser = true;
    this.api.createUser(payload).subscribe({
      next: (user) => {
        this.message = `Usuario creado: ${user.name}`;
        this.userForm = this.emptyUserForm();
        this.savingUser = false;
        this.loadUsers();
        this.loadDashboard();
      },
      error: (error: Error) => {
        this.error = error.message;
        this.savingUser = false;
      },
    });
  }

  toggleUser(user: ManagedUser): void {
    this.api.updateUser(user.id, { active: !user.active }).subscribe({
      next: (updated) => {
        this.message = `${updated.name} ${updated.active ? 'activado' : 'desactivado'}.`;
        this.loadUsers();
        this.loadDashboard();
      },
      error: (error: Error) => {
        this.error = error.message;
      },
    });
  }

  printDailyReport(): void {
    this.loadingPrintReport = true;
    this.error = '';

    this.api.getDailyCashPrintReport(this.selectedDate).subscribe({
      next: (report) => {
        this.dailyPrintReport = report;
        this.closurePrintReport = null;
        this.lowStockOrderReport = null;
        this.loadingPrintReport = false;
        this.printWhenReady();
      },
      error: (error: Error) => {
        this.error = error.message;
        this.loadingPrintReport = false;
      },
    });
  }

  printClosureReport(closureId: string): void {
    this.loadingPrintReport = true;
    this.error = '';

    this.api.getCashClosurePrintReport(closureId).subscribe({
      next: (report) => {
        this.closurePrintReport = report;
        this.dailyPrintReport = null;
        this.lowStockOrderReport = null;
        this.loadingPrintReport = false;
        this.printWhenReady();
      },
      error: (error: Error) => {
        this.error = error.message;
        this.loadingPrintReport = false;
      },
    });
  }

  openLowStockOrderReport(): void {
    this.loadingOrderReport = true;
    this.error = '';

    this.api.getLowStockOrderReport().subscribe({
      next: (report) => {
        this.lowStockOrderReport = report;
        this.dailyPrintReport = null;
        this.closurePrintReport = null;
        this.loadingOrderReport = false;
      },
      error: (error: Error) => {
        this.error = error.message;
        this.loadingOrderReport = false;
      },
    });
  }

  printLowStockOrderReport(): void {
    if (this.lowStockOrderReport) {
      this.printWhenReady();
    }
  }

  closePrintReport(): void {
    this.dailyPrintReport = null;
    this.closurePrintReport = null;
    this.lowStockOrderReport = null;
  }

  roleLabel(role: UserRole): string {
    const labels: Record<UserRole, string> = {
      admin: 'Admin',
      manager: 'Encargado',
      cashier: 'Cajero',
    };
    return labels[role];
  }

  logout(): void {
    this.auth.logout();
  }

  trackUser(_index: number, user: ManagedUser): string {
    return user.id;
  }

  trackClosure(_index: number, closure: DailyCashReport['closures'][number]): string {
    return closure.id;
  }

  trackSale(_index: number, sale: Sale): string {
    return sale.id;
  }

  trackTrendPoint(_index: number, point: { date: string }): string {
    return point.date;
  }

  trackSupplierOrder(_index: number, order: LowStockOrderReport['suppliers'][number]): string {
    return order.supplier.id || order.supplier.name;
  }

  trackOrderItem(_index: number, item: LowStockOrderReport['suppliers'][number]['items'][number]): string {
    return item.productId;
  }

  saleItemsCount(sale: Sale): number {
    return sale.items.reduce((total, item) => total + item.quantity, 0);
  }

  paymentBarWidth(total: number): number {
    return this.paymentMaxTotal > 0 ? Math.max(0, Math.min(100, (total / this.paymentMaxTotal) * 100)) : 0;
  }

  private emptyUserForm(): UserPayload {
    return {
      username: '',
      password: '',
      name: '',
      role: 'cashier',
      active: true,
    };
  }

  private todayLocalDate(): string {
    const date = new Date();
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  private shiftLocalDate(value: string, days: number): string {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    date.setDate(date.getDate() + days);
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  private prepareChartData(series: SalesTrendPoint[]): void {
    const { top, right, bottom, left } = this.chartPadding;
    const drawableWidth = this.chartWidth - left - right;
    const drawableHeight = this.chartHeight - top - bottom;
    const maxValue = Math.max(0, ...series.map((point) => point.netSales));
    const scaleMax = maxValue || 1;
    const labelStep = Math.max(1, Math.ceil(Math.max(1, series.length - 1) / 6));

    this.trendAxisMax = maxValue;
    this.trendChartPoints = series.map((point, index) => {
      const position = series.length > 1 ? index / (series.length - 1) : 0.5;
      const x = left + drawableWidth * position;
      const y = top + drawableHeight * (1 - Math.max(0, point.netSales) / scaleMax);
      const showLabel = index === 0 || index === series.length - 1 || index % labelStep === 0;

      return {
        date: point.date,
        label: this.shortDateLabel(point.date),
        ariaLabel: `${point.date}: ventas netas ${this.formatCurrencyForAria(point.netSales)}`,
        netSales: point.netSales,
        x: Math.round(x * 10) / 10,
        y: Math.round(y * 10) / 10,
        showLabel,
      };
    });
    this.trendPolyline = this.trendChartPoints.map((point) => `${point.x},${point.y}`).join(' ');
  }

  private clearChartData(): void {
    this.trendChartPoints = [];
    this.trendPolyline = '';
    this.trendAxisMax = 0;
    this.paymentMaxTotal = 0;
  }

  private shortDateLabel(value: string): string {
    const [, month, day] = value.split('-');
    return `${day}/${month}`;
  }

  private formatCurrencyForAria(value: number): string {
    return value.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
  }

  private printWhenReady(): void {
    setTimeout(() => window.print(), 120);
  }
}

import {
  Component,
  ElementRef,
  HostListener,
  OnInit,
  ViewChild,
  inject,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { IonButton, IonContent, IonIcon, IonInput } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  addCircleOutline,
  alertCircleOutline,
  barcodeOutline,
  calculatorOutline,
  cardOutline,
  cashOutline,
  checkmarkCircleOutline,
  closeOutline,
  constructOutline,
  cubeOutline,
  fastFoodOutline,
  informationCircleOutline,
  logOutOutline,
  personCircleOutline,
  pricetagOutline,
  printOutline,
  receiptOutline,
  refreshOutline,
  returnDownForwardOutline,
  scaleOutline,
  searchOutline,
  statsChartOutline,
  storefrontOutline,
  swapHorizontalOutline,
  trashOutline,
  walletOutline,
} from 'ionicons/icons';

import {
  CashClosure,
  CashClosurePayload,
  CashClosurePrintReport,
  CartItem,
  PaymentMethod,
  Product,
  Sale,
  SaleRequest,
  ScaleReading,
  Ticket,
} from '../../models/pos.models';
import { ApiService } from '../../services/api.service';
import { AuthService } from '../../services/auth.service';

type MessageTone = 'info' | 'success' | 'warning' | 'error';

@Component({
  selector: 'app-pos',
  templateUrl: './pos.page.html',
  styleUrls: ['./pos.page.scss'],
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IonContent, IonIcon, IonInput, IonButton],
})
export class PosPage implements OnInit {
  @ViewChild('barcodeInput', { read: ElementRef })
  barcodeInput?: ElementRef<HTMLIonInputElement>;

  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);

  codigoCapturado = '';
  folioTemporal = this.createTemporaryFolio();
  mensaje = '';
  mensajeTipo: MessageTone = 'info';

  productos: Product[] = [];
  productosRapidos: Product[] = [];
  productosFiltrados: Product[] = [];
  consultaProducto = '';
  cargandoProductos = false;
  busquedaManualActiva = false;

  itemsVenta: CartItem[] = [];
  itemSeleccionadoIndex = -1;

  descuento = 0;
  impuesto = 0;
  metodoPago: PaymentMethod = 'EFECTIVO';
  montoRecibido = 0;
  referenciaPago = '';
  notasVenta = '';
  checkoutActivo = false;
  cobrando = false;

  modoPesoActivo = false;
  productoPesablePendiente: Product | null = null;
  pesoCapturado: number | null = null;
  taraCapturada = 0;
  lecturaBascula: ScaleReading | null = null;
  leyendoBascula = false;

  ticketActivo = false;
  ultimoTicket: Ticket | null = null;
  ventaFinalizada: Sale | null = null;

  corteActivo = false;
  corteGuardando = false;
  ultimoCorte: CashClosure | null = null;
  cortePrintReport: CashClosurePrintReport | null = null;
  corteCaja: CashClosurePayload = this.emptyCashClosure();

  constructor() {
    addIcons({
      addCircleOutline,
      alertCircleOutline,
      barcodeOutline,
      calculatorOutline,
      cardOutline,
      cashOutline,
      checkmarkCircleOutline,
      closeOutline,
      constructOutline,
      cubeOutline,
      fastFoodOutline,
      informationCircleOutline,
      logOutOutline,
      personCircleOutline,
      pricetagOutline,
      printOutline,
      receiptOutline,
      refreshOutline,
      returnDownForwardOutline,
      scaleOutline,
      searchOutline,
      statsChartOutline,
      storefrontOutline,
      swapHorizontalOutline,
      trashOutline,
      walletOutline,
    });
  }

  ngOnInit(): void {
    this.cargarProductos();
    setTimeout(() => this.enfocarScanner(), 300);
  }

  get cajero(): string {
    return this.auth.currentUser?.name || 'Caja';
  }

  get esAdmin(): boolean {
    return this.auth.currentUser?.role === 'admin' || this.auth.currentUser?.role === 'manager';
  }

  get subtotal(): number {
    return this.money(this.itemsVenta.reduce((acc, item) => acc + item.total, 0));
  }

  get total(): number {
    return this.money(Math.max(this.subtotal - this.descuento + this.impuesto, 0));
  }

  get totalArticulos(): number {
    return this.quantity(this.itemsVenta.reduce((acc, item) => acc + Number(item.quantity), 0));
  }

  get cambio(): number {
    if (this.metodoPago !== 'EFECTIVO') {
      return 0;
    }
    return this.money(Math.max(Number(this.montoRecibido || 0) - this.total, 0));
  }

  get productosBajoStock(): number {
    return this.productos.filter((product) => {
      if (product.type === 'SERVICIO' || product.stock === null) {
        return false;
      }
      return product.stock <= product.minStock;
    }).length;
  }

  get puedeCobrar(): boolean {
    return this.itemsVenta.length > 0 && !this.cobrando;
  }

  cargarProductos(): void {
    this.cargandoProductos = true;

    this.api.listProducts().subscribe({
      next: (productos) => {
        this.productos = productos;
        this.productosRapidos = productos.filter((product) => product.quickSale && product.active).slice(0, 10);
        this.filtrarProductos();
        this.cargandoProductos = false;
      },
      error: (error: Error) => {
        this.cargandoProductos = false;
        this.mostrarMensaje(error.message, 'error');
      },
    });
  }

  procesarCodigo(): void {
    const codigo = this.codigoCapturado.trim();
    if (!codigo) {
      this.mostrarMensaje('Escanea o escribe un código válido.', 'warning');
      this.enfocarScanner();
      return;
    }

    this.api.lookupProduct(codigo).subscribe({
      next: (producto) => {
        this.recibirProducto(producto);
        this.codigoCapturado = '';
        this.enfocarScanner();
      },
      error: (error: Error) => {
        this.codigoCapturado = '';
        this.mostrarMensaje(error.message, 'error');
        this.enfocarScanner();
      },
    });
  }

  agregarProductoRapido(producto: Product): void {
    this.recibirProducto(producto);
    this.enfocarScanner();
  }

  recibirProducto(producto: Product): void {
    if (producto.type === 'PESABLE') {
      this.prepararProductoPesable(producto);
      return;
    }

    this.agregarProducto(producto, 1);
  }

  agregarProducto(producto: Product, cantidad: number): void {
    if (cantidad <= 0) {
      this.mostrarMensaje('La cantidad debe ser mayor a cero.', 'warning');
      return;
    }

    const indexExistente = this.itemsVenta.findIndex(
      (item) => item.productId === producto.id && producto.type !== 'PESABLE'
    );

    if (indexExistente >= 0) {
      const item = this.itemsVenta[indexExistente];
      const nuevaCantidad = this.quantity(item.quantity + cantidad);
      if (!this.validarStockItem(item, nuevaCantidad)) {
        return;
      }
      item.quantity = nuevaCantidad;
      this.recalcularItem(item);
      this.itemSeleccionadoIndex = indexExistente;
      this.mostrarMensaje(`${producto.name} agregado nuevamente.`, 'success');
      return;
    }

    if (!this.validarStockProducto(producto, cantidad)) {
      return;
    }

    const item: CartItem = {
      productId: producto.id,
      sku: producto.sku,
      barcode: producto.barcode,
      name: producto.name,
      quantity: this.quantity(cantidad),
      unit: producto.unit,
      type: producto.type,
      unitPrice: this.money(producto.price),
      total: this.money(cantidad * producto.price),
      stock: producto.stock,
    };

    this.itemsVenta.push(item);
    this.itemSeleccionadoIndex = this.itemsVenta.length - 1;
    this.mostrarMensaje(`${producto.name} agregado a la venta.`, 'success');
  }

  validarStockProducto(producto: Product, cantidad: number): boolean {
    if (producto.type === 'SERVICIO' || producto.stock === null) {
      return true;
    }

    if (cantidad > producto.stock) {
      this.mostrarMensaje(`Stock insuficiente para ${producto.name}. Disponible: ${producto.stock}.`, 'error');
      return false;
    }

    return true;
  }

  validarStockItem(item: CartItem, cantidad: number): boolean {
    if (item.type === 'SERVICIO' || item.stock === null) {
      return true;
    }

    if (cantidad > item.stock) {
      this.mostrarMensaje(`Stock insuficiente para ${item.name}. Disponible: ${item.stock}.`, 'error');
      return false;
    }

    return true;
  }

  recalcularItem(item: CartItem): void {
    const cantidad = this.quantity(Math.max(Number(item.quantity || 0), 0));
    if (!this.validarStockItem(item, cantidad)) {
      item.quantity = item.stock ?? item.quantity;
    } else {
      item.quantity = cantidad;
    }
    item.total = this.money(item.quantity * item.unitPrice);
  }

  seleccionarItem(index: number): void {
    this.itemSeleccionadoIndex = index;
  }

  incrementarItem(index: number): void {
    const item = this.itemsVenta[index];
    const step = item.unit === 'KG' ? 0.1 : 1;
    const nuevaCantidad = this.quantity(item.quantity + step);
    if (!this.validarStockItem(item, nuevaCantidad)) {
      return;
    }
    item.quantity = nuevaCantidad;
    this.recalcularItem(item);
    this.itemSeleccionadoIndex = index;
  }

  reducirItem(index: number): void {
    const item = this.itemsVenta[index];
    const step = item.unit === 'KG' ? 0.1 : 1;
    item.quantity = this.quantity(Math.max(item.quantity - step, step));
    this.recalcularItem(item);
    this.itemSeleccionadoIndex = index;
  }

  eliminarItem(index: number): void {
    this.itemsVenta.splice(index, 1);
    this.itemSeleccionadoIndex = this.itemsVenta.length ? Math.min(index, this.itemsVenta.length - 1) : -1;
    this.mostrarMensaje('Producto eliminado de la venta.', 'info');
    this.enfocarScanner();
  }

  eliminarUltimoItem(): void {
    if (!this.itemsVenta.length) {
      this.mostrarMensaje('No hay productos para eliminar.', 'warning');
      return;
    }

    this.itemsVenta.pop();
    this.itemSeleccionadoIndex = this.itemsVenta.length - 1;
    this.mostrarMensaje('Último producto eliminado.', 'info');
    this.enfocarScanner();
  }

  cambiarCantidadUltimoItem(): void {
    if (!this.itemsVenta.length) {
      this.mostrarMensaje('No hay productos para cambiar cantidad.', 'warning');
      return;
    }

    const index = this.itemSeleccionadoIndex >= 0 ? this.itemSeleccionadoIndex : this.itemsVenta.length - 1;
    this.incrementarItem(index);
    this.mostrarMensaje(`Cantidad actualizada: ${this.itemsVenta[index].name}`, 'success');
    this.enfocarScanner();
  }

  limpiarVenta(mostrar = true): void {
    this.itemsVenta = [];
    this.itemSeleccionadoIndex = -1;
    this.descuento = 0;
    this.impuesto = 0;
    this.montoRecibido = 0;
    this.referenciaPago = '';
    this.notasVenta = '';
    this.metodoPago = 'EFECTIVO';
    this.checkoutActivo = false;
    this.cancelarPeso(false);
    this.folioTemporal = this.createTemporaryFolio();

    if (mostrar) {
      this.mostrarMensaje('Venta limpiada.', 'info');
      this.enfocarScanner();
    }
  }

  abrirBusquedaManual(): void {
    this.busquedaManualActiva = true;
    this.consultaProducto = '';
    this.filtrarProductos();
  }

  cerrarBusquedaManual(): void {
    this.busquedaManualActiva = false;
    this.consultaProducto = '';
    this.enfocarScanner();
  }

  filtrarProductos(): void {
    const term = this.consultaProducto.trim().toLowerCase();
    const source = this.productos.filter((product) => product.active);

    this.productosFiltrados = source
      .filter((product) => {
        if (!term) {
          return true;
        }
        return [product.name, product.sku, product.barcode, product.category].join(' ').toLowerCase().includes(term);
      })
      .slice(0, 30);
  }

  seleccionarProductoManual(producto: Product): void {
    this.busquedaManualActiva = false;
    this.recibirProducto(producto);
    this.enfocarScanner();
  }

  abrirDescuento(): void {
    this.checkoutActivo = true;
    this.mostrarMensaje('Ajusta el descuento en la pantalla de cobro.', 'info');
  }

  prepararProductoPesable(producto: Product): void {
    this.productoPesablePendiente = producto;
    this.modoPesoActivo = true;
    this.pesoCapturado = null;
    this.lecturaBascula = null;
    this.mostrarMensaje(`Captura el peso para ${producto.name}.`, 'info');
  }

  activarModoPeso(): void {
    this.modoPesoActivo = true;
    this.mostrarMensaje('Modo báscula activo. Selecciona un producto pesable o captura un peso manual.', 'info');
  }

  leerBascula(): void {
    this.leyendoBascula = true;

    this.api.readScale({ tareWeight: Number(this.taraCapturada || 0) }).subscribe({
      next: (lectura) => {
        this.leyendoBascula = false;
        this.lecturaBascula = lectura;
        if (lectura.stable) {
          this.pesoCapturado = lectura.netWeight;
          this.mostrarMensaje(`Peso estable leído: ${lectura.netWeight} kg.`, 'success');
        } else {
          this.mostrarMensaje('La báscula aún no está estable. Intenta leer otra vez.', 'warning');
        }
      },
      error: (error: Error) => {
        this.leyendoBascula = false;
        this.mostrarMensaje(error.message, 'error');
      },
    });
  }

  confirmarPeso(): void {
    if (!this.productoPesablePendiente) {
      this.mostrarMensaje('Primero selecciona o escanea un producto pesable.', 'warning');
      return;
    }

    const peso = this.quantity(Number(this.pesoCapturado || 0));
    if (peso <= 0) {
      this.mostrarMensaje('Captura un peso válido.', 'warning');
      return;
    }

    if (!this.validarStockProducto(this.productoPesablePendiente, peso)) {
      return;
    }

    this.agregarProducto(this.productoPesablePendiente, peso);
    this.cancelarPeso(false);
    this.enfocarScanner();
  }

  cancelarPeso(mostrar = true): void {
    this.modoPesoActivo = false;
    this.productoPesablePendiente = null;
    this.pesoCapturado = null;
    this.lecturaBascula = null;
    this.leyendoBascula = false;
    if (mostrar) {
      this.mostrarMensaje('Captura de peso cancelada.', 'info');
      this.enfocarScanner();
    }
  }

  abrirCobro(): void {
    if (!this.itemsVenta.length) {
      this.mostrarMensaje('No hay productos en la venta.', 'warning');
      this.enfocarScanner();
      return;
    }

    this.checkoutActivo = true;
    if (this.metodoPago === 'EFECTIVO' && this.montoRecibido <= 0) {
      this.montoRecibido = this.total;
    }
  }

  cerrarCobro(): void {
    this.checkoutActivo = false;
    this.enfocarScanner();
  }

  confirmarCobro(): void {
    if (!this.itemsVenta.length) {
      this.mostrarMensaje('No hay productos en la venta.', 'warning');
      return;
    }

    if (this.metodoPago === 'EFECTIVO' && Number(this.montoRecibido || 0) < this.total) {
      this.mostrarMensaje('El monto recibido es menor al total.', 'error');
      return;
    }

    const payload: SaleRequest = {
      items: this.itemsVenta.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
      })),
      discount: this.money(this.descuento),
      tax: this.money(this.impuesto),
      payment: {
        method: this.metodoPago,
        received: this.metodoPago === 'EFECTIVO' ? this.money(this.montoRecibido) : this.total,
        reference: this.referenciaPago.trim(),
      },
      notes: this.notasVenta.trim(),
    };

    this.cobrando = true;
    this.api.createSale(payload).subscribe({
      next: (sale) => {
        this.ventaFinalizada = sale;
        this.cobrando = false;
        this.checkoutActivo = false;
        this.abrirTicket(sale);
        this.limpiarVenta(false);
        this.cargarProductos();
      },
      error: (error: Error) => {
        this.cobrando = false;
        this.mostrarMensaje(error.message, 'error');
      },
    });
  }

  abrirTicket(sale: Sale): void {
    this.api.getTicket(sale.id).subscribe({
      next: (ticket) => {
        this.ultimoTicket = ticket;
        this.ticketActivo = true;
        this.mostrarMensaje(`Venta ${sale.folio} cobrada correctamente.`, 'success');
      },
      error: () => {
        this.ultimoTicket = {
          store: {
            name: 'Kodevia POS',
            address: 'Sucursal principal',
            phone: '',
          },
          sale,
          footer: 'Gracias por su compra',
        };
        this.ticketActivo = true;
      },
    });
  }

  cerrarTicket(): void {
    this.ticketActivo = false;
    this.ultimoTicket = null;
    this.ventaFinalizada = null;
    this.enfocarScanner();
  }

  imprimirTicket(): void {
    window.print();
  }

  abrirCorteCaja(): void {
    this.corteActivo = true;
    this.ultimoCorte = null;
    this.corteCaja = this.emptyCashClosure();
  }

  cerrarCorteCaja(): void {
    this.corteActivo = false;
    this.corteGuardando = false;
    this.ultimoCorte = null;
    this.cortePrintReport = null;
    this.enfocarScanner();
  }

  confirmarCorteCaja(): void {
    this.corteGuardando = true;

    const payload: CashClosurePayload = {
      startingCash: this.money(this.corteCaja.startingCash),
      withdrawals: this.money(this.corteCaja.withdrawals),
      declaredCash: this.money(this.corteCaja.declaredCash),
      notes: this.corteCaja.notes?.trim(),
    };

    this.api.createCashClosure(payload).subscribe({
      next: (closure) => {
        this.ultimoCorte = closure;
        this.corteGuardando = false;
        this.mostrarMensaje(
          `Corte guardado. Diferencia: $${closure.difference.toFixed(2)}.`,
          closure.shortage > 0 ? 'warning' : 'success'
        );
      },
      error: (error: Error) => {
        this.corteGuardando = false;
        this.mostrarMensaje(error.message, 'error');
      },
    });
  }

  imprimirCorteCaja(): void {
    if (!this.ultimoCorte) {
      this.mostrarMensaje('Guarda el corte antes de imprimir.', 'warning');
      return;
    }

    this.api.getCashClosurePrintReport(this.ultimoCorte.id).subscribe({
      next: (report) => {
        this.cortePrintReport = report;
        setTimeout(() => window.print(), 120);
      },
      error: (error: Error) => {
        this.mostrarMensaje(error.message, 'error');
      },
    });
  }

  logout(): void {
    this.auth.logout();
  }

  mostrarMensaje(texto: string, tipo: MessageTone = 'info'): void {
    this.mensaje = texto;
    this.mensajeTipo = tipo;

    setTimeout(() => {
      if (this.mensaje === texto) {
        this.mensaje = '';
      }
    }, 3600);
  }

  async enfocarScanner(): Promise<void> {
    setTimeout(async () => {
      await this.barcodeInput?.nativeElement?.setFocus();
    }, 80);
  }

  trackItem(index: number, item: CartItem): string {
    return `${item.productId}-${index}`;
  }

  trackProduct(_index: number, product: Product): string {
    return product.id;
  }

  @HostListener('document:keydown', ['$event'])
  manejarAtajos(event: KeyboardEvent): void {
    switch (event.key) {
      case 'F2':
        event.preventDefault();
        this.abrirBusquedaManual();
        break;
      case 'F4':
        event.preventDefault();
        this.cambiarCantidadUltimoItem();
        break;
      case 'F6':
        event.preventDefault();
        this.activarModoPeso();
        break;
      case 'F8':
        event.preventDefault();
        this.eliminarUltimoItem();
        break;
      case 'F10':
        event.preventDefault();
        this.abrirDescuento();
        break;
      case 'F12':
        event.preventDefault();
        if (this.checkoutActivo) {
          this.confirmarCobro();
        } else {
          this.abrirCobro();
        }
        break;
      case 'Escape':
        if (this.ticketActivo) {
          this.cerrarTicket();
        } else if (this.corteActivo) {
          this.cerrarCorteCaja();
        } else if (this.checkoutActivo) {
          this.cerrarCobro();
        } else if (this.busquedaManualActiva) {
          this.cerrarBusquedaManual();
        }
        break;
    }
  }

  private createTemporaryFolio(): string {
    const stamp = new Date();
    const date = stamp.toISOString().slice(0, 10).replace(/-/g, '');
    const time = `${stamp.getHours()}${stamp.getMinutes()}${stamp.getSeconds()}`.padStart(6, '0');
    return `TMP-${date}-${time}`;
  }

  private money(value: number): number {
    return Math.round(Number(value || 0) * 100) / 100;
  }

  private quantity(value: number): number {
    return Math.round(Number(value || 0) * 1000) / 1000;
  }

  private emptyCashClosure(): CashClosurePayload {
    return {
      startingCash: 0,
      withdrawals: 0,
      declaredCash: 0,
      notes: '',
    };
  }
}

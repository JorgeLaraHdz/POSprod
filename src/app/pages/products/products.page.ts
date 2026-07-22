import { CommonModule } from '@angular/common';
import { Component, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { IonButton, IonContent, IonIcon, IonInput } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  addCircleOutline,
  arrowBackOutline,
  businessOutline,
  cloudUploadOutline,
  cubeOutline,
  createOutline,
  pricetagOutline,
  refreshOutline,
  saveOutline,
  searchOutline,
  trashOutline,
} from 'ionicons/icons';

import {
  Product,
  ProductImportResult,
  ProductPayload,
  ProductType,
  ProductUnit,
  Supplier,
  SupplierPayload,
} from '../../models/pos.models';
import { ApiService } from '../../services/api.service';

@Component({
  selector: 'app-products',
  templateUrl: './products.page.html',
  styleUrls: ['./products.page.scss'],
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IonButton, IonContent, IonIcon, IonInput],
})
export class ProductsPage implements OnInit {
  private readonly api = inject(ApiService);

  products: Product[] = [];
  filteredProducts: Product[] = [];
  suppliers: Supplier[] = [];
  form: ProductPayload = this.emptyForm();
  supplierForm: SupplierPayload = this.emptySupplierForm();
  selectedProductId: string | null = null;
  selectedSupplierId: string | null = null;
  search = '';
  loading = false;
  loadingSuppliers = false;
  saving = false;
  savingSupplier = false;
  importing = false;
  importResult: ProductImportResult | null = null;
  message = '';
  error = '';
  supplierMessage = '';
  supplierError = '';

  readonly types: ProductType[] = ['PRODUCTO', 'PESABLE', 'SERVICIO'];
  readonly units: ProductUnit[] = ['PZA', 'KG', 'SERV'];

  constructor() {
    addIcons({
      addCircleOutline,
      arrowBackOutline,
      businessOutline,
      cloudUploadOutline,
      cubeOutline,
      createOutline,
      pricetagOutline,
      refreshOutline,
      saveOutline,
      searchOutline,
      trashOutline,
    });
  }

  ngOnInit(): void {
    this.loadProducts();
    this.loadSuppliers();
  }

  loadProducts(): void {
    this.loading = true;
    this.error = '';

    this.api.listProducts({ includeInactive: true }).subscribe({
      next: (products) => {
        this.products = products;
        this.applyFilter();
        this.loading = false;
      },
      error: (error: Error) => {
        this.error = error.message;
        this.loading = false;
      },
    });
  }

  loadSuppliers(): void {
    this.loadingSuppliers = true;
    this.supplierError = '';

    this.api.listSuppliers({ includeInactive: true }).subscribe({
      next: (suppliers) => {
        this.suppliers = suppliers;
        this.loadingSuppliers = false;
        this.applyFilter();
      },
      error: (error: Error) => {
        this.supplierError = error.message;
        this.loadingSuppliers = false;
      },
    });
  }

  applyFilter(): void {
    const term = this.search.trim().toLowerCase();
    this.filteredProducts = this.products.filter((product) => {
      if (!term) {
        return true;
      }
      return [product.name, product.sku, product.barcode, product.category, product.supplierSku, this.supplierName(product.supplierId)]
        .join(' ')
        .toLowerCase()
        .includes(term);
    });
  }

  selectProduct(product: Product): void {
    this.selectedProductId = product.id;
    this.form = {
      sku: product.sku,
      barcode: product.barcode,
      name: product.name,
      category: product.category,
      supplierId: product.supplierId || null,
      supplierSku: product.supplierSku || '',
      unit: product.unit,
      type: product.type,
      price: product.price,
      cost: product.cost,
      stock: product.stock,
      minStock: product.minStock,
      targetStock: product.targetStock ?? null,
      taxRate: product.taxRate,
      quickSale: product.quickSale,
      active: product.active,
    };
    this.message = `Editando ${product.name}`;
    this.error = '';
  }

  newProduct(): void {
    this.selectedProductId = null;
    this.form = this.emptyForm();
    this.message = 'Listo para capturar un producto nuevo.';
    this.error = '';
  }

  saveProduct(): void {
    this.error = '';
    this.message = '';

    const payload = this.normalizedPayload();
    if (!payload.name || !payload.sku || !payload.barcode) {
      this.error = 'Nombre, SKU y código son obligatorios.';
      return;
    }

    this.saving = true;
    const request$ = this.selectedProductId
      ? this.api.updateProduct(this.selectedProductId, payload)
      : this.api.createProduct(payload);

    request$.subscribe({
      next: (product) => {
        this.saving = false;
        this.message = `Producto guardado: ${product.name}`;
        this.selectedProductId = product.id;
        this.loadProducts();
      },
      error: (error: Error) => {
        this.saving = false;
        this.error = error.message;
      },
    });
  }

  deactivateProduct(product: Product): void {
    const confirmed = window.confirm(`¿Desactivar ${product.name}?`);
    if (!confirmed) {
      return;
    }

    this.api.deleteProduct(product.id).subscribe({
      next: () => {
        this.message = 'Producto desactivado.';
        if (this.selectedProductId === product.id) {
          this.newProduct();
        }
        this.loadProducts();
      },
      error: (error: Error) => {
        this.error = error.message;
      },
    });
  }

  importProducts(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) {
      return;
    }

    this.importing = true;
    this.error = '';
    this.message = '';
    this.importResult = null;

    this.api.importProducts(file).subscribe({
      next: (result) => {
        this.importResult = result;
        this.message = `Importacion lista: ${result.created} nuevos, ${result.updated} actualizados, ${result.skipped} omitidos.`;
        this.importing = false;
        input.value = '';
        this.loadProducts();
      },
      error: (error: Error) => {
        this.error = error.message;
        this.importing = false;
        input.value = '';
      },
    });
  }

  selectSupplier(supplier: Supplier): void {
    this.selectedSupplierId = supplier.id;
    this.supplierForm = {
      name: supplier.name,
      contactName: supplier.contactName,
      email: supplier.email,
      phone: supplier.phone,
      address: supplier.address,
      notes: supplier.notes,
      active: supplier.active,
    };
    this.supplierMessage = `Editando ${supplier.name}`;
    this.supplierError = '';
  }

  newSupplier(): void {
    this.selectedSupplierId = null;
    this.supplierForm = this.emptySupplierForm();
    this.supplierMessage = 'Listo para registrar un proveedor nuevo.';
    this.supplierError = '';
  }

  saveSupplier(): void {
    this.supplierError = '';
    this.supplierMessage = '';

    const payload: SupplierPayload = {
      name: this.supplierForm.name.trim(),
      contactName: this.supplierForm.contactName.trim(),
      email: this.supplierForm.email.trim().toLowerCase(),
      phone: this.supplierForm.phone.trim(),
      address: this.supplierForm.address.trim(),
      notes: this.supplierForm.notes.trim(),
      active: Boolean(this.supplierForm.active),
    };

    if (!payload.name) {
      this.supplierError = 'El nombre del proveedor es obligatorio.';
      return;
    }

    this.savingSupplier = true;
    const request$ = this.selectedSupplierId
      ? this.api.updateSupplier(this.selectedSupplierId, payload)
      : this.api.createSupplier(payload);

    request$.subscribe({
      next: (supplier) => {
        this.selectedSupplierId = supplier.id;
        this.supplierForm = {
          name: supplier.name,
          contactName: supplier.contactName,
          email: supplier.email,
          phone: supplier.phone,
          address: supplier.address,
          notes: supplier.notes,
          active: supplier.active,
        };
        this.supplierMessage = `Proveedor guardado: ${supplier.name}`;
        this.savingSupplier = false;
        this.loadSuppliers();
      },
      error: (error: Error) => {
        this.supplierError = error.message;
        this.savingSupplier = false;
      },
    });
  }

  toggleSupplier(supplier: Supplier): void {
    this.supplierError = '';
    this.api.updateSupplier(supplier.id, { active: !supplier.active }).subscribe({
      next: (updated) => {
        this.supplierMessage = `${updated.name} ${updated.active ? 'activado' : 'desactivado'}.`;
        if (this.selectedSupplierId === updated.id) {
          this.selectSupplier(updated);
          this.supplierMessage = `${updated.name} ${updated.active ? 'activado' : 'desactivado'}.`;
        }
        this.loadSuppliers();
      },
      error: (error: Error) => {
        this.supplierError = error.message;
      },
    });
  }

  supplierName(supplierId: string | null): string {
    if (!supplierId) {
      return 'Sin proveedor';
    }
    return this.suppliers.find((supplier) => supplier.id === supplierId)?.name || 'Proveedor no disponible';
  }

  syncType(): void {
    if (this.form.type === 'PESABLE') {
      this.form.unit = 'KG';
      this.form.stock ??= 0;
    }
    if (this.form.type === 'SERVICIO') {
      this.form.unit = 'SERV';
      this.form.stock = null;
      this.form.minStock = 0;
      this.form.targetStock = null;
    }
    if (this.form.type === 'PRODUCTO' && this.form.unit === 'SERV') {
      this.form.unit = 'PZA';
      this.form.stock ??= 0;
    }
  }

  trackProduct(_index: number, product: Product): string {
    return product.id;
  }

  trackSupplier(_index: number, supplier: Supplier): string {
    return supplier.id;
  }

  private normalizedPayload(): ProductPayload {
    this.syncType();
    return {
      sku: this.form.sku.trim().toUpperCase(),
      barcode: this.form.barcode.trim().toUpperCase(),
      name: this.form.name.trim(),
      category: this.form.category.trim() || 'General',
      supplierId: this.form.supplierId || null,
      supplierSku: this.form.supplierSku.trim().toUpperCase(),
      unit: this.form.unit,
      type: this.form.type,
      price: Number(this.form.price || 0),
      cost: Number(this.form.cost || 0),
      stock: this.form.type === 'SERVICIO' ? null : Number(this.form.stock || 0),
      minStock: this.form.type === 'SERVICIO' ? 0 : Number(this.form.minStock || 0),
      targetStock: this.form.type === 'SERVICIO' || this.form.targetStock === null || this.form.targetStock === undefined
        ? null
        : Number(this.form.targetStock),
      taxRate: Number(this.form.taxRate || 0),
      quickSale: Boolean(this.form.quickSale),
      active: Boolean(this.form.active),
    };
  }

  private emptyForm(): ProductPayload {
    return {
      sku: '',
      barcode: '',
      name: '',
      category: 'General',
      supplierId: null,
      supplierSku: '',
      unit: 'PZA',
      type: 'PRODUCTO',
      price: 0,
      cost: 0,
      stock: 0,
      minStock: 0,
      targetStock: null,
      taxRate: 0,
      quickSale: true,
      active: true,
    };
  }

  private emptySupplierForm(): SupplierPayload {
    return {
      name: '',
      contactName: '',
      email: '',
      phone: '',
      address: '',
      notes: '',
      active: true,
    };
  }
}

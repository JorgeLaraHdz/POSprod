import { Routes } from '@angular/router';
import { authGuard } from './guards/auth.guard';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./pages/login/login.page').then((m) => m.LoginPage),
  },
  {
    path: 'home',
    loadComponent: () => import('./home/home.page').then((m) => m.HomePage),
    canActivate: [authGuard],
  },
  {
    path: 'pos',
    loadComponent: () => import('./pages/pos/pos.page').then((m) => m.PosPage),
    canActivate: [authGuard],
  },
  {
    path: 'productos',
    loadComponent: () => import('./pages/products/products.page').then((m) => m.ProductsPage),
    canActivate: [authGuard],
  },
  {
    path: '',
    redirectTo: 'pos',
    pathMatch: 'full',
  },
];

import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { BehaviorSubject, Observable, catchError, map, tap, throwError } from 'rxjs';

import { environment } from '../../environments/environment';
import { ApiEnvelope, AuthSession, UserSession } from '../models/pos.models';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly tokenKey = 'posprod_token';
  private readonly userKey = 'posprod_user';
  private readonly userSubject = new BehaviorSubject<UserSession | null>(this.readStoredUser());

  readonly user$ = this.userSubject.asObservable();

  get token(): string | null {
    return localStorage.getItem(this.tokenKey);
  }

  get currentUser(): UserSession | null {
    return this.userSubject.value;
  }

  get isLoggedIn(): boolean {
    return Boolean(this.token && this.currentUser);
  }

  login(username: string, password: string): Observable<AuthSession> {
    return this.http
      .post<ApiEnvelope<AuthSession>>(`${environment.apiBaseUrl}/auth/login`, { username, password })
      .pipe(
        map((response) => response.data),
        tap((session) => this.storeSession(session)),
        catchError((error: HttpErrorResponse) => throwError(() => new Error(this.errorMessage(error))))
      );
  }

  logout(): void {
    localStorage.removeItem(this.tokenKey);
    localStorage.removeItem(this.userKey);
    this.userSubject.next(null);
    void this.router.navigateByUrl('/login');
  }

  private storeSession(session: AuthSession): void {
    localStorage.setItem(this.tokenKey, session.token);
    localStorage.setItem(this.userKey, JSON.stringify(session.user));
    this.userSubject.next(session.user);
  }

  private readStoredUser(): UserSession | null {
    const raw = localStorage.getItem(this.userKey);
    if (!raw) {
      return null;
    }

    try {
      return JSON.parse(raw) as UserSession;
    } catch {
      localStorage.removeItem(this.userKey);
      return null;
    }
  }

  private errorMessage(error: HttpErrorResponse): string {
    if (error.error?.error) {
      return String(error.error.error);
    }
    return 'No se pudo conectar con la API.';
  }
}

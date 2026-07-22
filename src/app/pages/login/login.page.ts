import { CommonModule } from '@angular/common';
import { Component, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { IonButton, IonContent, IonIcon, IonInput } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { lockClosedOutline, logInOutline, storefrontOutline, warningOutline } from 'ionicons/icons';

import { AuthService } from '../../services/auth.service';

@Component({
  selector: 'app-login',
  templateUrl: './login.page.html',
  styleUrls: ['./login.page.scss'],
  standalone: true,
  imports: [CommonModule, FormsModule, IonButton, IonContent, IonIcon, IonInput],
})
export class LoginPage implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  username = 'admin';
  password = 'admin123';
  loading = false;
  error = '';

  constructor() {
    addIcons({ lockClosedOutline, logInOutline, storefrontOutline, warningOutline });
  }

  ngOnInit(): void {
    if (this.auth.isLoggedIn) {
      void this.router.navigateByUrl(this.auth.currentUser?.role === 'cashier' ? '/pos' : '/home');
    }
  }

  login(): void {
    this.error = '';
    this.loading = true;

    this.auth.login(this.username, this.password).subscribe({
      next: (session) => {
        this.loading = false;
        void this.router.navigateByUrl(session.user.role === 'cashier' ? '/pos' : '/home');
      },
      error: (error: Error) => {
        this.loading = false;
        this.error = error.message;
      },
    });
  }
}

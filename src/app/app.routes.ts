import { Routes } from '@angular/router';

const page = (name: string) => `${name} | Descriptive Dashboard`;

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: page('Overview'),
    loadComponent: () => import('./ui/home').then((m) => m.Home),
  },
  {
    path: 'actions',
    title: page('Actions'),
    loadComponent: () => import('./ui/actions').then((m) => m.Actions),
  },
  {
    // The board sets its own title, as only the store knows the name of an imported file.
    path: 'd/:id',
    loadComponent: () => import('./ui/board-page').then((m) => m.BoardPage),
  },
  { path: '**', redirectTo: '' },
];

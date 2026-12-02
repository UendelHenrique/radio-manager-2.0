import '../app.js';

import { localStore } from './store';

const setupForm = document.getElementById('form-initial-admin') as HTMLFormElement;
const loginPanel = document.getElementById('form-login') as HTMLFormElement;
const setupPanel = document.getElementById('initial-admin-panel') as HTMLDivElement;

async function showInitialSetupIfNeeded(): Promise<void> {
  const needsSetup = await localStore.needsInitialAdmin();
  loginPanel.hidden = needsSetup;
  setupPanel.hidden = !needsSetup;
}

setupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const username = (document.getElementById('initial-admin-username') as HTMLInputElement).value.trim();
  const password = (document.getElementById('initial-admin-password') as HTMLInputElement).value;
  const confirmation = (document.getElementById('initial-admin-confirmation') as HTMLInputElement).value;
  const error = document.getElementById('initial-admin-error') as HTMLDivElement;
  error.textContent = '';

  if (password !== confirmation) {
    error.textContent = 'As senhas não conferem.';
    return;
  }

  try {
    const result = await localStore.createInitialAdmin(username, password);
    localStorage.setItem('rm_token', result.token);
    localStorage.setItem('rm_role', result.user.role);
    window.location.reload();
  } catch (reason) {
    error.textContent = reason instanceof Error ? reason.message : 'Não foi possível criar o administrador.';
  }
});

void showInitialSetupIfNeeded();

export {};

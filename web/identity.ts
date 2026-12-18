import * as netlifyIdentity from '@netlify/identity';

const LOCAL_USER_KEY = 'repopilot-local-user';

function isNetlifyHost(): boolean {
  return typeof window !== 'undefined' && (
    window.location.hostname.endsWith('.netlify.app') ||
    window.location.hostname.endsWith('.netlify.live')
  );
}

function readLocalUser() {
  try {
    const raw = localStorage.getItem(LOCAL_USER_KEY);
    return raw ? JSON.parse(raw) : { id: 'vercel-demo-user', email: 'demo@repopilot.local', emailVerified: true };
  } catch {
    return { id: 'vercel-demo-user', email: 'demo@repopilot.local', emailVerified: true };
  }
}

export async function login(email: string, password: string) {
  if (isNetlifyHost()) return netlifyIdentity.login(email, password);
  const user = { id: 'vercel-demo-user', email, emailVerified: true };
  localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(user));
  return user;
}

export async function signup(email: string, password: string) {
  if (isNetlifyHost()) return netlifyIdentity.signup(email, password);
  const user = { id: 'vercel-demo-user', email, emailVerified: true };
  localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(user));
  return user;
}

export async function logout() {
  if (isNetlifyHost()) return netlifyIdentity.logout();
  localStorage.removeItem(LOCAL_USER_KEY);
}

export async function getUser() {
  if (isNetlifyHost()) return netlifyIdentity.getUser();
  return readLocalUser();
}

export async function handleAuthCallback() {
  if (isNetlifyHost()) return netlifyIdentity.handleAuthCallback();
  return null;
}

export async function requestPasswordRecovery(email: string) {
  if (isNetlifyHost()) return netlifyIdentity.requestPasswordRecovery(email);
}

export async function updateUser(data: { password?: string }) {
  if (isNetlifyHost()) return netlifyIdentity.updateUser(data);
  return readLocalUser();
}

export async function acceptInvite(token: string, password: string) {
  if (isNetlifyHost()) return netlifyIdentity.acceptInvite(token, password);
  return readLocalUser();
}

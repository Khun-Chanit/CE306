export interface AuthUser {
    id: number;
    username: string;
    role: 'admin' | 'user';
}

export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1';

const TOKEN_KEY = 'mhukrop_token';
const USER_KEY = 'mhukrop_user';

export function getToken(): string | null {
    return localStorage.getItem(TOKEN_KEY);
}

export function getUser(): AuthUser | null {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    try {
        return JSON.parse(raw) as AuthUser;
    } catch {
        return null;
    }
}

export function saveSession(token: string, user: AuthUser): void {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession(): void {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
}

export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
    const headers = new Headers(options.headers);
    const token = getToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return fetch(`${API_URL}${path}`, { ...options, headers });
}

export async function requireSession(): Promise<AuthUser | null> {
    const token = getToken();
    if (!token) {
        location.href = 'login.html';
        return null;
    }

    try {
        const res = await apiFetch('/auth/me');
        if (!res.ok) {
            clearSession();
            location.href = 'login.html';
            return null;
        }

        const user = await res.json() as AuthUser;
        saveSession(token, user);
        return user;
    } catch {
        clearSession();
        location.href = 'login.html';
        return null;
    }
}

export async function logout(): Promise<void> {
    try {
        await apiFetch('/auth/logout', { method: 'POST' });
    } finally {
        clearSession();
        location.href = 'login.html';
    }
}

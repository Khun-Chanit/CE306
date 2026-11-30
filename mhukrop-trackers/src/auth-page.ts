import { API_URL, getToken, saveSession } from './auth.js';

function showError(message: string): void {
    const el = document.getElementById('authError');
    if (!el) {
        alert(message);
        return;
    }
    el.textContent = message;
    el.classList.remove('hidden');
}

async function postJson(path: string, body: unknown): Promise<Response> {
    return fetch(`${API_URL}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });
}

if (getToken()) {
    location.href = 'index.html';
}

const loginForm = document.getElementById('loginForm') as HTMLFormElement | null;
if (loginForm) {
    loginForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const username = (document.getElementById('username') as HTMLInputElement).value.trim();
        const password = (document.getElementById('password') as HTMLInputElement).value;

        const res = await postJson('/auth/login', { username, password });
        const data = await res.json().catch(() => null);

        if (!res.ok) {
            showError(data?.error || 'เข้าสู่ระบบไม่สำเร็จ');
            return;
        }

        saveSession(data.token, data.user);
        location.href = 'index.html';
    });
}

const registerForm = document.getElementById('registerForm') as HTMLFormElement | null;
if (registerForm) {
    registerForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const username = (document.getElementById('username') as HTMLInputElement).value.trim();
        const password = (document.getElementById('password') as HTMLInputElement).value;
        const confirmPassword = (document.getElementById('confirmPassword') as HTMLInputElement).value;

        if (password !== confirmPassword) {
            showError('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
            return;
        }

        const res = await postJson('/auth/register', { username, password });
        const data = await res.json().catch(() => null);

        if (!res.ok) {
            showError(data?.error || 'สมัครสมาชิกไม่สำเร็จ');
            return;
        }

        saveSession(data.token, data.user);
        location.href = 'index.html';
    });
}

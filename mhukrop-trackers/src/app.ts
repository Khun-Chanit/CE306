import { Restaurant } from './types.js';
import { apiFetch, clearSession, logout, requireSession } from './auth.js';
import type { AuthUser } from './auth.js';

let restaurants: Restaurant[] = [];
let isAdmin = false;

interface PendingShop {
    id: number;
    name: string;
    zone: string;
    address: string;
    menu: string;
    image: string;
    mapUrl?: string | null;
    proposed_by?: string | null;
}

interface NotificationItem {
    id: number;
    type: string;
    message: string;
    restaurant_id: number | null;
    is_read: boolean;
    created_at: string;
}

function escapeHtml(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// ใช้ลิงก์ Google Maps ที่บันทึกไว้ ถ้าไม่มีให้ค้นหาจากชื่อร้าน + ที่อยู่
function mapLink(shop: { name: string; address: string; mapUrl?: string | null }): string {
    if (shop.mapUrl && /^https?:\/\//i.test(shop.mapUrl)) return shop.mapUrl;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(shop.name + ' ' + shop.address)}`;
}

// ---------- เมนูแนะนำ (หลายรายการ) ----------
type MenuEditorKey = 'newShop' | 'editMenu';
const MAX_MENU_ITEMS = 10;
const menuDrafts: Record<MenuEditorKey, string[]> = { newShop: [], editMenu: [] };

function parseMenu(menu: string | null | undefined): string[] {
    return String(menu ?? '')
        .split(/\s*\/\s*|\n/)
        .map(item => item.trim())
        .filter(item => item.length > 0);
}

function menuInputEl(key: MenuEditorKey): HTMLInputElement | null {
    return document.getElementById(key === 'newShop' ? 'newShopMenuInput' : 'editMenuInput') as HTMLInputElement | null;
}

function renderMenuDraft(key: MenuEditorKey): void {
    const list = document.getElementById(key === 'newShop' ? 'newShopMenuList' : 'editMenuList');
    if (!list) return;

    const items = menuDrafts[key];
    if (items.length === 0) {
        list.innerHTML = '<span class="text-[10px] text-gray-500">ยังไม่มีเมนูแนะนำ</span>';
        return;
    }

    list.innerHTML = items.map((item, index) => `
        <span class="inline-flex items-center gap-1 bg-amber-500/10 border border-amber-500/40 text-amber-300 text-[11px] font-semibold pl-2 pr-1 py-1 rounded-lg">
            <button type="button" onclick="editMenuItem('${key}', ${index})" class="hover:underline" title="แก้ไขเมนูนี้">${escapeHtml(item)}</button>
            <button type="button" onclick="removeMenuItem('${key}', ${index})" class="text-gray-400 hover:text-red-400 px-1" title="ลบเมนูนี้">
                <i class="fa-solid fa-xmark"></i>
            </button>
        </span>
    `).join('');
}

// เพิ่มข้อความที่พิมพ์ค้างไว้ในช่อง input เข้า list (คืนค่า false ถ้าเพิ่มไม่ได้)
function commitMenuInput(key: MenuEditorKey, showAlert: boolean): boolean {
    const input = menuInputEl(key);
    if (!input) return true;

    const newItems = parseMenu(input.value);
    if (newItems.length === 0) return true;

    const merged = [...menuDrafts[key]];
    newItems.forEach(item => {
        if (!merged.includes(item)) merged.push(item);
    });

    if (merged.length > MAX_MENU_ITEMS) {
        if (showAlert) alert(`เมนูแนะนำเพิ่มได้สูงสุด ${MAX_MENU_ITEMS} เมนู`);
        return false;
    }

    menuDrafts[key] = merged;
    input.value = '';
    renderMenuDraft(key);
    return true;
}

export function addMenuItem(key: MenuEditorKey): void {
    commitMenuInput(key, true);
    menuInputEl(key)?.focus();
}

export function removeMenuItem(key: MenuEditorKey, index: number): void {
    menuDrafts[key].splice(index, 1);
    renderMenuDraft(key);
}

export function editMenuItem(key: MenuEditorKey, index: number): void {
    const input = menuInputEl(key);
    const item = menuDrafts[key][index];
    if (!input || item === undefined) return;

    // ถ้ามีข้อความค้างอยู่ในช่อง ให้เก็บเข้า list ก่อน
    if (!commitMenuInput(key, true)) return;

    menuDrafts[key].splice(menuDrafts[key].indexOf(item), 1);
    input.value = item;
    renderMenuDraft(key);
    input.focus();
}

export function menuInputKeydown(e: KeyboardEvent, key: MenuEditorKey): void {
    if (e.key === 'Enter') {
        e.preventDefault();
        addMenuItem(key);
    }
}

function collectMenu(key: MenuEditorKey): string[] | null {
    if (!commitMenuInput(key, true)) return null;
    if (menuDrafts[key].length === 0) {
        alert('กรุณาเพิ่มเมนูแนะนำอย่างน้อย 1 เมนู');
        menuInputEl(key)?.focus();
        return null;
    }
    return [...menuDrafts[key]];
}

async function fetchRestaurants(): Promise<void> {
    try {
        const response = await apiFetch('/restaurants');
        if (response.status === 401) {
            clearSession();
            location.href = 'login.html';
            return;
        }
        if (!response.ok) throw new Error('Network response was not ok');
        restaurants = await response.json();
        filterRestaurants();
    } catch (error) {
        console.error('Error fetching restaurants:', error);
    }
}

function renderRestaurants(data: Restaurant[]): void {
    const grid = document.getElementById('restaurantGrid') as HTMLDivElement | null;
    const noResults = document.getElementById('noResults') as HTMLDivElement | null;
    const totalCountEl = document.getElementById('totalShopsCount') as HTMLParagraphElement | null;

    if (!grid) return;
    grid.innerHTML = '';

    if (totalCountEl) {
        totalCountEl.innerText = restaurants.filter(r => !r.isClosed).length + "+";
    }

    if (data.length === 0) {
        noResults?.classList.remove('hidden');
        return;
    } else {
        noResults?.classList.add('hidden');
    }

    data.forEach((shop: Restaurant) => {
        const card = document.createElement('div');
        card.className = `bg-[#13151c] rounded-2xl border border-[#232734] overflow-hidden shadow-xl hover:border-orange-500/50 transition duration-300 flex flex-col justify-between relative ${shop.isClosed ? 'opacity-50' : ''}`;

        const stars = '★'.repeat(Math.floor(shop.rating)) + (shop.rating % 1 >= 0.5 ? '½' : '');

        card.innerHTML = `
            <div>
                <div class="relative h-44 w-full overflow-hidden bg-gray-900">
                    <img src="${escapeHtml(shop.image)}" alt="${escapeHtml(shop.name)}" class="w-full h-full object-cover">
                    <div class="absolute top-3 left-3 bg-black/75 text-amber-400 font-bold text-xs px-2.5 py-1 rounded-lg border border-amber-400/30">
                        ${stars} ${shop.rating.toFixed(1)}
                    </div>
                    <div class="absolute top-3 right-3 crisp-badge text-white font-bold text-xs px-2.5 py-1 rounded-lg">
                        🔥 กรอบ ${shop.crispness.toFixed(1)}/5
                    </div>
                    ${isAdmin ? `
                        <button onclick="openEditImageModal(${shop.id})" class="absolute bottom-3 right-3 bg-black/80 hover:bg-orange-500 text-white text-xs px-2.5 py-1.5 rounded-lg border border-gray-600 transition flex items-center gap-1 shadow-md" title="เปลี่ยนรูปภาพร้าน">
                            <i class="fa-solid fa-camera"></i>
                            <span>แก้รูป</span>
                        </button>
                    ` : ''}
                    ${shop.badge ? `<div class="absolute bottom-3 left-3 bg-orange-600/90 text-white font-semibold text-[10px] px-2 py-0.5 rounded">${escapeHtml(shop.badge)}</div>` : ''}
                </div>
                <div class="p-4 space-y-3">
                    <div class="flex items-start justify-between">
                        <div>
                            <h4 class="text-base font-bold text-white">${escapeHtml(shop.name)}</h4>
                            <p class="text-xs text-orange-400 mt-0.5">ย่าน${escapeHtml(shop.zone)}</p>
                        </div>
                        ${isAdmin ? `
                            <button onclick="adminDeleteShop(${shop.id})" class="text-red-400 text-xs bg-red-950/50 p-1.5 rounded-lg border border-red-800">
                                <i class="fa-solid fa-trash-can"></i>
                            </button>
                        ` : ''}
                    </div>
                    <div class="bg-[#1a1d26] p-2.5 rounded-xl border border-[#252936]">
                        <div class="flex items-center justify-between mb-1">
                            <span class="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">เมนูแนะนำ:</span>
                            ${isAdmin ? `
                                <button onclick="openEditMenu(${shop.id})" class="text-amber-400 hover:text-amber-300 text-[10px]" title="แก้ไขเมนูแนะนำ">
                                    <i class="fa-solid fa-pen"></i>
                                </button>
                            ` : ''}
                        </div>
                        <ul class="space-y-0.5">
                            ${parseMenu(shop.menu).map(item => `
                                <li class="text-xs font-bold text-amber-400 flex items-start gap-1.5">
                                    <i class="fa-solid fa-utensils text-[9px] mt-1 text-orange-500"></i>
                                    <span>${escapeHtml(item)}</span>
                                </li>
                            `).join('') || '<li class="text-xs text-gray-500">-</li>'}
                        </ul>
                    </div>
                    ${shop.reviews && shop.reviews.length > 0 ? `
                        <div class="bg-[#1a1d26]/80 p-2.5 rounded-xl text-xs text-gray-300 border border-[#252936] italic">
                            "${escapeHtml(shop.reviews[0].comment)}"
                            <span class="block text-[10px] text-orange-400 font-normal not-italic mt-1 text-right">— ${escapeHtml(shop.reviews[0].reviewer)}</span>
                        </div>
                    ` : ''}
                </div>
            </div>
            <div class="p-4 pt-0 mt-2 flex items-center space-x-2">
                <button onclick="openReviewModal(${shop.id})" class="flex-1 bg-gradient-to-r from-orange-500 to-amber-500 text-white py-2 rounded-xl text-xs font-bold transition flex items-center justify-center space-x-1">
                    <i class="fa-solid fa-pen"></i>
                    <span>เขียนรีวิว</span>
                </button>
                <a href="${escapeHtml(mapLink(shop))}" target="_blank" rel="noopener noreferrer" title="${shop.mapUrl ? 'เปิดลิงก์ Google Maps ของร้าน' : 'ค้นหาร้านใน Google Maps'}" class="bg-[#1a1d26] text-gray-200 px-3 py-2 rounded-xl text-xs border border-[#2a2f3d]">
                    <i class="fa-solid fa-map-location-dot"></i>
                </a>
            </div>
        `;
        grid.appendChild(card);
    });
}

function renderPendingShops(shops: PendingShop[]): void {
    const section = document.getElementById('pendingSection');
    const list = document.getElementById('pendingList');
    const count = document.getElementById('pendingCount');

    if (!section || !list) return;
    if (!isAdmin) {
        section.classList.add('hidden');
        return;
    }

    section.classList.remove('hidden');
    if (count) count.textContent = `${shops.length} รายการ`;
    list.innerHTML = '';

    if (shops.length === 0) {
        list.innerHTML = '<p class="text-xs text-gray-500">ไม่มีคำขอรออนุมัติ</p>';
        return;
    }

    shops.forEach(shop => {
        const row = document.createElement('div');
        row.className = 'flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#1a1d26] border border-[#252936] rounded-xl p-3';
        row.innerHTML = `
            <div class="flex items-center gap-3">
                <img src="${escapeHtml(shop.image)}" alt="${escapeHtml(shop.name)}" class="w-14 h-14 rounded-lg object-cover bg-gray-900">
                <div>
                    <p class="text-sm font-bold text-white">${escapeHtml(shop.name)}</p>
                    <p class="text-[11px] text-orange-400">ย่าน${escapeHtml(shop.zone)} • ${escapeHtml(shop.menu)}</p>
                    <p class="text-[11px] text-gray-500">${escapeHtml(shop.address)}</p>
                    <a href="${escapeHtml(mapLink(shop))}" target="_blank" rel="noopener noreferrer" class="text-[10px] text-sky-400 hover:underline">
                        <i class="fa-solid fa-map-location-dot mr-1"></i>${shop.mapUrl ? 'เปิดลิงก์ Google Maps ที่แนบมา' : 'ค้นหาใน Google Maps (ไม่ได้แนบลิงก์)'}
                    </a>
                    <p class="text-[10px] text-amber-400 mt-0.5">เสนอโดย: ${escapeHtml(shop.proposed_by || '-')}</p>
                </div>
            </div>
            <div class="flex gap-2 shrink-0">
                <button onclick="approveShop(${shop.id})" class="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold px-3 py-2 rounded-xl transition">
                    <i class="fa-solid fa-check mr-1"></i>อนุมัติ
                </button>
                <button onclick="rejectShop(${shop.id})" class="bg-red-600 hover:bg-red-500 text-white text-xs font-bold px-3 py-2 rounded-xl transition">
                    <i class="fa-solid fa-xmark mr-1"></i>ปฏิเสธ
                </button>
            </div>
        `;
        list.appendChild(row);
    });
}

async function fetchPendingShops(): Promise<void> {
    try {
        const response = await apiFetch('/restaurants/pending');
        if (response.status === 401) {
            clearSession();
            location.href = 'login.html';
            return;
        }
        if (!response.ok) return;
        const pending = await response.json() as PendingShop[];
        renderPendingShops(pending);
    } catch (error) {
        console.error('Error fetching pending shops:', error);
    }
}

function renderNotifications(data: { items: NotificationItem[]; unread: number }): void {
    const badge = document.getElementById('notificationBadge');
    const list = document.getElementById('notificationList');

    if (badge) {
        if (data.unread > 0) {
            badge.textContent = data.unread > 9 ? '9+' : String(data.unread);
            badge.classList.remove('hidden');
        } else {
            badge.classList.add('hidden');
        }
    }

    if (!list) return;
    list.innerHTML = '';

    if (data.items.length === 0) {
        list.innerHTML = '<p class="text-xs text-gray-500 text-center py-4">ไม่มีการแจ้งเตือน</p>';
        return;
    }

    data.items.forEach(item => {
        const row = document.createElement('div');
        row.className = `p-2.5 rounded-xl border ${item.is_read ? 'bg-[#151821] border-[#232734] opacity-60' : 'bg-[#1a1d26] border-[#2c3140]'}`;
        row.innerHTML = `
            <div class="flex gap-2">
                <i class="fa-solid ${item.type === 'rating_low' ? 'fa-triangle-exclamation text-red-400' : 'fa-store text-amber-400'} mt-0.5 text-xs"></i>
                <div>
                    <p class="text-[11px] text-gray-200 leading-snug">${escapeHtml(item.message)}</p>
                    <p class="text-[10px] text-gray-500 mt-1">${new Date(item.created_at).toLocaleString('th-TH')}</p>
                </div>
            </div>
        `;
        list.appendChild(row);
    });
}

async function fetchNotifications(): Promise<void> {
    if (!isAdmin) return;

    try {
        const response = await apiFetch('/notifications');
        if (response.status === 401) {
            clearSession();
            location.href = 'login.html';
            return;
        }
        if (!response.ok) return;
        const data = await response.json() as { items: NotificationItem[]; unread: number };
        renderNotifications(data);
    } catch (error) {
        console.error('Error fetching notifications:', error);
    }
}

export function toggleNotifications(): void {
    const panel = document.getElementById('notificationPanel');
    if (!panel) return;

    if (panel.classList.contains('hidden')) {
        panel.classList.remove('hidden');
        void fetchNotifications();
    } else {
        panel.classList.add('hidden');
    }
}

export async function markNotificationsRead(): Promise<void> {
    await apiFetch('/notifications/read-all', { method: 'POST' });
    await fetchNotifications();
}

export function syncSearch(value: string): void {
    const headerInput = document.getElementById('headerSearchInput') as HTMLInputElement | null;
    const mainInput = document.getElementById('mainSearchInput') as HTMLInputElement | null;

    if (headerInput) headerInput.value = value;
    if (mainInput) mainInput.value = value;

    filterRestaurants();
}

export function filterRestaurants(): void {
    const mainSearchInput = document.getElementById('mainSearchInput') as HTMLInputElement | null;
    const zoneFilter = document.getElementById('zoneFilter') as HTMLSelectElement | null;
    const crispFilter = document.getElementById('crispFilter') as HTMLSelectElement | null;
    const sortBy = document.getElementById('sortBy') as HTMLSelectElement | null;

    const query = (mainSearchInput?.value || '').toLowerCase().trim();
    const zone = zoneFilter?.value || 'ALL';
    const minCrisp = parseFloat(crispFilter?.value || '0');
    const sortVal = sortBy?.value || 'rating';

    let filtered = restaurants.filter(shop => {
        if (shop.isClosed && !isAdmin) return false;

        const matchesQuery = shop.name.toLowerCase().includes(query) || 
                             shop.address.toLowerCase().includes(query) || 
                             shop.zone.toLowerCase().includes(query) ||
                             shop.menu.toLowerCase().includes(query);

        const matchesZone = (zone === 'ALL') || shop.zone.includes(zone);
        const matchesCrisp = shop.crispness >= minCrisp;

        return matchesQuery && matchesZone && matchesCrisp;
    });

    filtered.sort((a, b) => {
        if (sortVal === 'rating') return b.rating - a.rating;
        if (sortVal === 'crispness') return b.crispness - a.crispness;
        if (sortVal === 'name') return a.name.localeCompare(b.name, 'th');
        return 0;
    });

    renderRestaurants(filtered);
}

export function resetFilters(): void {
    syncSearch('');
    const zoneFilter = document.getElementById('zoneFilter') as HTMLSelectElement | null;
    const crispFilter = document.getElementById('crispFilter') as HTMLSelectElement | null;
    const sortBy = document.getElementById('sortBy') as HTMLSelectElement | null;

    if (zoneFilter) zoneFilter.value = 'ALL';
    if (crispFilter) crispFilter.value = '0';
    if (sortBy) sortBy.value = 'rating';

    filterRestaurants();
}

export function openModal(id: string): void {
    document.getElementById(id)?.classList.remove('hidden');
}

export function closeModal(id: string): void {
    document.getElementById(id)?.classList.add('hidden');
}

export function openDrawer(id: string): void {
    document.getElementById(id)?.classList.remove('translate-x-full');
}

export function closeDrawer(id: string): void {
    document.getElementById(id)?.classList.add('translate-x-full');
}

export function scrollToGrid(): void {
    document.getElementById('mainGrid')?.scrollIntoView({ behavior: 'smooth' });
}

export function openQuickReview(): void {
    const shop = restaurants.find(r => !r.isClosed);
    if (shop) {
        openReviewModal(shop.id);
    }
}

export function openReviewModal(shopId: number): void {
    const reviewShopIdInput = document.getElementById('reviewShopId') as HTMLInputElement | null;
    const reviewShopTitle = document.getElementById('reviewShopTitle') as HTMLParagraphElement | null;
    const shop = restaurants.find(r => r.id === shopId);

    if (reviewShopIdInput) reviewShopIdInput.value = shopId.toString();
    if (reviewShopTitle) reviewShopTitle.innerText = `ร้าน: ${shop?.name ?? '-'}`;

    openModal('addReviewModal');
}

export async function submitReview(e: Event): Promise<void> {
    e.preventDefault();
    const shopIdInput = document.getElementById('reviewShopId') as HTMLInputElement | null;
    const ratingSelect = document.getElementById('reviewRating') as HTMLSelectElement | null;
    const crispSelect = document.getElementById('reviewCrisp') as HTMLSelectElement | null;
    const commentInput = document.getElementById('reviewComment') as HTMLTextAreaElement | null;

    if (!shopIdInput || !ratingSelect || !crispSelect || !commentInput) return;

    const payload = {
        restaurant_id: parseInt(shopIdInput.value),
        rating: parseFloat(ratingSelect.value),
        crisp: parseFloat(crispSelect.value),
        comment: commentInput.value
    };

    const res = await apiFetch('/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });

    if (res.ok) {
        alert('[201 Created] บันทึกรีวิวลงฐานข้อมูล PostgreSQL สำเร็จ!');
        closeModal('addReviewModal');
        commentInput.value = '';
        await fetchRestaurants();
    } else {
        const error = await res.json().catch(() => null);
        alert(error?.error || 'บันทึกรีวิวไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }
}

export async function submitNewShop(e: Event): Promise<void> {
    e.preventDefault();
    const nameInput = document.getElementById('newShopName') as HTMLInputElement | null;
    const zoneInput = document.getElementById('newShopZone') as HTMLInputElement | null;
    const addressInput = document.getElementById('newShopAddress') as HTMLInputElement | null;
    const ratingInput = document.getElementById('newShopRating') as HTMLInputElement | null;
    const fileInput = document.getElementById('newShopImageFile') as HTMLInputElement | null;

    if (!nameInput || !zoneInput || !addressInput) return;

    const menuItems = collectMenu('newShop');
    if (!menuItems) return;

    const formData = new FormData();
    formData.append('name', nameInput.value);
    formData.append('zone', zoneInput.value);
    formData.append('menu', JSON.stringify(menuItems));
    formData.append('address', addressInput.value);
    const mapUrlInput = document.getElementById('newShopMapUrl') as HTMLInputElement | null;
    if (mapUrlInput?.value.trim()) formData.append('mapUrl', mapUrlInput.value.trim());
    formData.append('rating', ratingInput?.value || '4.0');
    if (fileInput?.files && fileInput.files[0]) {
        formData.append('imageFile', fileInput.files[0]);
    }

    const res = await apiFetch('/restaurants', {
        method: 'POST',
        body: formData
    });

    if (res.ok) {
        alert(isAdmin
            ? `เพิ่มร้าน "${nameInput.value}" เรียบร้อยแล้ว!`
            : `ส่งคำขอเพิ่มร้าน "${nameInput.value}" แล้ว รอการอนุมัติจากแอดมิน`);
        closeModal('addShopModal');
        (e.target as HTMLFormElement | null)?.reset();
        menuDrafts.newShop = [];
        renderMenuDraft('newShop');
        await fetchRestaurants();
        if (isAdmin) await fetchPendingShops();
    } else {
        const error = await res.json().catch(() => null);
        alert(error?.error || 'เพิ่มร้านค้าไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }
}

export function openEditImageModal(shopId: number): void {
    const idInput = document.getElementById('editImageShopId') as HTMLInputElement | null;
    const titleEl = document.getElementById('editImageShopTitle') as HTMLParagraphElement | null;
    const fileInput = document.getElementById('editShopImageFile') as HTMLInputElement | null;
    const shop = restaurants.find(r => r.id === shopId);

    if (idInput) idInput.value = shopId.toString();
    if (titleEl) titleEl.innerText = `ร้าน: ${shop?.name ?? '-'}`;
    if (fileInput) fileInput.value = '';

    openModal('editImageModal');
}

export async function submitEditImage(e: Event): Promise<void> {
    e.preventDefault();
    const idInput = document.getElementById('editImageShopId') as HTMLInputElement | null;
    const fileInput = document.getElementById('editShopImageFile') as HTMLInputElement | null;

    if (!idInput) return;

    if (!fileInput?.files || !fileInput.files[0]) {
        alert('กรุณาเลือกไฟล์รูปภาพก่อนบันทึก');
        return;
    }

    const formData = new FormData();
    formData.append('imageFile', fileInput.files[0]);

    const res = await apiFetch(`/restaurants/${idInput.value}/image`, {
        method: 'PUT',
        body: formData
    });

    if (res.ok) {
        alert('อัปเดตรูปภาพร้านค้าลงฐานข้อมูลเรียบร้อยแล้ว!');
        closeModal('editImageModal');
        await fetchRestaurants();
    } else {
        const error = await res.json().catch(() => null);
        alert(error?.error || 'อัปโหลดรูปภาพไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }
}

export function openEditMenu(shopId: number): void {
    const shop = restaurants.find(r => r.id === shopId);
    if (!shop) return;

    const idInput = document.getElementById('editMenuShopId') as HTMLInputElement | null;
    const titleEl = document.getElementById('editMenuShopTitle') as HTMLParagraphElement | null;
    const menuInput = document.getElementById('editMenuInput') as HTMLInputElement | null;

    if (idInput) idInput.value = shopId.toString();
    if (titleEl) titleEl.innerText = `ร้าน: ${shop.name}`;
    if (menuInput) menuInput.value = '';

    menuDrafts.editMenu = parseMenu(shop.menu);
    renderMenuDraft('editMenu');
    openModal('editMenuModal');
}

export async function submitEditMenu(e: Event): Promise<void> {
    e.preventDefault();

    const idInput = document.getElementById('editMenuShopId') as HTMLInputElement | null;
    if (!idInput) return;

    const id = Number(idInput.value);
    if (!Number.isInteger(id)) return;

    const menu = collectMenu('editMenu');
    if (!menu) return;

    const res = await apiFetch(`/restaurants/${id}/menu`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ menu })
    });

    if (res.ok) {
        closeModal('editMenuModal');
        await fetchRestaurants();
    } else {
        const error = await res.json().catch(() => null);
        alert(error?.error || 'บันทึกเมนูแนะนำไม่สำเร็จ');
    }
}

export async function adminDeleteShop(id: number): Promise<void> {
    const shop = restaurants.find(r => r.id === id);
    if (!confirm(`คุณต้องการลบร้าน "${shop?.name ?? id}" ใช่หรือไม่?\n(รีวิวทั้งหมดของร้านนี้จะถูกลบด้วย และไม่สามารถกู้คืนได้)`)) return;

    const res = await apiFetch(`/restaurants/${id}`, { method: 'DELETE' });
    if (res.ok) {
        await fetchRestaurants();
        return;
    }

    const error = await res.json().catch(() => null);
    alert(error?.error || 'ลบร้านไม่สำเร็จ');
}

export async function approveShop(id: number): Promise<void> {
    const res = await apiFetch(`/restaurants/${id}/approve`, { method: 'POST' });
    if (!res.ok) {
        const error = await res.json().catch(() => null);
        alert(error?.error || 'อนุมัติไม่สำเร็จ');
        return;
    }
    await Promise.all([fetchRestaurants(), fetchPendingShops(), fetchNotifications()]);
}

export async function rejectShop(id: number): Promise<void> {
    if (!confirm('ต้องการปฏิเสธคำขอเพิ่มร้านนี้ใช่หรือไม่?')) return;

    const res = await apiFetch(`/restaurants/${id}/reject`, { method: 'POST' });
    if (!res.ok) {
        const error = await res.json().catch(() => null);
        alert(error?.error || 'ปฏิเสธไม่สำเร็จ');
        return;
    }
    await Promise.all([fetchPendingShops(), fetchNotifications()]);
}

export function logoutUser(): void {
    void logout();
}

function updateUserUI(user: AuthUser): void {
    const nameEl = document.getElementById('profileName');
    if (nameEl) nameEl.textContent = user.username;

    const roleEl = document.getElementById('profileRole');
    if (roleEl) roleEl.textContent = user.role === 'admin' ? 'ผู้ดูแลระบบ (Admin)' : 'สมาชิกทั่วไป';

    const avatarEl = document.getElementById('profileAvatar');
    if (avatarEl) avatarEl.textContent = user.username.slice(0, 2).toUpperCase();

    const headerName = document.getElementById('headerUsername');
    if (headerName) {
        headerName.textContent = user.username;
        headerName.classList.remove('hidden');
    }

    const reviewerDisplay = document.getElementById('reviewerDisplay');
    if (reviewerDisplay) reviewerDisplay.textContent = user.username;

    const addShopNote = document.getElementById('addShopNote');
    if (addShopNote) {
        addShopNote.textContent = isAdmin
            ? 'เพิ่มร้านได้ทันที ไม่ต้องรออนุมัติ'
            : 'ร้านที่เสนอจะต้องรอการอนุมัติจากแอดมินก่อนแสดงบนหน้าเว็บ';
    }

    const notificationBtn = document.getElementById('notificationBtn');
    if (notificationBtn) {
        notificationBtn.classList.toggle('hidden', !isAdmin);
        notificationBtn.classList.toggle('flex', isAdmin);
    }
}

declare global {
    interface Window {
        syncSearch: typeof syncSearch;
        filterRestaurants: typeof filterRestaurants;
        resetFilters: typeof resetFilters;
        openModal: typeof openModal;
        closeModal: typeof closeModal;
        openDrawer: typeof openDrawer;
        closeDrawer: typeof closeDrawer;
        scrollToGrid: typeof scrollToGrid;
        openQuickReview: typeof openQuickReview;
        openReviewModal: typeof openReviewModal;
        submitReview: typeof submitReview;
        submitNewShop: typeof submitNewShop;
        openEditImageModal: typeof openEditImageModal;
        submitEditImage: typeof submitEditImage;
        openEditMenu: typeof openEditMenu;
        addMenuItem: typeof addMenuItem;
        removeMenuItem: typeof removeMenuItem;
        editMenuItem: typeof editMenuItem;
        menuInputKeydown: typeof menuInputKeydown;
        submitEditMenu: typeof submitEditMenu;
        adminDeleteShop: typeof adminDeleteShop;
        approveShop: typeof approveShop;
        rejectShop: typeof rejectShop;
        logoutUser: typeof logoutUser;
        toggleNotifications: typeof toggleNotifications;
        markNotificationsRead: typeof markNotificationsRead;
    }
}

window.syncSearch = syncSearch;
window.filterRestaurants = filterRestaurants;
window.resetFilters = resetFilters;
window.openModal = openModal;
window.closeModal = closeModal;
window.openDrawer = openDrawer;
window.closeDrawer = closeDrawer;
window.scrollToGrid = scrollToGrid;
window.openQuickReview = openQuickReview;
window.openReviewModal = openReviewModal;
window.submitReview = submitReview;
window.submitNewShop = submitNewShop;
window.openEditImageModal = openEditImageModal;
window.submitEditImage = submitEditImage;
window.openEditMenu = openEditMenu;
window.addMenuItem = addMenuItem;
window.removeMenuItem = removeMenuItem;
window.editMenuItem = editMenuItem;
window.menuInputKeydown = menuInputKeydown;
window.submitEditMenu = submitEditMenu;
window.adminDeleteShop = adminDeleteShop;
window.approveShop = approveShop;
window.rejectShop = rejectShop;
window.logoutUser = logoutUser;
window.toggleNotifications = toggleNotifications;
window.markNotificationsRead = markNotificationsRead;

window.addEventListener('DOMContentLoaded', async () => {
    const user = await requireSession();
    if (!user) return;

    isAdmin = user.role === 'admin';
    updateUserUI(user);
    renderMenuDraft('newShop');

    await fetchRestaurants();
    if (isAdmin) {
        await Promise.all([fetchPendingShops(), fetchNotifications()]);
        window.setInterval(() => {
            void fetchPendingShops();
            void fetchNotifications();
        }, 30000);
    }
});

document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    if (!target.closest('#notificationPanel') && !target.closest('#notificationBtn')) {
        document.getElementById('notificationPanel')?.classList.add('hidden');
    }
});

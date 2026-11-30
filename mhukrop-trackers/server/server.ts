import express, { NextFunction, Request, Response } from 'express';
import { Pool } from 'pg';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

try {
    process.loadEnvFile();
} catch {
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin1234';

app.use(cors());
app.use(express.json());

const uploadDir = path.join(process.cwd(), 'server', 'uploads');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}
app.use('/uploads', express.static(uploadDir));

const pool = new Pool({
    user: process.env.PGUSER || 'postgres',
    host: process.env.PGHOST || 'localhost',
    database: process.env.PGDATABASE || 'mhukrop_db',
    port: Number(process.env.PGPORT) || 5432,
    ...(process.env.PGPASSWORD ? { password: process.env.PGPASSWORD } : {}),
});

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;

const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadDir),
    filename: (_req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + path.extname(file.originalname).toLowerCase());
    }
});
const upload = multer({
    storage,
    limits: { fileSize: MAX_IMAGE_SIZE },
    fileFilter: (_req, file, cb) => {
        if (!file.mimetype.startsWith('image/')) {
            const error = new Error('อนุญาตเฉพาะไฟล์รูปภาพเท่านั้น') as Error & { status?: number };
            error.status = 400;
            cb(error);
            return;
        }
        cb(null, true);
    }
});

interface AuthUser {
    id: number;
    username: string;
    role: 'admin' | 'user';
}

declare global {
    namespace Express {
        interface Request {
            user?: AuthUser;
        }
    }
}

function requiredText(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
}

function toNumber(value: unknown): number | null {
    const num = typeof value === 'number' ? value : parseFloat(String(value));
    return Number.isFinite(num) ? num : null;
}

const MENU_SEPARATOR = ' / ';
const MAX_MENU_ITEMS = 10;
const MAX_MENU_ITEM_LENGTH = 100;

// รับเมนูแนะนำได้ทั้งแบบ array (JSON) หรือข้อความคั่นด้วย "/" แล้วรวมเป็นข้อความเดียวเก็บในคอลัมน์ menu
function normalizeMenu(value: unknown): { menu: string | null; error?: string } {
    let items: unknown[] = [];
    if (Array.isArray(value)) {
        items = value;
    } else if (typeof value === 'string') {
        const trimmed = value.trim();
        let parsed: unknown = null;
        if (trimmed.startsWith('[')) {
            try {
                parsed = JSON.parse(trimmed);
            } catch {
                parsed = null;
            }
        }
        items = Array.isArray(parsed) ? parsed : trimmed.split(/\s*\/\s*|\n/);
    }

    const cleaned = [...new Set(
        items
            .filter((item): item is string => typeof item === 'string')
            .map(item => item.trim())
            .filter(item => item.length > 0)
    )];

    if (cleaned.length === 0) return { menu: null, error: 'กรุณาเพิ่มเมนูแนะนำอย่างน้อย 1 เมนู' };
    if (cleaned.length > MAX_MENU_ITEMS) return { menu: null, error: `เมนูแนะนำเพิ่มได้สูงสุด ${MAX_MENU_ITEMS} เมนู` };
    if (cleaned.some(item => item.length > MAX_MENU_ITEM_LENGTH)) {
        return { menu: null, error: `ชื่อเมนูแต่ละรายการต้องไม่เกิน ${MAX_MENU_ITEM_LENGTH} ตัวอักษร` };
    }
    return { menu: cleaned.join(MENU_SEPARATOR) };
}

// ลิงก์ Google Maps (ไม่บังคับ) ต้องเป็น http/https และเป็นโดเมนของ Google Maps
function normalizeMapUrl(value: unknown): { mapUrl: string | null; error?: string } {
    const text = requiredText(value);
    if (!text) return { mapUrl: null };

    const invalid = { mapUrl: null, error: 'ลิงก์ Google Maps ไม่ถูกต้อง (ตัวอย่าง: https://maps.app.goo.gl/...)' };
    let url: URL;
    try {
        url = new URL(text);
    } catch {
        return invalid;
    }

    if (url.protocol !== 'https:' && url.protocol !== 'http:') return invalid;

    const host = url.hostname.toLowerCase();
    const isGoogleHost = /^(www\.|maps\.)?google\.[a-z.]+$/.test(host);
    const isMapsLink =
        host === 'maps.app.goo.gl' ||
        (host === 'goo.gl' && url.pathname.startsWith('/maps')) ||
        (isGoogleHost && (host.startsWith('maps.') || url.pathname.startsWith('/maps')));

    if (!isMapsLink || text.length > 2000) return invalid;
    return { mapUrl: url.toString() };
}

function hashPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
    const [salt, hash] = stored.split(':');
    if (!salt || !hash) return false;
    const candidate = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

function bearerToken(req: Request): string {
    const header = req.headers.authorization || '';
    return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

async function createSession(userId: number): Promise<string> {
    const token = crypto.randomBytes(32).toString('hex');
    await pool.query(
        "INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '7 days')",
        [token, userId]
    );
    return token;
}

async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
        const token = bearerToken(req);
        if (!token) {
            res.status(401).json({ error: 'กรุณาเข้าสู่ระบบ' });
            return;
        }

        const result = await pool.query(
            `SELECT u.id, u.username, u.role
             FROM sessions s
             JOIN users u ON u.id = s.user_id
             WHERE s.token = $1 AND s.expires_at > NOW()`,
            [token]
        );

        if (result.rows.length === 0) {
            res.status(401).json({ error: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' });
            return;
        }

        req.user = result.rows[0] as AuthUser;
        next();
    } catch (err) {
        next(err);
    }
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
    if (req.user?.role !== 'admin') {
        res.status(403).json({ error: 'ต้องเป็นผู้ดูแลระบบเท่านั้น' });
        return;
    }
    next();
}

function uploadedImageUrl(req: Request, filename: string): string {
    const host = req.get('host') || `localhost:${PORT}`;
    return `${req.protocol}://${host}/uploads/${filename}`;
}

function removeUploadedImage(imageUrl: unknown): void {
    if (typeof imageUrl !== 'string') return;
    const marker = '/uploads/';
    const index = imageUrl.indexOf(marker);
    if (index === -1) return;

    const filename = path.basename(imageUrl.slice(index + marker.length));
    if (!filename) return;

    fs.promises.unlink(path.join(uploadDir, filename)).catch(() => {});
}

async function notifyAdmins(type: string, message: string, restaurantId: number | null): Promise<void> {
    await pool.query(
        `INSERT INTO notifications (user_id, type, message, restaurant_id)
         SELECT id, $1, $2, $3 FROM users WHERE role = 'admin'`,
        [type, message, restaurantId]
    );
}

app.post('/api/v1/auth/register', async (req: Request, res: Response) => {
    try {
        const username = requiredText(req.body?.username);
        const password = typeof req.body?.password === 'string' ? req.body.password : '';

        if (!username || !/^\S{3,30}$/.test(username)) {
            return res.status(400).json({ error: 'ชื่อผู้ใช้ต้องมี 3-30 ตัวอักษร และห้ามมีช่องว่าง' });
        }
        if (password.length < 6 || password.length > 100) {
            return res.status(400).json({ error: 'รหัสผ่านต้องมี 6-100 ตัวอักษร' });
        }

        const result = await pool.query(
            `INSERT INTO users (username, password_hash, role)
             VALUES ($1, $2, 'user')
             RETURNING id, username, role`,
            [username, hashPassword(password)]
        );

        const user = result.rows[0] as AuthUser;
        const token = await createSession(user.id);
        res.status(201).json({ token, user });
    } catch (err) {
        if ((err as { code?: string }).code === '23505') {
            return res.status(409).json({ error: 'ชื่อผู้ใช้นี้ถูกใช้งานแล้ว' });
        }
        console.error(err);
        res.status(500).json({ error: 'สมัครสมาชิกไม่สำเร็จ' });
    }
});

app.post('/api/v1/auth/login', async (req: Request, res: Response) => {
    try {
        const username = requiredText(req.body?.username);
        const password = typeof req.body?.password === 'string' ? req.body.password : '';

        if (!username || !password) {
            return res.status(400).json({ error: 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน' });
        }

        const result = await pool.query(
            'SELECT id, username, password_hash, role FROM users WHERE username = $1',
            [username]
        );
        const row = result.rows[0];

        if (!row || !verifyPassword(password, row.password_hash)) {
            return res.status(401).json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
        }

        await pool.query('DELETE FROM sessions WHERE expires_at < NOW()');
        const user: AuthUser = { id: row.id, username: row.username, role: row.role };
        const token = await createSession(user.id);
        res.json({ token, user });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'เข้าสู่ระบบไม่สำเร็จ' });
    }
});

app.get('/api/v1/auth/me', requireAuth, (req: Request, res: Response) => {
    res.json(req.user);
});

app.post('/api/v1/auth/logout', requireAuth, async (req: Request, res: Response) => {
    try {
        await pool.query('DELETE FROM sessions WHERE token = $1', [bearerToken(req)]);
        res.json({ message: 'Logged out' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'ออกจากระบบไม่สำเร็จ' });
    }
});

// 1. GET: ดึงข้อมูลร้านค้าที่อนุมัติแล้วพร้อมรีวิว
app.get('/api/v1/restaurants', requireAuth, async (_req: Request, res: Response) => {
    try {
        const shopRes = await pool.query("SELECT * FROM restaurants WHERE status = 'approved' AND is_closed = FALSE ORDER BY rating DESC, id ASC");
        const revRes = await pool.query('SELECT * FROM reviews ORDER BY created_at DESC');

        const data = shopRes.rows.map(shop => ({
            ...shop,
            rating: parseFloat(shop.rating),
            crispness: parseFloat(shop.crispness),
            isClosed: shop.is_closed,
            mapUrl: shop.map_url ?? null,
            reviews: revRes.rows
                .filter(r => r.restaurant_id === shop.id)
                .map(r => ({
                    reviewer: r.reviewer,
                    rating: parseFloat(r.rating),
                    crisp: parseFloat(r.crisp),
                    comment: r.comment
                }))
        }));

        res.json(data);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Database query failed' });
    }
});

app.get('/api/v1/restaurants/pending', requireAuth, requireAdmin, async (_req: Request, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT r.*, u.username AS proposed_by
             FROM restaurants r
             LEFT JOIN users u ON u.id = r.created_by
             WHERE r.status = 'pending'
             ORDER BY r.created_at ASC`
        );

        res.json(result.rows.map(shop => ({
            ...shop,
            rating: parseFloat(shop.rating),
            crispness: parseFloat(shop.crispness),
            isClosed: shop.is_closed,
            mapUrl: shop.map_url ?? null
        })));
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Database query failed' });
    }
});

// 2. POST: เพิ่มร้านค้าใหม่ (admin = อนุมัติทันที, user = รออนุมัติ)
app.post('/api/v1/restaurants', requireAuth, upload.single('imageFile'), async (req: Request, res: Response) => {
    try {
        const body = req.body ?? {};
        const name = requiredText(body.name);
        const zone = requiredText(body.zone);
        const address = requiredText(body.address);

        if (!name || !zone || !address) {
            return res.status(400).json({ error: 'กรุณากรอกชื่อร้าน ย่าน และที่อยู่ให้ครบถ้วน' });
        }

        const { menu, error: menuError } = normalizeMenu(body.menu);
        if (!menu) {
            return res.status(400).json({ error: menuError });
        }

        const { mapUrl, error: mapUrlError } = normalizeMapUrl(body.mapUrl);
        if (mapUrlError) {
            return res.status(400).json({ error: mapUrlError });
        }

        const ratingValue = toNumber(body.rating);
        const initialRating = ratingValue === null ? 4.0 : ratingValue;
        if (initialRating < 1 || initialRating > 5) {
            return res.status(400).json({ error: 'ดาวเริ่มต้นต้องอยู่ระหว่าง 1-5' });
        }

        const isAdminUser = req.user?.role === 'admin';
        const status = isAdminUser ? 'approved' : 'pending';
        const badge = isAdminUser ? 'ร้านแจ้งเพิ่มใหม่' : 'รอตรวจสอบ';

        let finalImage = 'https://images.unsplash.com/photo-1544025162-d76694265947?q=80&w=600&auto=format&fit=crop';

        if (req.file) {
            finalImage = uploadedImageUrl(req, req.file.filename);
        } else {
            const imageUrl = requiredText(body.imageUrl);
            if (imageUrl) finalImage = imageUrl;
        }

        const result = await pool.query(
            `INSERT INTO restaurants (name, zone, address, menu, image, badge, rating, crispness, status, created_by, map_url)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
            [name, zone, address, menu, finalImage, badge, initialRating, initialRating, status, req.user?.id ?? null, mapUrl]
        );

        if (!isAdminUser) {
            await notifyAdmins(
                'shop_pending',
                `${req.user!.username} เสนอเพิ่มร้าน "${name}" (ดาวเริ่มต้น ${initialRating.toFixed(1)}) รอการอนุมัติ`,
                result.rows[0].id
            );
        }

        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to create restaurant' });
    }
});

// 3. PUT: แก้ไขรูปภาพร้านค้า (admin เท่านั้น)
app.put('/api/v1/restaurants/:id/image', requireAuth, requireAdmin, upload.single('imageFile'), async (req: Request, res: Response) => {
    try {
        const id = toNumber(req.params.id);
        if (id === null || !Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'รหัสร้านค้าไม่ถูกต้อง' });
        }

        const body = req.body ?? {};
        let finalImage = '';

        if (req.file) {
            finalImage = uploadedImageUrl(req, req.file.filename);
        } else {
            const imageUrl = requiredText(body.imageUrl);
            if (imageUrl) finalImage = imageUrl;
        }

        if (!finalImage) {
            return res.status(400).json({ error: 'กรุณาเลือกไฟล์รูปภาพหรือระบุ URL' });
        }

        const result = await pool.query(
            'UPDATE restaurants SET image = $1 WHERE id = $2 RETURNING *',
            [finalImage, id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'ไม่พบร้านค้าที่ต้องการแก้ไข' });
        }

        res.json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to update image' });
    }
});

// 4. PUT: แก้ไขเมนูแนะนำ (admin เท่านั้น)
app.put('/api/v1/restaurants/:id/menu', requireAuth, requireAdmin, async (req: Request, res: Response) => {
    try {
        const id = toNumber(req.params.id);
        if (id === null || !Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'รหัสร้านค้าไม่ถูกต้อง' });
        }

        const { menu, error: menuError } = normalizeMenu(req.body?.menu);
        if (!menu) {
            return res.status(400).json({ error: menuError });
        }

        const result = await pool.query(
            'UPDATE restaurants SET menu = $1 WHERE id = $2 RETURNING *',
            [menu, id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'ไม่พบร้านค้าที่ต้องการแก้ไข' });
        }

        res.json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to update menu' });
    }
});

// 5. POST: อนุมัติหรือปฏิเสธร้านที่ผู้ใช้เสนอ (admin เท่านั้น)
app.post('/api/v1/restaurants/:id/approve', requireAuth, requireAdmin, async (req: Request, res: Response) => {
    try {
        const id = toNumber(req.params.id);
        if (id === null || !Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'รหัสร้านค้าไม่ถูกต้อง' });
        }

        const result = await pool.query(
            `UPDATE restaurants SET status = 'approved', badge = 'ร้านที่ได้รับการอนุมัติ'
             WHERE id = $1 AND status = 'pending' RETURNING *`,
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'ไม่พบคำขอที่รออนุมัติ' });
        }

        await pool.query(
            "UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND restaurant_id = $2 AND type = 'shop_pending'",
            [req.user!.id, id]
        );

        res.json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to approve restaurant' });
    }
});

app.post('/api/v1/restaurants/:id/reject', requireAuth, requireAdmin, async (req: Request, res: Response) => {
    try {
        const id = toNumber(req.params.id);
        if (id === null || !Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'รหัสร้านค้าไม่ถูกต้อง' });
        }

        const result = await pool.query(
            `UPDATE restaurants SET status = 'rejected', badge = 'ถูกปฏิเสธ'
             WHERE id = $1 AND status = 'pending' RETURNING *`,
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'ไม่พบคำขอที่รออนุมัติ' });
        }

        await pool.query(
            "UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND restaurant_id = $2 AND type = 'shop_pending'",
            [req.user!.id, id]
        );

        res.json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to reject restaurant' });
    }
});

// 5. POST: เพิ่มรีวิวใหม่และอัปเดตคะแนนเฉลี่ยใน PostgreSQL
app.post('/api/v1/reviews', requireAuth, async (req: Request, res: Response) => {
    try {
        const body = req.body ?? {};
        const restaurantId = toNumber(body.restaurant_id);
        const rating = toNumber(body.rating);
        const crisp = toNumber(body.crisp);
        const comment = requiredText(body.comment);

        if (
            restaurantId === null || !Number.isInteger(restaurantId) ||
            !comment ||
            rating === null || rating < 1 || rating > 5 ||
            crisp === null || crisp < 1 || crisp > 5
        ) {
            return res.status(400).json({ error: 'ข้อมูลรีวิวไม่ถูกต้อง' });
        }

        const shopRes = await pool.query(
            "SELECT id, name, rating FROM restaurants WHERE id = $1 AND status = 'approved'",
            [restaurantId]
        );
        if (shopRes.rows.length === 0) {
            return res.status(404).json({ error: 'ไม่พบร้านค้าที่ต้องการรีวิว' });
        }

        await pool.query(
            'INSERT INTO reviews (restaurant_id, reviewer, rating, crisp, comment) VALUES ($1, $2, $3, $4, $5)',
            [restaurantId, req.user!.username, rating, crisp, comment]
        );

        const avgRes = await pool.query(
            'SELECT AVG(rating) as avg_rating, AVG(crisp) as avg_crisp FROM reviews WHERE restaurant_id = $1',
            [restaurantId]
        );

        const avgRating = avgRes.rows[0].avg_rating;
        const avgCrisp = avgRes.rows[0].avg_crisp;

        if (avgRating !== null && avgCrisp !== null) {
            const newRating = Number(parseFloat(avgRating).toFixed(1));
            const newCrisp = Number(parseFloat(avgCrisp).toFixed(1));

            await pool.query(
                'UPDATE restaurants SET rating = $1, crispness = $2 WHERE id = $3',
                [newRating, newCrisp, restaurantId]
            );

            if (newRating < 3.5) {
                const existing = await pool.query(
                    "SELECT 1 FROM notifications WHERE type = 'rating_low' AND restaurant_id = $1 AND is_read = FALSE LIMIT 1",
                    [restaurantId]
                );

                if (existing.rows.length === 0) {
                    await notifyAdmins(
                        'rating_low',
                        `ร้าน "${shopRes.rows[0].name}" มีคะแนนรีวิวเฉลี่ย ${newRating.toFixed(1)} ต่ำกว่าเกณฑ์ 3.5`,
                        restaurantId
                    );
                }
            }
        }

        res.status(201).json({ message: 'Review saved' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to save review' });
    }
});

// 6. DELETE: admin ลบร้านออกจากระบบ
app.delete('/api/v1/restaurants/:id', requireAuth, requireAdmin, async (req: Request, res: Response) => {
    try {
        const id = toNumber(req.params.id);
        if (id === null || !Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'รหัสร้านค้าไม่ถูกต้อง' });
        }

        // ลบจริงออกจากฐานข้อมูล (reviews/notifications ถูกลบตามด้วย ON DELETE CASCADE)
        const result = await pool.query('DELETE FROM restaurants WHERE id = $1 RETURNING id, image', [id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'ไม่พบร้านค้าที่ต้องการลบ' });
        }

        removeUploadedImage(result.rows[0].image);
        res.json({ message: 'Restaurant deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to delete restaurant' });
    }
});

app.get('/api/v1/notifications', requireAuth, requireAdmin, async (req: Request, res: Response) => {
    try {
        const items = await pool.query(
            `SELECT id, type, message, restaurant_id, is_read, created_at
             FROM notifications
             WHERE user_id = $1
             ORDER BY created_at DESC
             LIMIT 20`,
            [req.user!.id]
        );
        const unread = await pool.query(
            'SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND is_read = FALSE',
            [req.user!.id]
        );

        res.json({ items: items.rows, unread: unread.rows[0].count });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to load notifications' });
    }
});

app.post('/api/v1/notifications/read-all', requireAuth, requireAdmin, async (req: Request, res: Response) => {
    try {
        await pool.query(
            'UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND is_read = FALSE',
            [req.user!.id]
        );
        res.json({ message: 'Notifications marked as read' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to update notifications' });
    }
});

app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
        const message = err.code === 'LIMIT_FILE_SIZE'
            ? 'ไฟล์รูปภาพต้องมีขนาดไม่เกิน 5 MB'
            : err.message;
        return res.status(400).json({ error: message });
    }

    console.error(err);
    res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

// เพิ่มคอลัมน์ใหม่ให้ฐานข้อมูลเดิมอัตโนมัติ (ไม่กระทบข้อมูลที่มีอยู่)
async function ensureSchema(): Promise<void> {
    await pool.query('ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS map_url TEXT');
}

async function ensureAdminUser(): Promise<void> {
    const existing = await pool.query('SELECT id FROM users WHERE username = $1', [ADMIN_USERNAME]);
    if (existing.rows.length === 0) {
        await pool.query(
            "INSERT INTO users (username, password_hash, role) VALUES ($1, $2, 'admin')",
            [ADMIN_USERNAME, hashPassword(ADMIN_PASSWORD)]
        );
        console.log(`Admin account created: ${ADMIN_USERNAME}`);
    }
}

app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
    pool.query('SELECT 1')
        .then(() => {
            console.log('PostgreSQL connected');
            return ensureSchema().then(ensureAdminUser);
        })
        .catch((err: Error) => console.error('PostgreSQL connection failed:', err.message));
});

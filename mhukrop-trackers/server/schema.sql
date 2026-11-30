CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role VARCHAR(10) NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS restaurants (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    zone TEXT NOT NULL,
    address TEXT NOT NULL,
    menu TEXT NOT NULL,
    image TEXT NOT NULL DEFAULT 'https://images.unsplash.com/photo-1544025162-d76694265947?q=80&w=600&auto=format&fit=crop',
    badge TEXT,
    rating NUMERIC(2, 1) NOT NULL DEFAULT 0,
    crispness NUMERIC(2, 1) NOT NULL DEFAULT 0,
    is_closed BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(10) NOT NULL DEFAULT 'approved',
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reviews (
    id SERIAL PRIMARY KEY,
    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    reviewer TEXT NOT NULL,
    rating NUMERIC(2, 1) NOT NULL CHECK (rating BETWEEN 1 AND 5),
    crisp NUMERIC(2, 1) NOT NULL CHECK (crisp BETWEEN 1 AND 5),
    comment TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS status VARCHAR(10) NOT NULL DEFAULT 'approved';
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS map_url TEXT;

CREATE TABLE IF NOT EXISTS notifications (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type VARCHAR(30) NOT NULL,
    message TEXT NOT NULL,
    restaurant_id INTEGER REFERENCES restaurants(id) ON DELETE CASCADE,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reviews_restaurant_id ON reviews (restaurant_id);
CREATE INDEX IF NOT EXISTS idx_restaurants_status ON restaurants (status);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications (user_id, is_read);

INSERT INTO restaurants (id, name, zone, address, menu, image, badge, rating, crispness, is_closed) VALUES
(1, 'ก๋วยจั๊บมิสเตอร์โจ', 'ถนนจันทน์', '46 ซอยจันทน์ 44 แขวงวัดพระยาไกร เขตบางคอแหลม กรุงเทพฯ', 'ก๋วยจั๊บหมูกรอบ / หมูกรอบเปล่าจิ้มซีอิ๊วดำ', 'https://images.unsplash.com/photo-1544025162-d76694265947?q=80&w=600&auto=format&fit=crop', 'Michelin Bib Gourmand', 4.8, 4.9, FALSE),
(2, 'ข้าวหมูแดงหมูกรอบนายไซ', 'ประชาชื่น', 'ถนนประชาชื่น (ระหว่างซอย 33 และ 34) เขตบางซื่อ กรุงเทพฯ', 'ชุดข้าวหมูกรอบคลาสสิก / ต้มมะระ / ต้มยำขาหมู', 'https://images.unsplash.com/photo-1504674900247-0877df9cc836?q=80&w=600&auto=format&fit=crop', 'ตำนานประชาชื่น', 4.6, 4.8, FALSE),
(3, 'ธานี ข้าวหมูแดง หมูกรอบ', 'พญาไท', 'ใกล้พหลโยธินซอย 5 (ซอยราชครู) แขวงสามเสนใน เขตพญาไท กรุงเทพฯ', 'ข้าวหมูกรอบธานี / หมูกรอบพริกเกลือจัดจ้าน', 'https://images.unsplash.com/photo-1512058564366-18510be2db19?q=80&w=600&auto=format&fit=crop', 'เจ้าดังย่านอารีย์', 4.5, 4.7, FALSE),
(4, 'ข้าวหมูแดงสีมรกต', 'ตลาดน้อย', '80-82 ซอยสุกร 1 ถนนมิตรภาพไทย-จีน ตลาดน้อย สัมพันธวงศ์ กรุงเทพฯ', 'ข้าวหมูกรอบกุนเชียงไข่ยางมะตอย', 'https://images.unsplash.com/photo-1559847844-5315695dadae?q=80&w=600&auto=format&fit=crop', 'ตำนานซอยสุกร', 4.6, 4.6, FALSE),
(5, 'เจ๊โอว จุฬา (หมูกรอบเจ๊โอว)', 'ปทุมวัน', '113 ซอยจรัสเมือง แขวงรองเมือง เขตปทุมวัน กรุงเทพฯ', 'ยำหมูกรอบทรงเครื่อง / มาม่าเจ๊โอวหมูกรอบ', 'https://images.unsplash.com/photo-1569058242253-92a9c755a0ec?q=80&w=600&auto=format&fit=crop', 'Michelin Bib Gourmand', 4.7, 4.8, FALSE),
(6, 'Ah Yat Abalone Forum', 'เจริญกรุง', 'ชั้น 2 โรงแรม Ramada Plaza Menam Riverside ถนนเจริญกรุง กรุงเทพฯ', 'หมูกรอบกวางตุ้งดั้งเดิม / หมูกรอบมงคล', 'https://images.unsplash.com/photo-1414235077428-338989a2e8c0?q=80&w=600&auto=format&fit=crop', 'Cantonese Fine Dining', 4.7, 4.9, FALSE)
ON CONFLICT (id) DO NOTHING;

INSERT INTO reviews (restaurant_id, reviewer, rating, crisp, comment)
SELECT v.restaurant_id, v.reviewer, v.rating, v.crisp, v.comment
FROM (VALUES
    (1, 'สายกินถิ่นเจริญกรุง', 5.0, 5.0, 'หนังกรอบเสียงดังสนั่นหู เนื้อนุ่มกำลังดี น้ำซุปเผ็ดพริกไทยเข้ากันที่สุด!'),
    (2, 'กะเพราหมูกรอบ lover', 4.5, 5.0, 'หนังกรอบฟูกำลังดี มันไม่เยอะเกินไป น้ำราดเข้มข้นกลมกล่อม'),
    (3, 'AreeEater', 4.5, 4.5, 'หมูกรอบชิ้นหนาสมราคา ย่างมาหนังกรอบเคี้ยวเพลินมาก'),
    (4, 'หมูกรอบสายหวาน', 4.6, 4.5, 'น้ำราดหอมหวานเค็มลงตัว หมูกรอบย่างเตาถ่านหนังกรอบฟูมาก'),
    (5, 'MidnightSnack', 5.0, 4.8, 'ยำหมูกรอบคือที่สุด! หนังกรอบสู้ฟัน นานแค่ไหนก็ยังยอมต่อคิว'),
    (6, 'GourmetChef', 4.8, 5.0, 'หมูกรอบสไตล์กวางตุ้ง หนังบางกรอบสลับชั้นเนื้อนุ่มละมุน')
) AS v(restaurant_id, reviewer, rating, crisp, comment)
WHERE NOT EXISTS (SELECT 1 FROM reviews);

SELECT setval(pg_get_serial_sequence('restaurants', 'id'), COALESCE((SELECT MAX(id) FROM restaurants), 1));
SELECT setval(pg_get_serial_sequence('reviews', 'id'), COALESCE((SELECT MAX(id) FROM reviews), 1));

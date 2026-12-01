# รายงานสรุปผลการทดลอง — Docker Counter Lab

- ชื่อ–นามสกุล: Chanitchai
- รหัสนักศึกษา: 68111267
- วิชา: CE306 · Computer Engineering
- วันที่ทำการทดลอง: 1 ธันวาคม 2026
- สภาพแวดล้อม: Windows + WSL2 (Ubuntu 26.04 LTS), Docker Engine 29.1.3, Docker Compose v2.40.3
- โฟลเดอร์โปรเจกต์: `docker-counter-lab`

## 1. ภาพรวมของระบบ

เว็บแอปพลิเคชันนับจำนวนครั้งที่เข้าใช้งาน (Python + Redis) ทำงานด้วย Docker Compose 2 service:

| ส่วน | รายละเอียด |
|---|---|
| Browser / curl (Host) | เรียก `127.0.0.1:8080` (กลุ่ม A) และ `127.0.0.1:8081` (กลุ่ม B) |
| Service `web` | ฟังพอร์ต `8000` ภายใน Container, ต่อ Redis ผ่านชื่อ Service `redis` |
| Service `redis` | ฟังพอร์ต `6379` เฉพาะในเครือข่าย Compose (ไม่เปิดออก Host) |
| Named Volume | `counter-data` แมปเข้า `/data` ของ Redis (เปิด AOF) |

เส้นทางการเชื่อมต่อ: `host:8080 → web:8000 → redis:6379` โดย `web` ค้นหา Redis ด้วย DNS ของ Compose ที่ชื่อ `redis`

## 2. Checkpoint 1 — สร้าง Image และรันระบบ

- `docker build -t ce-counter:lab .` สำเร็จ และ `docker image inspect` แสดงค่า `Cmd` เป็น `["python","-u","app.py"]` ตามที่กำหนดใน Dockerfile
- `docker compose up -d --build` สร้าง Network และ Volume `docker-counter-lab_counter-data` สำเร็จ
- `docker compose ps` แสดง `redis` เป็น `healthy` และ `web` ทำงานที่ `127.0.0.1:8080->8000/tcp`
- ทดสอบปลายทาง:

```
$ curl http://127.0.0.1:8080/
{"app": "Docker Lab", "visits": 1}

$ curl http://127.0.0.1:8080/health
{"status": "ok"}

$ docker compose exec redis redis-cli GET visits
1

$ docker compose exec web python -c "import socket; print(socket.gethostbyname('redis'))"
172.18.0.2
```

`172.18.0.2` คือ IP ภายในเครือข่าย Compose ของ Redis ซึ่ง `web` หาเจอได้จากชื่อ Service โดยไม่ต้องเปิดพอร์ต 6379 ออกมาที่ Host

## 3. การทดลอง 5.1 — ข้อมูลคงอยู่เมื่อลบ Container

```
$ docker compose exec redis redis-cli GET visits     # ก่อนลบ Container (N)
3
$ docker compose down
$ docker compose up -d
$ docker compose exec redis redis-cli GET visits     # หลังสร้างใหม่
3
$ curl http://127.0.0.1:8080/
{"app": "Docker Lab", "visits": 4}
```

ค่า N ก่อน `down` เท่ากับ 3 และหลัง `up -d` ยังเป็น 3 ตามเดิม จากนั้นเรียกหน้า `/` อีกครั้งได้ 4 (N + 1) จึงยืนยันได้ว่าข้อมูลไม่หายไปพร้อม Container

**เหตุผล:** Redis เปิด `--appendonly yes` และเขียนข้อมูลลง `/data` ซึ่งเป็น Named Volume `counter-data` Volume มีวงจรชีวิตแยกจาก Container (ไม่ถูกลบด้วย `docker compose down` แต่จะถูกลบเมื่อใช้ `down -v`) ข้อมูลจึงอยู่รอดแม้สร้าง Container ใหม่

## 4. การทดลอง 5.2 — เปลี่ยนค่า Environment Variable

แก้ `APP_LABEL` จาก `"Docker Lab"` เป็น `"CE Docker"` ใน `compose.yaml` แล้วเปรียบเทียบ:

```
$ docker compose restart web
$ curl http://127.0.0.1:8080/
{"app": "Docker Lab", "visits": 5}

$ docker compose up -d web
$ curl http://127.0.0.1:8080/
{"app": "CE Docker", "visits": 6}
```

- `restart web` เพียงเริ่ม Container ตัวเดิมซ้ำด้วยค่า Environment เดิม ชื่อจึงยังเป็น `Docker Lab`
- `up -d web` ตรวจพบการเปลี่ยนแปลงของ Service แล้วสร้าง Container ใหม่พร้อมค่าใหม่ ชื่อจึงเปลี่ยนเป็น `CE Docker` โดยตัวนับยังเดินต่อจาก 5 เป็น 6
- หากแก้ไฟล์ที่ถูกคัดลอกเข้า Image (`app.py`, `Dockerfile`, `requirements.txt`) ต้องใช้ `docker compose up -d --build` เพื่อสร้าง Image ใหม่

## 5. Assignment 1 — Healthcheck ของ `web` โดยไม่เพิ่มยอดเข้าชม

เพิ่ม healthcheck ภายใต้ Service `web` ใน `compose.yaml` โดยใช้ Python ที่มีอยู่ใน Image เรียก `/health` ภายใน Container:

```yaml
    healthcheck:
      test: ["CMD", "python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=2)"]
      interval: 5s
      timeout: 3s
      retries: 3
      start_period: 5s
```

ผลการทดสอบ:

```
$ docker compose ps
... web ... Up (healthy)   127.0.0.1:8080->8000/tcp

$ docker compose exec redis redis-cli GET visits
6
# รอ 12 วินาทีโดยไม่เปิดหน้า /
$ docker compose exec redis redis-cli GET visits
6
```

ตัวนับยังคงเป็น 6 ก่อนและหลังรอ 12 วินาที แสดงว่า healthcheck ตรวจผ่าน `/health` ซึ่งมีเฉพาะ `PING` ไปยัง Redis และไม่เรียก `INCR` จึงไม่ทำให้ยอดเข้าชมเพิ่มขึ้นเอง

**ทำไมต้องใช้พอร์ต 8000 ไม่ใช่ 8080:** healthcheck ทำงานจาก *ภายใน* Container ของ `web` ซึ่งแอปพลิเคชันฟังที่ `0.0.0.0:8000` ส่วน `8080` เป็นเพียงพอร์ตฝั่ง Host ที่ Docker แมปมาจาก `8000` (`127.0.0.1:8080:8000`) ภายใน Container จึงไม่มีพอร์ต 8080 ให้เรียก

## 6. Assignment 2 — แยกตัวนับ 2 กลุ่มบน Redis ตัวเดียวกัน

ปรับ `app.py` ให้อ่านชื่อคีย์จาก `COUNTER_KEY` (ค่าเริ่มต้น `"visits"`) แล้วใช้คีย์นั้นใน `store.incr(...)`:

```python
counter_key = os.getenv("COUNTER_KEY", "visits")
...
count = store.incr(counter_key)
```

ตั้งค่า Compose:

| Service | Host Port | `APP_LABEL` | `COUNTER_KEY` | Image |
|---|---|---|---|---|
| `web` (กลุ่ม A) | `127.0.0.1:8080` | `CE Docker - Group A` | `visits:a` | `ce-counter:lab` |
| `web-b` (กลุ่ม B) | `127.0.0.1:8081` | `CE Docker - Group B` | `visits:b` | `ce-counter:lab` |

ทั้งสอง Service ใช้ Redis ตัวเดียวกันและ Named Volume เดิม และมี healthcheck เหมือนกัน

ผลการทดสอบความเป็นอิสระของตัวนับ:

| ขั้นตอน | `visits:a` | `visits:b` |
|---|---|---|
| เรียก A 1 ครั้ง / B 1 ครั้ง | 1 | 1 |
| เรียก A เพิ่มอีก 2 ครั้ง | 3 | 1 |
| เรียก B เพิ่มอีก 2 ครั้ง | 3 | 3 |

เรียก B แล้วค่า `visits:a` ไม่เปลี่ยน และเรียก A แล้วค่า `visits:b` ไม่เปลี่ยน แสดงว่าทั้งสองกลุ่มแยกคีย์กันจริงบนฐานข้อมูลเดียวกัน

ผลการทดสอบข้อมูลคงอยู่หลัง `docker compose down` แล้ว `docker compose up -d`:

```
$ docker compose down
$ docker compose up -d
$ docker compose exec redis redis-cli MGET visits:a visits:b
3
3
$ curl http://127.0.0.1:8080/     # กลุ่ม A
{"app": "CE Docker - Group A", "visits": 4}
$ docker compose exec redis redis-cli MGET visits:a visits:b
4
3
$ curl http://127.0.0.1:8081/     # กลุ่ม B
{"app": "CE Docker - Group B", "visits": 4}
$ docker compose exec redis redis-cli MGET visits:a visits:b
4
4
```

ค่าทั้งสองคีย์ยังคงเป็น 3/3 หลังสร้าง Container ใหม่ และเพิ่มเป็น 4 เฉพาะกลุ่มที่ถูกเรียกเท่านั้น

## 7. สรุปผล

1. Dockerfile แยกขั้นตอนติดตั้งไลบรารีออกจากโค้ด ทำให้ใช้ Build Cache ได้เมื่อแก้เฉพาะ `app.py`
2. Compose สร้างเครือข่ายภายในให้ `web` เรียก Redis ผ่านชื่อ Service `redis` ได้ โดยไม่ต้องเปิดพอร์ตฐานข้อมูลออก Host
3. Named Volume `counter-data` ทำให้ข้อมูล Redis คงอยู่ข้ามการลบ/สร้าง Container (แต่ `down -v` จะลบข้อมูล)
4. `restart` ไม่ดึงค่า Environment ใหม่ ส่วน `up -d` สร้าง Container ใหม่เมื่อ config เปลี่ยน และต้องใช้ `--build` เมื่อโค้ดใน Image เปลี่ยน
5. Healthcheck ที่เรียก `/health` ตรวจความพร้อมได้โดยไม่ทำให้ยอดเข้าชมเพิ่ม
6. การแยกคีย์ `visits:a` / `visits:b` ทำให้ผู้ใช้สองกลุ่มใช้ระบบเดียวกันแต่มีตัวนับอิสระต่อกัน

## ไฟล์ที่ส่ง

- `app.py` (เวอร์ชัน Assignment 2 รองรับ `COUNTER_KEY`)
- `requirements.txt`
- `.dockerignore`
- `Dockerfile`
- `compose.yaml` (มี `web`, `web-b`, healthcheck และ Named Volume)
- `report.md` (ไฟล์นี้)

หลักฐานคำสั่งทั้งหมดอยู่ในโฟลเดอร์ `evidence/` ของโปรเจกต์ (บันทึกผลจาก Terminal โดยตรง)

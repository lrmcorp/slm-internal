#!/usr/bin/env bash
# Hanya membaca: jumlah wajah, catatan orang, dan kamera yang dilihat AI. Log-nya publik, jadi tanpa nama, foto, atau alamat.
docker exec -i cctvslm-web-1 php <<'PHP'
<?php
require 'vendor/autoload.php'; $app = require 'bootstrap/app.php'; $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
use Illuminate\Support\Facades\DB; use Illuminate\Support\Facades\Cache; use App\Models\Camera;
foreach (DB::select('select status, role, count(*) n, min(created_at) a, max(created_at) b from staff_profiles group by status, role') as $r) echo "wajah: {$r->status} | ".($r->role ?: '-')." | {$r->n} | {$r->a} sampai {$r->b}\n";
echo 'wajah total: '.DB::table('staff_profiles')->count()."\n";
$w = Cache::get(App\Services\PeopleReport::WORKER_CACHE_KEY) ?: [];
echo 'AI terakhir lapor: '.($w['at'] ?? 'belum').' | pengenal wajah siap: '.(($w['faces_ready'] ?? false) ? 'ya' : 'TIDAK').' | kamera dilihat: '.implode(',', $w['cameras'] ?? [])."\n";
foreach (DB::select("select date(started_at, '+7 hours') d, type, count(*) n, sum(staff_profile_id is not null) s, max(ended_at) b from people_events where started_at > datetime('now','-4 days') group by d, type order by d, type") as $r) echo "catatan: {$r->d} | {$r->type} | {$r->n} | bernama {$r->s} | terakhir {$r->b}\n";
foreach (Camera::shown() as $c) echo "dashboard: {$c->id} | {$c->name} | ".($c->isOnline() ? 'AKTIF' : 'OFFLINE').' | zona '.implode(',', array_map(fn ($z) => $z['type'] ?? '?', $c->zones ?? []))."\n";
PHP
echo "== AI: log 3 jam (jenis pesan dan jumlah)"
docker logs --since 3h cctvslm-people-1 2>&1 | grep -viE "rtsp://|token|password" | sed -E 's/^[0-9-]+ [0-9:,]+ //; s/[0-9]+/N/g' | cut -c1-160 | sort | uniq -c | sort -rn | head -12
docker exec cctvslm-people-1 sh -c 'ls -la "${CCTV_FACE_MODEL_DIR:-/var/lib/cctv-faces}" | awk "{print \$5, \$9}"; env | grep -E "^CCTV_(PEOPLE_FPS|PEOPLE_CPU_PERCENT|PEOPLE_MAX|STAFF_STAY|PEOPLE_HOURS|FACE_)" | sort'

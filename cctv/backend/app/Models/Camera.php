<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Camera extends Model
{
    protected $guarded = ['id'];

    public const DEFAULT_FULL_FRAME_ZONES = [
        [
            'type' => 'store_boundary',
            'points' => [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]],
        ],
        [
            'type' => 'packing_route',
            'points' => [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]],
        ],
        [
            'type' => 'box_area',
            'points' => [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]],
        ],
    ];

    /** Status kanal yang hanya dibaca AI laporan orang, tanpa heartbeat pembaca QR. */
    public const EXTRA = 'extra';

    /** @return int[] Nomor kanal dari CCTV_CHANNELS, mis. "1-16" atau "1,2,5-8". */
    public static function extraChannels(): array
    {
        $found = [];
        foreach (explode(',', str_replace(' ', '', (string) config('cctv.channels'))) as $part) {
            if (preg_match('/^(\d{1,2})(?:-(\d{1,2}))?$/', $part, $m)) {
                $found = array_merge($found, range((int) $m[1], max((int) $m[1], (int) ($m[2] ?? $m[1]))));
            }
        }

        return array_values(array_unique(array_filter($found, fn ($n) => $n >= 1 && $n <= 32)));
    }

    public static function registerExtraChannels(): void
    {
        foreach (self::extraChannels() as $channel) {
            $camera = self::firstOrCreate(['stream_env_key' => "CCTV_CAMERA_{$channel}_URL"], ['name' => "Camera {$channel}"]);
            if ($camera->last_seen_at === null && $camera->status !== self::EXTRA) {
                $camera->update(['status' => self::EXTRA]);
            }
        }
    }

    /**
     * Kamera pembaca QR punya heartbeat (last_seen_at). Kanal tambahan dari CCTV_CHANNELS hanya dibaca AI
     * laporan orang, yang mencatat frame_at setiap sinkron (30 detik).
     */
    public function isOnline(): bool
    {
        return $this->last_seen_at === null
            ? $this->frame_at !== null && $this->frame_at->gt(now()->subSeconds(90))
            : $this->status === 'online' && $this->last_seen_at->gt(now()->subMinute());
    }

    /** Kanal tambahan yang sudah dikeluarkan dari CCTV_CHANNELS tidak ditampilkan; catatannya tetap ada. */
    public static function shown(): \Illuminate\Database\Eloquent\Collection
    {
        return self::orderBy('name')->get()->reject(fn (Camera $c) => $c->status === self::EXTRA && $c->dvrChannel() === null)->values();
    }

    /** Deteksi pada gambar dashboard masih baru; kanal tambahan tidak mengirim gambar ke dashboard. */
    public function isFresh(): bool
    {
        return $this->last_seen_at !== null && $this->frame_at !== null && $this->frame_at->gt(now()->subSeconds(20));
    }

    /** Nomor kanal di DVR, dari alamat kamera atau dari CCTV_CHANNELS. */
    public function dvrChannel(): ?int
    {
        $key = (string) ($this->stream_env_key ?: 'CCTV_CAMERA_'.$this->id.'_URL');
        $url = (string) (getenv($key) ?: ($_ENV[$key] ?? ''));
        if ($url !== '' && preg_match('#/Streaming/Channels/([0-9]+)0[1-9](?:[?].*)?$#', $url, $m)) {
            return (int) $m[1];
        }
        // Variabel terisi tapi bukan alamat kanal DVR (mis. sisa pengaturan lama): relay tetap membuat
        // stream kanal ini dari CCTV_CHANNELS, jadi nomor kanal diambil dari nama variabelnya.

        return preg_match('/^CCTV_CAMERA_(\d+)_URL$/', $key, $m) && in_array((int) $m[1], self::extraChannels(), true) ? (int) $m[1] : null;
    }

    protected static function booted(): void
    {
        static::creating(function (Camera $camera) {
            if (config('cctv.auto_full_frame_zones', true) && empty($camera->zones)) {
                $camera->zones = self::DEFAULT_FULL_FRAME_ZONES;
                if ($camera->zones_approved_at === null) {
                    $camera->zones_approved_at = now();
                }
                if ($camera->status === 'unconfigured' || empty($camera->status)) {
                    $camera->status = 'active';
                }
            }
        });
    }

    protected function casts(): array
    {
        return ['object_tracks' => 'array', 'zones' => 'array', 'zones_approved_at' => 'datetime', 'last_seen_at' => 'datetime', 'status_changed_at' => 'datetime', 'frame_at' => 'datetime',
            'presence_alerts_enabled' => 'boolean', 'detector_ready' => 'boolean',
            'guard_enabled' => 'boolean', 'guard_days' => 'array', 'speaker_enabled' => 'boolean'];
    }

    public function hasZone(string $type): bool
    {
        return in_array($type, array_column((array) $this->zones, 'type'), true);
    }

    /** Zona bawaan seluruh gambar tidak punya "luar toko", jadi barang keluar tidak akan pernah terdeteksi. */
    public function pathZonesReady(): bool
    {
        $points = array_column((array) $this->zones, 'points', 'type');
        if (!$this->zones_approved_at || !isset($points['store_boundary'], $points['box_area'], $points['packing_route'])) {
            return false;
        }
        $full = json_encode(self::DEFAULT_FULL_FRAME_ZONES[0]['points'], JSON_PRESERVE_ZERO_FRACTION);
        $isFull = fn ($zone) => json_encode(array_map(fn ($p) => array_map('floatval', $p), $zone), JSON_PRESERVE_ZERO_FRACTION) === $full;
        return !$isFull($points['store_boundary']) && !$isFull($points['packing_route']);
    }

    public function applyFullFrameZones(bool $autoApprove = true): self
    {
        // Full-frame hanya mengganti tiga zona deteksi paket; zona lain yang sudah digambar dipertahankan.
        $replaced = array_column(self::DEFAULT_FULL_FRAME_ZONES, 'type');
        $kept = array_values(array_filter((array) $this->zones, fn ($zone) => !in_array($zone['type'] ?? null, $replaced, true)));
        $this->zones = array_merge(self::DEFAULT_FULL_FRAME_ZONES, $kept);
        if ($autoApprove) {
            $this->zones_approved_at = now();
            $this->status = 'active';
        }
        $this->save();

        return $this;
    }
}

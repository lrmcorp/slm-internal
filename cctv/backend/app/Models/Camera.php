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

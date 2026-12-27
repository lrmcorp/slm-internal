<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Storage;

/** Foto toko saat buka, ramai, dan menjelang tutup. Kepala orang sudah disamarkan oleh pekerja kamera. */
class ShopMoment extends Model
{
    public const KINDS = ['open', 'busy', 'close'];

    public $timestamps = false;

    protected $guarded = ['id'];

    protected $hidden = ['photo_path', 'dedupe_key'];

    protected function casts(): array
    {
        return ['taken_at' => 'datetime'];
    }

    public function camera()
    {
        return $this->belongsTo(Camera::class);
    }

    protected static function booted(): void
    {
        static::deleted(fn (ShopMoment $moment) => Storage::disk('local')->delete($moment->photo_path));
    }
}

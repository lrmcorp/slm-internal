<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Storage;

class StaffProfile extends Model
{
    public const ROLES = ['admin', 'packing', 'other'];
    public const MAX_EMBEDDINGS = 24;
    /** Foto unggahan Owner yang belum dibaca AI, dan alasan kalau wajahnya tidak bisa dipakai. */
    public const ENROLLING = 'enrolling';
    public const ENROLL_ERRORS = ['no_face', 'many_faces', 'bad_photo'];

    protected $guarded = ['id'];

    protected $hidden = ['embeddings', 'photo_path'];

    protected function casts(): array
    {
        return ['embeddings' => 'array', 'first_seen_at' => 'datetime'];
    }

    /** Profil yang wajahnya sudah terbaca. */
    public function scopeReady($query)
    {
        return $query->whereIn('status', ['candidate', 'active']);
    }

    protected static function booted(): void
    {
        static::deleted(function (StaffProfile $profile) {
            if ($profile->photo_path) {
                Storage::disk('local')->delete($profile->photo_path);
            }
        });
    }
}

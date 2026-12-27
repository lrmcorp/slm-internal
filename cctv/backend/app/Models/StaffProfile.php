<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Storage;

class StaffProfile extends Model
{
    public const ROLES = ['admin', 'packing', 'other'];
    public const MAX_EMBEDDINGS = 24;

    protected $guarded = ['id'];

    protected $hidden = ['embeddings', 'photo_path'];

    protected function casts(): array
    {
        return ['embeddings' => 'array', 'first_seen_at' => 'datetime'];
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

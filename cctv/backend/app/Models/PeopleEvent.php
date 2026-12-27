<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class PeopleEvent extends Model
{
    public const TYPES = ['served', 'activity', 'storefront', 'presence'];

    public $timestamps = false;

    protected $guarded = ['id'];

    protected function casts(): array
    {
        return ['verified' => 'boolean', 'started_at' => 'datetime', 'ended_at' => 'datetime'];
    }
}

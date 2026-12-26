<?php

namespace App\Services;

use App\Models\Camera;
use App\Models\PeopleEvent;
use App\Models\StaffProfile;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Cache;

class PeopleReport
{
    public const WORKER_CACHE_KEY = 'cctv:people-worker';

    /** Rekap per tanggal WIB, kedua tanggal ikut dihitung. */
    public function build(CarbonImmutable $from, CarbonImmutable $to): array
    {
        $events = PeopleEvent::whereBetween('started_at', [$from->startOfDay()->utc(), $to->endOfDay()->utc()])->get();
        $byStaff = $events->whereNotNull('staff_profile_id')->groupBy('staff_profile_id');
        $staff = StaffProfile::where('status', 'active')->orderBy('name')->get();

        $days = [];
        for ($day = $from->startOfDay(); $day->lte($to); $day = $day->addDay()) {
            $days[$day->toDateString()] = ['date' => $day->toDateString(), 'served' => 0, 'storefront' => 0, 'has_data' => false];
        }
        foreach ($events as $event) {
            $date = $event->started_at->timezone('Asia/Jakarta')->toDateString();
            $days[$date]['has_data'] = true;
            if ($event->type !== 'activity') {
                $days[$date][$event->type]++;
            }
        }

        $activity = $events->where('type', 'activity');
        $unnamed = $activity->whereNull('staff_profile_id');

        return [
            'from' => $from->toDateString(),
            'to' => $to->toDateString(),
            'admins' => $staff->where('role', 'admin')->map(function ($person) use ($byStaff) {
                $served = $byStaff->get($person->id, collect())->where('type', 'served');
                return ['id' => $person->id, 'name' => $person->name, 'served' => $served->count(),
                    'unverified' => $served->where('verified', false)->count(),
                    'average_seconds' => (int) round($served->avg('seconds') ?? 0)];
            })->values(),
            'packing' => $staff->where('role', 'packing')->map(function ($person) use ($byStaff) {
                $rows = $byStaff->get($person->id, collect())->where('type', 'activity');
                return ['id' => $person->id, 'name' => $person->name,
                    'seen_seconds' => (int) $rows->sum('seconds'), 'idle_seconds' => (int) $rows->sum('idle_seconds')];
            })->values(),
            'packing_unnamed' => ['seen_seconds' => (int) $unnamed->sum('seconds'), 'idle_seconds' => (int) $unnamed->sum('idle_seconds')],
            'storefront_total' => $events->where('type', 'storefront')->count(),
            'days' => array_values($days),
            'has_events' => $events->isNotEmpty(),
            'candidates' => StaffProfile::where('status', 'candidate')->count(),
            'system' => $this->system(),
        ];
    }

    public function system(): array
    {
        $worker = Cache::get(self::WORKER_CACHE_KEY);
        $live = $worker['cameras'] ?? [];
        return [
            'last_seen_at' => $worker['at'] ?? null,
            'faces_ready' => (bool) ($worker['faces_ready'] ?? false),
            'cameras' => Camera::orderBy('id')->get()->map(fn (Camera $camera) => [
                'id' => $camera->id,
                'name' => $camera->name,
                'location' => $camera->location,
                'watched' => in_array($camera->id, $live, true),
                'storefront_zone' => $camera->hasZone('storefront_zone'),
                'packing_area' => $camera->hasZone('packing_area'),
                'path_ready' => $camera->pathZonesReady(),
                'guard_ready' => $camera->guard_enabled && $camera->hasZone('restricted_zone'),
            ])->all(),
        ];
    }
}

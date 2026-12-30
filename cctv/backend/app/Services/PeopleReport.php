<?php

namespace App\Services;

use App\Models\Camera;
use App\Models\LabelRecord;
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
            if (in_array($event->type, ['served', 'storefront'], true)) {
                $days[$date][$event->type]++;
            }
        }

        $activity = $events->where('type', 'activity');
        $pace = $this->packingPace($staff->where('role', 'packing'), $events->where('type', 'presence'), $from, $to);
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
            'packing' => $staff->where('role', 'packing')->map(function ($person) use ($byStaff, $pace) {
                $rows = $byStaff->get($person->id, collect())->where('type', 'activity');
                return ['id' => $person->id, 'name' => $person->name,
                    'seen_seconds' => (int) $rows->sum('seconds'), 'idle_seconds' => (int) $rows->sum('idle_seconds'),
                    'packages' => $pace['staff'][$person->id]['packages'] ?? 0,
                    'seconds_per_package' => $pace['staff'][$person->id]['seconds'] ?? null];
            })->values(),
            'packages_total' => $pace['total'],
            'packages_unassigned' => $pace['unassigned'],
            'presence' => $this->presence($staff, $events->where('type', 'presence'), $from, $to),
            'packing_unnamed' => ['seen_seconds' => (int) $unnamed->sum('seconds'), 'idle_seconds' => (int) $unnamed->sum('idle_seconds')],
            'served_total' => $events->where('type', 'served')->count(),
            'storefront_total' => $events->where('type', 'storefront')->count(),
            'days' => array_values($days),
            'has_events' => $events->isNotEmpty(),
            'candidates' => StaffProfile::where('status', 'candidate')->count(),
            'system' => $this->system(),
        ];
    }

    /**
     * Paket per orang: label nota yang terbaca saat hanya satu staf packing terlihat di kamera itu.
     * Kecepatannya nilai tengah jeda antar paket orang yang sama, jadi istirahat (jeda > 1 jam) tidak ikut.
     */
    private function packingPace($packers, $stays, CarbonImmutable $from, CarbonImmutable $to): array
    {
        $labels = LabelRecord::whereNotNull('field_one')->whereIn('review_status', ['auto_read', 'auto_verified', 'confirmed'])
            ->whereBetween('first_seen_at', [$from->startOfDay()->utc(), $to->endOfDay()->utc()])
            ->orderBy('first_seen_at')->get(['id', 'field_one', 'camera_id', 'first_seen_at'])->unique('field_one');
        $live = collect(Cache::get(self::WORKER_CACHE_KEY)['staff_seen'] ?? [])->keyBy('staff_id');
        $times = [];
        $unassigned = 0;
        foreach ($labels as $label) {
            $at = $label->first_seen_at->getTimestamp();
            $here = $packers->filter(function ($person) use ($stays, $live, $label, $at) {
                $now = $live->get($person->id);
                return $stays->contains(fn ($e) => $e->staff_profile_id === $person->id && $e->camera_id === $label->camera_id
                        && $e->started_at->getTimestamp() - 60 <= $at && $e->ended_at->getTimestamp() + 60 >= $at)
                    || ($now && $now['camera_id'] === $label->camera_id && abs(CarbonImmutable::parse($now['at'])->getTimestamp() - $at) <= 60);
            });
            if ($here->count() === 1) {
                $times[$here->first()->id][] = $at;
            } else {
                $unassigned++;
            }
        }
        $staff = [];
        foreach ($times as $id => $own) {
            $gaps = collect($own)->sliding(2)->map(fn ($pair) => $pair->last() - $pair->first())->filter(fn ($gap) => $gap <= 3600);
            $staff[$id] = ['packages' => count($own), 'seconds' => $gaps->count() >= 2 ? (int) round($gaps->median()) : null];
        }

        return ['staff' => $staff, 'total' => $labels->count(), 'unassigned' => $unassigned];
    }

    /** Per staf: pertama dan terakhir terlihat, kamera terakhir, dan lama terlihat di tiap kamera. */
    private function presence($staff, $stays, CarbonImmutable $from, CarbonImmutable $to): array
    {
        $cameras = Camera::all()->mapWithKeys(fn (Camera $c) => [$c->id => $c->location ?: $c->name]);
        $byStaff = $stays->groupBy('staff_profile_id');
        $live = collect(Cache::get(self::WORKER_CACHE_KEY)['staff_seen'] ?? [])->keyBy('staff_id');
        $rows = [];
        foreach ($staff as $person) {
            $own = $byStaff->get($person->id, collect());
            $points = $own->map(fn ($e) => ['first' => $e->started_at->toImmutable(), 'last' => $e->ended_at->toImmutable(), 'camera' => $e->camera_id])->values();
            // Catatan yang masih berjalan belum masuk tabel, jadi posisi terbaru diambil dari denyut pekerja.
            if ($now = $live->get($person->id)) {
                $at = CarbonImmutable::parse($now['at']);
                if ($at->betweenIncluded($from->startOfDay(), $to->endOfDay())) {
                    $points->push(['first' => $at, 'last' => $at, 'camera' => $now['camera_id']]);
                }
            }
            if ($points->isEmpty()) {
                continue;
            }
            $latest = $points->sortByDesc(fn ($p) => $p['last']->getTimestamp())->first();
            $rows[] = ['id' => $person->id, 'name' => $person->name,
                'first_seen_at' => $points->min('first')->toIso8601String(), 'last_seen_at' => $latest['last']->toIso8601String(),
                'last_camera' => $cameras[$latest['camera']] ?? null,
                'days' => $points->map(fn ($p) => $p['first']->timezone('Asia/Jakarta')->toDateString())->unique()->count(),
                'cameras' => $own->whereNotNull('camera_id')->groupBy('camera_id')
                    ->map(fn ($e, $id) => ['name' => $cameras[$id] ?? 'Kamera', 'seconds' => (int) $e->sum('seconds')])->sortByDesc('seconds')->values()->all()];
        }

        return $rows;
    }

    public function system(): array
    {
        $worker = Cache::get(self::WORKER_CACHE_KEY);
        $live = $worker['cameras'] ?? [];
        return [
            'last_seen_at' => $worker['at'] ?? null,
            'faces_ready' => (bool) ($worker['faces_ready'] ?? false),
            'watching' => $worker['watching'] ?? null,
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

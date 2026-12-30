<?php

namespace Tests\Feature;

use App\Jobs\SendSlmWebhookNotification;
use App\Models\Camera;
use App\Models\Incident;
use App\Models\PeopleEvent;
use App\Models\StaffProfile;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

class PeopleReportTest extends TestCase
{
    use RefreshDatabase;

    private array $ingest;
    private array $slm = ['X-SLM-Token' => 'slm-token'];

    protected function setUp(): void
    {
        parent::setUp();
        config(['cctv.ingest_token' => str_repeat('p', 64), 'cctv.slm_token' => 'slm-token']);
        $this->ingest = ['X-CCTV-Ingest-Token' => str_repeat('p', 64), 'Accept' => 'application/json'];
        Queue::fake();
        Storage::fake('local');
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function candidate(): int
    {
        return $this->post('/api/ingest/people/candidates', [
            'embeddings' => json_encode([array_fill(0, 128, 0.08)]), 'first_seen_at' => now()->subHours(2)->toIso8601String(),
            'photo' => UploadedFile::fake()->createWithContent('wajah.jpg', base64_decode(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8B9ZkAAAAASUVORK5CYII=')),
        ], $this->ingest)->assertCreated()->json('id');
    }

    private function event(string $type, ?int $staff, string $at, int $seconds = 20, int $idle = 0, bool $verified = true): array
    {
        return ['source_event_id' => (string) Str::uuid(), 'type' => $type, 'camera_id' => null, 'staff_id' => $staff, 'seconds' => $seconds,
            'idle_seconds' => $idle, 'verified' => $verified, 'started_at' => $at, 'ended_at' => $at];
    }

    private function send(array $events)
    {
        return $this->postJson('/api/ingest/people/events', ['events' => $events], $this->ingest);
    }

    public function test_candidate_is_named_and_report_counts_by_wib_date(): void
    {
        $id = $this->candidate();
        Queue::assertPushed(SendSlmWebhookNotification::class, fn ($job) => $job->eventData['event_type'] === 'staff_candidate');
        $this->getJson('/api/v1/slm/people/staff', $this->slm)->assertOk()
            ->assertJsonPath('staff.0.status', 'candidate')->assertJsonMissingPath('staff.0.embeddings')->assertJsonMissingPath('staff.0.photo_path');
        $this->putJson("/api/v1/slm/people/staff/{$id}", ['name' => ' Nia ', 'role' => 'admin'], $this->slm)->assertOk()->assertJsonPath('staff.name', 'Nia');

        $repeat = $this->event('served', $id, '2026-12-25T18:30:00Z');
        $this->send([$repeat, $this->event('served', $id, '2026-12-25T03:00:00Z', 40, 0, false),
            $this->event('activity', null, '2026-12-25T03:00:00Z', 300, 200), $this->event('storefront', null, '2026-12-25T03:00:00Z')])->assertOk()->assertJson(['saved' => 4]);
        $this->send([$repeat])->assertOk()->assertJson(['saved' => 0]);

        $report = $this->getJson('/api/v1/slm/people/report?from=2026-12-25&to=2026-12-26', $this->slm)->assertOk();
        $report->assertJsonPath('admins.0', ['id' => $id, 'name' => 'Nia', 'served' => 2, 'unverified' => 1, 'average_seconds' => 30])
            ->assertJsonPath('days', [['date' => '2026-12-25', 'served' => 1, 'storefront' => 1, 'has_data' => true], ['date' => '2026-12-26', 'served' => 1, 'storefront' => 0, 'has_data' => true]])
            ->assertJsonPath('packing_unnamed', ['seen_seconds' => 300, 'idle_seconds' => 200]);
    }

    public function test_employee_is_enrolled_from_a_photo_and_original_photo_is_removed(): void
    {
        $enroll = fn (string $name, UploadedFile $photo) => $this->post('/api/v1/slm/people/staff', ['name' => $name, 'role' => 'admin', 'photo' => $photo], $this->slm + ['Accept' => 'application/json']);
        $png = fn () => UploadedFile::fake()->createWithContent('w.png', base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8B9ZkAAAAASUVORK5CYII='));
        $id = $enroll(' Nia ', $png())->assertCreated()->assertJsonPath('staff.name', 'Nia')->assertJsonMissingPath('staff.embeddings')->json('staff.id');
        $enroll('Nia', UploadedFile::fake()->create('a.pdf', 5))->assertUnprocessable();
        $original = StaffProfile::find($id)->photo_path;

        $sync = fn () => $this->postJson('/api/ingest/people/sync', ['active' => true, 'faces_ready' => true, 'cameras' => [], 'watching' => ['faces' => 3, 'longest_minutes' => 75]], $this->ingest)->assertOk();
        $sync()->assertJsonPath('enroll', [$id])->assertJsonCount(0, 'staff');
        $this->getJson('/api/v1/slm/people/report?from=2026-12-25&to=2026-12-25', $this->slm)->assertJsonPath('system.watching.faces', 3);
        $this->putJson("/api/v1/slm/people/staff/{$id}", ['name' => 'Nia', 'role' => 'admin'], $this->slm)->assertStatus(409);
        $this->get("/api/ingest/people/enroll/{$id}/photo", $this->ingest)->assertOk();
        $this->get("/api/ingest/people/enroll/{$id}/photo", ['Accept' => 'application/json'])->assertUnauthorized();

        $done = fn (int $id) => $this->post("/api/ingest/people/enroll/{$id}", ['embeddings' => json_encode([array_fill(0, 128, 0.08)]), 'photo' => $png()], $this->ingest);
        $done($id)->assertOk();
        $done($id)->assertStatus(409);
        Storage::disk('local')->assertMissing($original);
        $sync()->assertJsonPath('enroll', [])->assertJsonPath('staff.0.id', $id);

        $again = $enroll('nia', $png())->json('staff.id');
        $done($again)->assertOk();
        $this->assertCount(2, StaffProfile::sole()->embeddings);

        $bad = $enroll('Aida', $png())->json('staff.id');
        $path = StaffProfile::find($bad)->photo_path;
        $this->post("/api/ingest/people/enroll/{$bad}", ['error' => 'no_face'], $this->ingest)->assertOk();
        Storage::disk('local')->assertMissing($path);
        $sync()->assertJsonPath('enroll', [])->assertJsonCount(1, 'staff');
    }

    public function test_same_name_merges_and_delete_removes_face_photo_and_records(): void
    {
        [$first, $second] = [$this->candidate(), $this->candidate()];
        $this->putJson("/api/v1/slm/people/staff/{$first}", ['name' => 'Aida', 'role' => 'admin'], $this->slm)->assertOk();
        $this->send([$this->event('served', $second, now()->toIso8601String())]);
        $this->putJson("/api/v1/slm/people/staff/{$second}", ['name' => 'aida', 'role' => 'admin'], $this->slm)->assertOk()->assertJson(['merged' => true]);
        $this->assertSame([$first], StaffProfile::pluck('id')->all());
        $this->assertCount(2, StaffProfile::first()->embeddings);
        $this->assertSame($first, PeopleEvent::first()->staff_profile_id);
        $this->get("/api/v1/slm/people/staff/{$first}/photo", $this->slm)->assertOk();

        $this->deleteJson("/api/v1/slm/people/staff/{$first}", [], $this->slm)->assertOk();
        $this->assertSame([0, 0, []], [StaffProfile::count(), PeopleEvent::count(), Storage::disk('local')->allFiles()]);
        $this->send([$this->event('served', $first, now()->toIso8601String())])->assertOk()->assertJson(['saved' => 0]);
    }

    public function test_endpoints_need_their_own_tokens(): void
    {
        $this->getJson('/api/v1/slm/people/report?from=2026-12-25&to=2026-12-25')->assertUnauthorized();
        $this->getJson('/api/v1/slm/people/staff')->assertUnauthorized();
        $this->assertContains($this->postJson('/api/ingest/people/sync', [])->status(), [401, 403]);
        $this->getJson('/api/v1/slm/people/report?from=2026-01-01&to=2026-12-25', $this->slm)->assertStatus(422);
    }

    public function test_sync_and_zone_readiness(): void
    {
        $camera = Camera::create(['name' => 'Camera 14', 'stream_env_key' => 'CCTV_CAMERA_14_URL']);
        $this->postJson('/api/ingest/people/sync', ['active' => true, 'faces_ready' => true, 'cameras' => [$camera->id]], $this->ingest)
            ->assertOk()->assertJsonPath('cameras.0.stream_env_key', 'CCTV_CAMERA_14_URL');
        $url = '/api/v1/slm/people/report?from=2026-12-25&to=2026-12-25';
        $this->getJson($url, $this->slm)->assertJsonPath('system.faces_ready', true)
            ->assertJsonPath('system.cameras.0.watched', true)->assertJsonPath('system.cameras.0.path_ready', false);

        $box = [[0.1, 0.1], [0.6, 0.1], [0.6, 0.9]];
        $camera->update(['zones' => array_map(fn ($type) => ['type' => $type, 'points' => $box], ['store_boundary', 'box_area', 'packing_route', 'storefront_zone']), 'zones_approved_at' => now()]);
        $this->getJson($url, $this->slm)->assertJsonPath('system.cameras.0.path_ready', true)->assertJsonPath('system.cameras.0.storefront_zone', true);
        $camera->applyFullFrameZones();
        $this->assertTrue($camera->hasZone('storefront_zone'));
    }

    public function test_daily_report_is_sent_only_with_data_and_old_candidates_are_erased(): void
    {
        $this->artisan('cctv:people-daily')->assertSuccessful();
        Queue::assertNothingPushed();
        $this->send([$this->event('storefront', null, now()->toIso8601String())])->assertOk();
        $this->artisan('cctv:people-daily')->assertSuccessful();
        Queue::assertPushed(SendSlmWebhookNotification::class, fn ($job) => $job->eventData['event_type'] === 'people_daily_report' && $job->eventData['data']['storefront_total'] === 1);

        $this->candidate();
        Carbon::setTestNow(now()->addDays(8));
        $this->artisan('cctv:prune-storage')->assertSuccessful();
        $this->assertSame([0, []], [StaffProfile::count(), Storage::disk('local')->allFiles()]);
    }

    public function test_offline_camera_without_status_time_still_raises_an_alert(): void
    {
        $camera = Camera::create(['name' => 'Camera 13', 'stream_env_key' => 'CCTV_CAMERA_13_URL']);
        $camera->update(['status' => 'offline', 'last_seen_at' => now(), 'frame_at' => now()->subHour(), 'status_changed_at' => null]);
        $this->artisan('cctv:check-health')->assertSuccessful();
        $this->assertSame(['camera_offline'], Incident::pluck('type')->all());
    }

    public function test_presence_lists_cameras_and_uses_the_live_position(): void
    {
        Carbon::setTestNow('2026-12-26T05:00:00Z');
        $id = $this->candidate();
        $this->putJson("/api/v1/slm/people/staff/{$id}", ['name' => 'Aida', 'role' => 'admin'], $this->slm)->assertOk();
        [$desk, $packing] = [Camera::create(['name' => 'Camera 12', 'location' => 'Toko Depan', 'stream_env_key' => 'A']), Camera::create(['name' => 'Camera 14', 'stream_env_key' => 'B'])];
        $stay = fn (Camera $camera, string $start, string $end, int $seconds) => ['camera_id' => $camera->id, 'ended_at' => $end] + $this->event('presence', $id, $start, $seconds);
        $this->send([$stay($desk, '2026-12-26T01:00:00Z', '2026-12-26T01:15:00Z', 900), $stay($desk, '2026-12-26T02:00:00Z', '2026-12-26T02:10:00Z', 600),
            $stay($packing, '2026-12-26T03:00:00Z', '2026-12-26T03:05:00Z', 300)])->assertOk()->assertJson(['saved' => 3]);
        $report = fn (string $day) => $this->getJson("/api/v1/slm/people/report?from={$day}&to={$day}", $this->slm)->assertOk();

        $report('2026-12-26')->assertJsonPath('presence', [['id' => $id, 'name' => 'Aida', 'first_seen_at' => '2026-12-26T01:00:00+00:00', 'last_seen_at' => '2026-12-26T03:05:00+00:00',
            'last_camera' => 'Camera 14', 'days' => 1, 'cameras' => [['name' => 'Toko Depan', 'seconds' => 1500], ['name' => 'Camera 14', 'seconds' => 300]]]])
            ->assertJsonPath('days.0.served', 0);

        $this->postJson('/api/ingest/people/sync', ['active' => true, 'faces_ready' => true, 'cameras' => [$desk->id],
            'staff_seen' => [['staff_id' => $id, 'camera_id' => $desk->id, 'at' => '2026-12-26T04:59:00Z']]], $this->ingest)->assertOk();
        $report('2026-12-26')->assertJsonPath('presence.0.last_camera', 'Toko Depan')->assertJsonPath('presence.0.last_seen_at', '2026-12-26T04:59:00+00:00');
        $report('2026-12-25')->assertJsonPath('presence', []);
    }

    public function test_midday_reports_are_sent_without_camera_data_too(): void
    {
        $this->artisan('cctv:people-daily', ['--slot' => '11.00'])->assertSuccessful();
        Queue::assertPushed(SendSlmWebhookNotification::class, fn ($job) => $job->eventData['title'] === 'Laporan CCTV jam 11.00'
            && str_ends_with($job->eventData['event_id'], '_11.00') && $job->eventData['data']['has_events'] === false);
        $times = collect(app(\Illuminate\Console\Scheduling\Schedule::class)->events())
            ->filter(fn ($e) => str_contains((string) $e->command, 'cctv:people-daily'))->map(fn ($e) => [$e->expression, $e->timezone])->values()->all();
        $this->assertSame([['0 11 * * *', 'Asia/Jakarta'], ['0 15 * * *', 'Asia/Jakarta'], ['10 19 * * *', 'Asia/Jakarta']], $times);
    }

    public function test_packages_belong_to_the_only_packer_in_view(): void
    {
        Carbon::setTestNow('2026-12-26T09:00:00Z');
        $camera = Camera::create(['name' => 'Camera 14', 'stream_env_key' => 'CCTV_CAMERA_14_URL']);
        [$budi, $andi] = [$this->candidate(), $this->candidate()];
        foreach ([[$budi, 'Budi'], [$andi, 'Andi']] as [$id, $name]) {
            $this->putJson("/api/v1/slm/people/staff/{$id}", ['name' => $name, 'role' => 'packing'], $this->slm)->assertOk();
        }
        $stay = fn (int $id, string $start, string $end) => ['camera_id' => $camera->id, 'ended_at' => "2026-12-26T{$end}:00Z"] + $this->event('presence', $id, "2026-12-26T{$start}:00Z", 60);
        $this->send([$stay($budi, '02:00', '05:00'), $stay($andi, '04:30', '05:00')])->assertOk();
        // Jeda Budi 10, 20, dan 12 menit; 02:42 ke 04:00 lebih dari satu jam; 04:40 ada dua orang; 08:00 tidak ada siapa pun.
        foreach (['02:00', '02:10', '02:30', '02:42', '04:00', '04:40', '08:00'] as $i => $time) {
            \App\Models\LabelRecord::create(['camera_id' => $camera->id, 'field_one' => "261226-0{$i}", 'confidence' => 1, 'review_status' => 'auto_verified',
                'first_seen_at' => "2026-12-26 {$time}:00", 'last_seen_at' => "2026-12-26 {$time}:00"]);
        }
        $report = $this->getJson('/api/v1/slm/people/report?from=2026-12-26&to=2026-12-26', $this->slm)->assertOk()
            ->assertJsonPath('packages_total', 7)->assertJsonPath('packages_unassigned', 2);
        $people = collect($report->json('packing'))->keyBy('name');
        $this->assertSame([5, 720], [$people['Budi']['packages'], $people['Budi']['seconds_per_package']]);
        $this->assertSame([0, null], [$people['Andi']['packages'], $people['Andi']['seconds_per_package']]);
    }

    public function test_extra_channels_are_registered_once_and_never_look_offline(): void
    {
        Camera::create(['name' => 'Meja packing', 'stream_env_key' => 'CCTV_CAMERA_14_URL']);
        config(['cctv.channels' => '1-3, 14, 99']);
        Camera::registerExtraChannels();
        Camera::registerExtraChannels();
        $this->assertSame(['Meja packing', 'Camera 1', 'Camera 2', 'Camera 3'], Camera::orderBy('id')->pluck('name')->all());
        $this->assertSame([2, null], [Camera::firstWhere('name', 'Camera 2')->dvrChannel(), (new Camera(['stream_env_key' => 'CCTV_CAMERA_9_URL']))->dvrChannel()]);
        Carbon::setTestNow(now()->addHour());
        $this->artisan('cctv:check-health')->assertSuccessful();
        $this->assertSame(0, Incident::count());
    }

    public function test_extra_channel_with_a_leftover_non_dvr_address_still_resolves(): void
    {
        config(['cctv.channels' => '1-16']);
        putenv('CCTV_CAMERA_5_URL=belum-diisi');
        try {
            $this->assertSame(5, (new Camera(['stream_env_key' => 'CCTV_CAMERA_5_URL']))->dvrChannel());
        } finally {
            putenv('CCTV_CAMERA_5_URL');
        }
    }

    public function test_extra_channels_show_online_while_the_people_worker_reads_them(): void
    {
        config(['cctv.slm_token' => 'token-slm-uji-1234567890']);
        $label = Camera::create(['name' => 'A Meja packing', 'stream_env_key' => 'CCTV_CAMERA_14_URL']);
        $label->update(['status' => 'offline', 'last_seen_at' => now(), 'frame_at' => now()->subHour()]);
        config(['cctv.channels' => '1-2']);
        Camera::registerExtraChannels();
        [$extra, $empty] = [Camera::firstWhere('name', 'Camera 1'), Camera::firstWhere('name', 'Camera 2')];

        $this->withHeaders(['X-CCTV-Ingest-Token' => config('cctv.ingest_token')])->postJson('/api/ingest/people/sync',
            ['active' => true, 'faces_ready' => true, 'cameras' => [$label->id, $extra->id]])->assertOk();

        $statuses = fn () => $this->withToken('token-slm-uji-1234567890')->getJson('/api/v1/slm/status')->assertOk()->json('cameras.*.status');
        $this->assertSame(['offline', 'online', 'offline'], $statuses());
        $this->assertTrue($label->fresh()->frame_at->lt(now()->subMinutes(50)));
        $this->assertNull($extra->fresh()->last_seen_at);
        $this->assertNull($empty->fresh()->frame_at);

        Carbon::setTestNow(now()->addMinutes(5));
        $this->assertSame(['offline', 'offline', 'offline'], $statuses());

        // Dikembalikan ke 3 kamera: kanal tambahan hilang dari daftar, catatannya tetap ada.
        config(['cctv.channels' => '']);
        $this->assertSame(['offline'], $statuses());
        $this->assertSame(3, Camera::count());
    }
}

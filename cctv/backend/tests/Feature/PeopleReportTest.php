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
}

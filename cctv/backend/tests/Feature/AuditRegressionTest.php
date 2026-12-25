<?php

namespace Tests\Feature;

use App\Models\Camera;
use App\Models\Incident;
use App\Models\LabelRecord;
use App\Models\StaffProfile;
use App\Models\User;
use App\Services\SlmMatcher;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class AuditRegressionTest extends TestCase
{
    use RefreshDatabase;

    private array $ingest;

    protected function setUp(): void
    {
        parent::setUp();
        config(['cctv.ingest_token' => str_repeat('r', 64), 'cctv.slm_token' => 'slm-token', 'cctv.slm_base_url' => 'https://slm.test',
            'cctv.slm_lookup_path' => '/lookup', 'cctv.slm_sync_path' => '/sync', 'cctv.slm_auto_sync' => true]);
        $this->ingest = ['X-CCTV-Ingest-Token' => str_repeat('r', 64), 'Accept' => 'application/json'];
        Storage::fake('local');
        Queue::fake();
    }

    private function image(): UploadedFile
    {
        return UploadedFile::fake()->createWithContent('a.png', base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8B9ZkAAAAASUVORK5CYII='));
    }

    private function camera(): Camera
    {
        return Camera::create(['name' => 'A', 'location' => 'Toko', 'stream_env_key' => 'CCTV_CAMERA_1_URL', 'zones_approved_at' => now()]);
    }

    private function user(bool $admin): User
    {
        $user = User::factory()->create();
        $user->forceFill(['is_admin' => $admin])->save();
        return $user;
    }

    private function label(array $data): LabelRecord
    {
        return LabelRecord::create($data + ['camera_id' => $this->camera()->id, 'field_one' => '061026-23', 'field_two' => 'TK A', 'field_three' => 'MJ',
            'confidence' => 1, 'first_seen_at' => now()->subSeconds(40), 'last_seen_at' => now()]);
    }

    public function test_dwell_time_is_positive_and_operator_confirmation_is_kept(): void
    {
        config(['cctv.auto_sync_packing' => true, 'cctv.min_dwell_seconds' => 30]);
        Http::fake(['slm.test/*' => Http::response(['matched' => true, 'reference' => 'S-1'])]);
        $label = $this->label(['review_status' => 'confirmed']);
        app(SlmMatcher::class)->match($label);
        $this->assertNotNull($label->fresh()->packing_completed_at);
        $this->assertSame('confirmed', $label->fresh()->review_status);
    }

    public function test_auto_verified_label_is_retried_by_auto_sync(): void
    {
        $label = $this->label(['review_status' => 'auto_verified', 'slm_status' => 'matched', 'slm_sync_status' => 'not_ready']);
        $this->artisan('cctv:auto-sync')->assertSuccessful();
        $this->assertSame('queued', $label->fresh()->slm_sync_status);
    }

    public function test_only_admin_replaces_reference_image(): void
    {
        $camera = $this->camera();
        $this->actingAs($this->user(false))->post("/cameras/{$camera->id}/reference", ['image' => $this->image()])->assertForbidden();
        $this->assertNotNull($camera->fresh()->zones_approved_at);
        $this->actingAs($this->user(true))->post("/cameras/{$camera->id}/reference", ['image' => $this->image()])->assertRedirect();
    }

    public function test_repeated_candidate_upload_creates_one_profile(): void
    {
        $data = ['face_key' => 'abc', 'embeddings' => json_encode([array_fill(0, 128, 0.08)]), 'first_seen_at' => now()->toIso8601String()];
        $first = $this->post('/api/ingest/people/candidates', $data + ['photo' => $this->image()], $this->ingest)->assertCreated()->json('id');
        $this->post('/api/ingest/people/candidates', $data + ['photo' => $this->image()], $this->ingest)->assertOk()->assertJson(['id' => $first]);
        $this->assertSame(1, StaffProfile::count());
    }

    public function test_api_review_resolves_incident_and_logout_removes_device(): void
    {
        $user = $this->user(true);
        $user->forceFill(['password' => 'rahasia-panjang-1'])->save();
        $token = $this->postJson('/api/login', ['email' => $user->email, 'password' => 'rahasia-panjang-1'])->assertOk()->json('token');
        $auth = ['Authorization' => "Bearer {$token}"];
        $incident = Incident::create(['camera_id' => $this->camera()->id, 'type' => 'camera_offline', 'status' => 'needs_review', 'reason' => 'x',
            'occurred_at' => now(), 'dedupe_key' => 'k']);
        $this->postJson("/api/incidents/{$incident->id}/review", ['status' => 'dismissed'], $auth)->assertOk();
        $this->assertNotNull($incident->fresh()->resolved_at);

        $this->postJson('/api/devices', ['token' => 'hp-1', 'platform' => 'android'], $auth)->assertOk();
        $this->postJson('/api/logout', ['device_token' => 'hp-1'], $auth)->assertNoContent();
        $this->assertSame(0, DB::table('device_tokens')->count());
    }
}

<?php

namespace Tests\Feature;

use App\Models\Camera;
use App\Models\ShopMoment;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class ShopMomentTest extends TestCase
{
    use RefreshDatabase;

    private array $slm = ['X-SLM-Token' => 'slm-token'];
    private Camera $camera;

    protected function setUp(): void
    {
        parent::setUp();
        config(['cctv.ingest_token' => str_repeat('p', 64), 'cctv.slm_token' => 'slm-token']);
        Storage::fake('local');
        $this->camera = Camera::create(['name' => 'Camera 12', 'location' => 'Toko Depan', 'stream_env_key' => 'CCTV_CAMERA_12_URL']);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function send(string $kind, string $at, array $headers = [])
    {
        return $this->post('/api/ingest/people/moments', ['kind' => $kind, 'camera_id' => $this->camera->id, 'people' => 5, 'taken_at' => $at,
            'photo' => UploadedFile::fake()->createWithContent('toko.jpg', base64_decode(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8B9ZkAAAAASUVORK5CYII='))],
            $headers ?: ['X-CCTV-Ingest-Token' => str_repeat('p', 64), 'Accept' => 'application/json']);
    }

    public function test_photo_is_stored_once_listed_by_wib_date_and_deleted_with_its_file(): void
    {
        $id = $this->send('open', '2026-12-27T07:05:00+07:00')->assertCreated()->json('id');
        $this->send('open', '2026-12-27T07:30:00+07:00')->assertOk()->assertJson(['id' => $id]);
        $this->send('busy', '2026-12-27T10:00:00+07:00')->assertCreated();
        $this->send('busy', '2026-12-27T10:31:00+07:00')->assertCreated();
        $this->send('open', '2026-12-28T06:59:00+07:00')->assertCreated();
        $this->send('lain', '2026-12-28T07:00:00+07:00')->assertUnprocessable();
        $this->assertCount(4, Storage::disk('local')->allFiles('cctv/moments'));

        $this->getJson('/api/v1/slm/people/moments?from=2026-12-27&to=2026-12-27', $this->slm)->assertOk()->assertJsonCount(3, 'moments')
            ->assertJsonPath('moments.2.kind', 'open')->assertJsonPath('moments.2.camera.location', 'Toko Depan')->assertJsonMissingPath('moments.0.photo_path');
        $this->get("/api/v1/slm/people/moments/{$id}/photo", $this->slm)->assertOk();
        $this->deleteJson("/api/v1/slm/people/moments/{$id}", [], $this->slm)->assertOk();
        $this->assertCount(3, Storage::disk('local')->allFiles('cctv/moments'));
        $this->get("/api/v1/slm/people/moments/{$id}/photo", $this->slm)->assertNotFound();
    }

    public function test_needs_tokens_and_old_photos_are_pruned(): void
    {
        $this->send('open', '2026-12-27T07:05:00+07:00', ['Accept' => 'application/json'])->assertUnauthorized();
        $this->getJson('/api/v1/slm/people/moments?from=2026-12-27&to=2026-12-27')->assertUnauthorized();
        $this->send('open', '2026-12-27T07:05:00+07:00')->assertCreated();
        $this->send('open', '2027-01-20T07:05:00+07:00')->assertCreated();
        Carbon::setTestNow('2027-01-28 03:00:00');
        $this->artisan('cctv:prune-storage')->assertSuccessful();
        $this->assertSame(1, ShopMoment::count());
        $this->assertCount(1, Storage::disk('local')->allFiles('cctv/moments'));
    }
}

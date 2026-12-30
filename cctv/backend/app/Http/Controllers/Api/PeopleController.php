<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Jobs\SendSlmWebhookNotification;
use App\Models\Camera;
use App\Models\PeopleEvent;
use App\Models\StaffProfile;
use App\Services\PeopleReport;
use Carbon\CarbonImmutable;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;

class PeopleController extends Controller
{
    /** Denyut dari people_worker, dijawab dengan daftar wajah staf dan zona terbaru. */
    public function sync(Request $request)
    {
        $data = $request->validate(['active' => 'required|boolean', 'faces_ready' => 'required|boolean',
            'cameras' => 'present|array|max:32', 'cameras.*' => 'integer',
            'watching' => 'sometimes|array', 'watching.faces' => 'required_with:watching|integer|min:0', 'watching.longest_minutes' => 'required_with:watching|integer|min:0',
            'staff_seen' => 'sometimes|array|max:200', 'staff_seen.*.staff_id' => 'required|integer',
            'staff_seen.*.camera_id' => 'required|integer', 'staff_seen.*.at' => 'required|date']);
        Cache::put(PeopleReport::WORKER_CACHE_KEY, ['at' => now()->toIso8601String(),
            'faces_ready' => $data['faces_ready'], 'cameras' => array_map('intval', $data['cameras']),
            'watching' => $data['watching'] ?? null, 'staff_seen' => $data['staff_seen'] ?? []], now()->addDay());
        // Kanal tambahan tidak punya heartbeat sendiri; last_seen_at dibiarkan kosong supaya tidak ikut alarm "kamera offline".
        Camera::whereNull('last_seen_at')->whereIn('id', $data['cameras'])->update(['frame_at' => now()]);

        return response()->json([
            'staff' => StaffProfile::ready()->get()->map(fn ($p) => ['id' => $p->id, 'role' => $p->role, 'embeddings' => $p->embeddings]),
            'cameras' => Camera::orderBy('id')->get(['id', 'stream_env_key', 'zones']),
            'enroll' => StaffProfile::where('status', StaffProfile::ENROLLING)->orderBy('id')->limit(5)->pluck('id'),
        ]);
    }

    /** Owner mendaftarkan wajah karyawan dari foto. AI membacanya di sinkron berikutnya. */
    public function enroll(Request $request)
    {
        $request->merge(['name' => trim((string) $request->input('name'))]);
        $data = $request->validate($this->identityRules() + ['photo' => 'required|image|mimes:jpeg,png,webp|max:4096']);
        $profile = StaffProfile::create(['name' => $data['name'], 'role' => $data['role'], 'status' => StaffProfile::ENROLLING, 'embeddings' => [],
            'photo_path' => $request->file('photo')->store('cctv/staff', 'local')]);

        return response()->json(['staff' => $profile], 201);
    }

    /** Hasil baca AI. Foto asli diganti potongan wajahnya, atau dihapus kalau tidak bisa dipakai. */
    public function enrolled(Request $request, StaffProfile $profile)
    {
        $request->merge(['embeddings' => json_decode((string) $request->input('embeddings', '[]'), true)]);
        $data = $request->validate(['error' => ['nullable', Rule::in(StaffProfile::ENROLL_ERRORS)], 'photo' => 'required_without:error|image|max:1024',
            'embeddings' => 'required_without:error|array|max:8', 'embeddings.*' => 'required|array|size:128', 'embeddings.*.*' => 'required|numeric|between:-1,1']);
        abort_unless($profile->status === StaffProfile::ENROLLING, 409);
        $original = $profile->photo_path;
        if (isset($data['error'])) {
            $profile->update(['status' => $data['error'], 'photo_path' => null]);
        } else {
            $profile->update(['embeddings' => $data['embeddings'], 'photo_path' => $request->file('photo')->store('cctv/staff', 'local')]);
            $this->assign($profile, ['name' => $profile->name, 'role' => $profile->role]);
        }
        Storage::disk('local')->delete((string) $original);

        return response()->json(['ok' => true]);
    }

    private function identityRules(): array
    {
        return ['name' => 'required|string|max:80', 'role' => ['required', Rule::in(StaffProfile::ROLES)]];
    }

    public function events(Request $request)
    {
        $data = $request->validate([
            'events' => 'required|array|max:100',
            'events.*.source_event_id' => 'required|uuid',
            'events.*.type' => ['required', Rule::in(PeopleEvent::TYPES)],
            'events.*.camera_id' => 'nullable|integer',
            'events.*.staff_id' => 'nullable|integer',
            'events.*.seconds' => 'required|integer|between:0,86400',
            'events.*.idle_seconds' => 'nullable|integer|between:0,86400',
            'events.*.verified' => 'required|boolean',
            'events.*.started_at' => 'required|date',
            'events.*.ended_at' => 'required|date',
        ]);
        $cameras = Camera::pluck('id')->flip();
        $staff = StaffProfile::pluck('id')->flip();
        // Kejadian milik profil yang sudah dihapus tidak boleh berubah menjadi "belum bernama".
        $known = array_filter($data['events'], fn ($e) => empty($e['staff_id']) || $staff->has($e['staff_id']));
        $rows = array_map(fn ($e) => [
            'source_event_id' => $e['source_event_id'], 'type' => $e['type'],
            'camera_id' => isset($e['camera_id']) && $cameras->has($e['camera_id']) ? $e['camera_id'] : null,
            'staff_profile_id' => $e['staff_id'] ?? null,
            'seconds' => $e['seconds'], 'idle_seconds' => min($e['seconds'], $e['idle_seconds'] ?? 0), 'verified' => $e['verified'],
            'started_at' => CarbonImmutable::parse($e['started_at'])->utc(), 'ended_at' => CarbonImmutable::parse($e['ended_at'])->utc(),
        ], array_values($known));

        return response()->json(['saved' => PeopleEvent::insertOrIgnore($rows)]);
    }

    public function candidate(Request $request)
    {
        $request->merge(['embeddings' => json_decode((string) $request->input('embeddings'), true)]);
        $data = $request->validate([
            'embeddings' => 'required|array|min:1|max:8', 'embeddings.*' => 'required|array|size:128', 'embeddings.*.*' => 'required|numeric|between:-1,1',
            'first_seen_at' => 'required|date', 'photo' => 'required|image|max:1024', 'face_key' => 'nullable|string|max:64',
        ]);
        // Jawaban yang hilang di jaringan membuat pekerja mengirim ulang; wajah yang sama tidak boleh jadi dua profil.
        $seen = isset($data['face_key']) ? 'people-candidate:'.$data['face_key'] : null;
        if ($seen && ($id = Cache::get($seen))) {
            return response()->json(['id' => $id]);
        }
        $profile = StaffProfile::create([
            'status' => 'candidate', 'embeddings' => $data['embeddings'],
            'photo_path' => $request->file('photo')->store('cctv/staff', 'local'),
            'first_seen_at' => CarbonImmutable::parse($data['first_seen_at'])->utc(),
        ]);
        if ($seen) {
            Cache::put($seen, $profile->id, now()->addDay());
        }
        SendSlmWebhookNotification::dispatch([
            'event_id' => "cctv_staff_{$profile->id}", 'event_type' => 'staff_candidate', 'severity' => 'info',
            'title' => 'Wajah baru perlu diberi nama',
            'message' => 'Satu orang sudah lebih dari 2 jam di toko. Beri nama kalau dia staf, atau hapus kalau bukan.',
            'occurred_at' => now()->toIso8601String(), 'data' => ['staff_id' => $profile->id],
        ])->onQueue('alerts');

        return response()->json(['id' => $profile->id], 201);
    }

    public function report(Request $request, PeopleReport $report)
    {
        $data = $request->validate(['from' => 'required|date_format:Y-m-d', 'to' => 'required|date_format:Y-m-d|after_or_equal:from']);
        $from = CarbonImmutable::parse($data['from'], 'Asia/Jakarta');
        $to = CarbonImmutable::parse($data['to'], 'Asia/Jakarta');
        abort_if($from->diffInDays($to) > 92, 422, 'Rentang laporan paling lama 93 hari.');

        return response()->json($report->build($from, $to));
    }

    public function staff()
    {
        return response()->json(['staff' => StaffProfile::orderByRaw("status = 'candidate' desc")->orderBy('name')->orderBy('id')->get()]);
    }

    /** Memberi nama. Nama yang sudah ada berarti orang yang sama: contoh wajah dan catatannya digabung. */
    public function update(Request $request, StaffProfile $profile)
    {
        $request->merge(['name' => trim((string) $request->input('name'))]);
        $data = $request->validate($this->identityRules());
        abort_unless(in_array($profile->status, ['candidate', 'active'], true), 409, 'Wajah ini belum terbaca.');
        [$staff, $merged] = $this->assign($profile, $data);

        return response()->json(['staff' => $staff, 'merged' => $merged]);
    }

    private function assign(StaffProfile $profile, array $data): array
    {
        $same = StaffProfile::where('status', 'active')->where('id', '!=', $profile->id)
            ->whereRaw('lower(name) = ?', [mb_strtolower($data['name'])])->first();

        return DB::transaction(function () use ($profile, $data, $same) {
            if (!$same) {
                $profile->update($data + ['status' => 'active']);
                return [$profile, false];
            }
            $same->update(['role' => $data['role'],
                'embeddings' => array_slice(array_merge($same->embeddings, $profile->embeddings), -StaffProfile::MAX_EMBEDDINGS)]);
            PeopleEvent::where('staff_profile_id', $profile->id)->update(['staff_profile_id' => $same->id]);
            $profile->delete();
            return [$same, true];
        });
    }

    /** Menghapus wajah, foto, dan catatan pribadi orang itu. */
    public function destroy(StaffProfile $profile)
    {
        DB::transaction(function () use ($profile) {
            PeopleEvent::where('staff_profile_id', $profile->id)->delete();
            $profile->delete();
        });
        return response()->json(['ok' => true]);
    }

    public function photo(StaffProfile $profile)
    {
        abort_unless($profile->photo_path && Storage::disk('local')->exists($profile->photo_path), 404);
        return Storage::disk('local')->response($profile->photo_path, null, ['Cache-Control' => 'private, no-store']);
    }
}

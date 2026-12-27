<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ShopMoment;
use Carbon\CarbonImmutable;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;

class ShopMomentController extends Controller
{
    public function store(Request $request)
    {
        $data = $request->validate(['kind' => ['required', Rule::in(ShopMoment::KINDS)], 'camera_id' => 'required|integer|exists:cameras,id',
            'people' => 'required|integer|between:0,500', 'taken_at' => 'required|date', 'photo' => 'required|image|max:2048']);
        $taken = CarbonImmutable::parse($data['taken_at']);
        $key = "{$data['kind']}:{$data['camera_id']}:".($data['kind'] === 'busy' ? $taken->getTimestamp() : $taken->timezone('Asia/Jakarta')->toDateString());
        if ($existing = ShopMoment::where('dedupe_key', $key)->first()) {
            return response()->json(['id' => $existing->id]);
        }
        $moment = ShopMoment::create(['kind' => $data['kind'], 'camera_id' => $data['camera_id'], 'people' => $data['people'],
            'taken_at' => $taken->utc(), 'dedupe_key' => $key, 'photo_path' => $request->file('photo')->store('cctv/moments', 'local')]);

        return response()->json(['id' => $moment->id], 201);
    }

    public function index(Request $request)
    {
        $data = $request->validate(['from' => 'required|date_format:Y-m-d', 'to' => 'required|date_format:Y-m-d|after_or_equal:from']);
        $from = CarbonImmutable::parse($data['from'], 'Asia/Jakarta')->startOfDay()->utc();
        $to = CarbonImmutable::parse($data['to'], 'Asia/Jakarta')->endOfDay()->utc();

        return response()->json(['moments' => ShopMoment::with('camera:id,name,location')->whereBetween('taken_at', [$from, $to])
            ->latest('taken_at')->latest('id')->limit(60)->get()]);
    }

    public function photo(ShopMoment $moment)
    {
        abort_unless(Storage::disk('local')->exists($moment->photo_path), 404);
        return Storage::disk('local')->response($moment->photo_path, null, ['Cache-Control' => 'private, no-store']);
    }

    public function destroy(ShopMoment $moment)
    {
        $moment->delete();
        return response()->json(['ok' => true]);
    }
}

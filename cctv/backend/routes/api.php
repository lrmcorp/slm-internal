<?php

use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\CctvController;
use App\Http\Controllers\Api\IngestController;
use Illuminate\Support\Facades\Route;
use App\Http\Controllers\Api\PeopleController;
use App\Http\Controllers\Api\PresenceController;
use App\Http\Controllers\Api\ShopMomentController;

Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:5,1');

Route::prefix('ingest')->middleware('cctv.ingest')->group(function () {
    Route::get('/cameras/{camera}/config', [IngestController::class, 'config']);
    Route::post('/people/sync', [PeopleController::class, 'sync']);
    Route::post('/people/events', [PeopleController::class, 'events']);
    Route::post('/people/candidates', [PeopleController::class, 'candidate']);
    Route::get('/people/enroll/{profile}/photo', [PeopleController::class, 'photo']);
    Route::post('/people/enroll/{profile}', [PeopleController::class, 'enrolled']);
    Route::post('/people/moments', [ShopMomentController::class, 'store']);
    Route::post('/cameras/{camera}/observations', [PresenceController::class, 'ingest']);
    Route::post('/cameras/{camera}/heartbeat', [IngestController::class, 'heartbeat']);
    Route::post('/cameras/{camera}/labels', [IngestController::class, 'label']);
    Route::post('/cameras/{camera}/incidents', [IngestController::class, 'incident']);
    Route::post('/cameras/{camera}/guard', [IngestController::class, 'guard']);
    Route::post('/cameras/{camera}/incidents/{sourceEventId}/clip', [IngestController::class, 'clip']);
});

Route::middleware('api.token')->group(function () {
    Route::post('/logout', [AuthController::class, 'logout']);
    Route::post('/devices', [AuthController::class, 'device']);
    Route::get('/reports/presence', [PresenceController::class, 'reports']);
    Route::post('/presence/{track}/classification', [PresenceController::class, 'classify']);
    Route::put('/cameras/{camera}/presence-settings', [PresenceController::class, 'settings']);
    Route::get('/cameras/{camera}/live/{file}', [PresenceController::class, 'video']);
    Route::get('/cameras/{camera}/live-frame', [PresenceController::class, 'live']);
    Route::get('/cameras/{camera}/stream', [PresenceController::class, 'stream']);
    Route::get('/cameras', [CctvController::class, 'cameras']);
    Route::post('/cameras', [CctvController::class, 'createCamera']);
    Route::post('/cameras/{camera}/reference', [CctvController::class, 'uploadReference']);
    Route::put('/cameras/{camera}/zones', [CctvController::class, 'zones']);
    Route::post('/cameras/{camera}/zones/approve', [CctvController::class, 'approveZones']);
    Route::get('/labels', [CctvController::class, 'labels']);
    Route::get('/labels/{label}', [CctvController::class, 'label']);
    Route::post('/labels/{label}/packing-complete', [\App\Http\Controllers\PackingController::class, 'complete']);
    Route::post('/labels/{label}/review', [CctvController::class, 'reviewLabel']);
    Route::get('/incidents', [CctvController::class, 'incidents']);
    Route::get('/incidents/{incident}', [CctvController::class, 'incident']);
    Route::post('/incidents/{incident}/review', [CctvController::class, 'review']);
    Route::match(['get', 'put'], '/notification-rules', [CctvController::class, 'rules']);
    Route::get('/evidence/{kind}/{id}', [CctvController::class, 'evidence']);
});

Route::prefix('v1/slm')->middleware('slm.auth')->group(function () {
    Route::get('/status', [\App\Http\Controllers\Api\SlmExternalController::class, 'status']);
    Route::get('/cameras/{camera}/stream', [PresenceController::class, 'stream']);
    Route::get('/cameras/{camera}/live-frame', [PresenceController::class, 'live']);
    Route::get('/cameras/{camera}/live/{file}', [PresenceController::class, 'video']);
    Route::get('/invoices/{invoice}', [\App\Http\Controllers\Api\SlmExternalController::class, 'invoice'])->where('invoice', '.*');
    Route::get('/events', [\App\Http\Controllers\Api\SlmExternalController::class, 'events']);
    Route::get('/packing/summary', [\App\Http\Controllers\Api\SlmExternalController::class, 'packingSummary']);
    Route::get('/people/report', [PeopleController::class, 'report']);
    Route::get('/people/moments', [ShopMomentController::class, 'index']);
    Route::get('/people/moments/{moment}/photo', [ShopMomentController::class, 'photo']);
    Route::delete('/people/moments/{moment}', [ShopMomentController::class, 'destroy']);
    Route::get('/people/staff', [PeopleController::class, 'staff']);
    Route::post('/people/staff', [PeopleController::class, 'enroll']);
    Route::put('/people/staff/{profile}', [PeopleController::class, 'update']);
    Route::delete('/people/staff/{profile}', [PeopleController::class, 'destroy']);
    Route::get('/people/staff/{profile}/photo', [PeopleController::class, 'photo']);
    Route::post('/announce', [\App\Http\Controllers\Api\SlmExternalController::class, 'announce']);
    Route::match(['GET', 'OPTIONS'], '/evidence/{kind}/{id}', [\App\Http\Controllers\Api\SlmExternalController::class, 'evidence']);
});

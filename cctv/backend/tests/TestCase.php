<?php

namespace Tests;

use App\Jobs\MatchLabelToSlm;
use App\Models\LabelRecord;
use App\Services\SlmMatcher;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Support\Facades\Http;

abstract class TestCase extends BaseTestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        // Tes tidak boleh menghubungi server sungguhan bila ada alamat yang lupa dipalsukan.
        Http::preventStrayRequests();
    }

    /** Pencocokan ERP berjalan di antrean; tes dengan Queue::fake() menjalankannya manual. */
    protected function runMatchJob(LabelRecord $label, int $dwell = 0): LabelRecord
    {
        (new MatchLabelToSlm($label->id, $dwell))->handle(app(SlmMatcher::class));
        return $label->fresh();
    }
}

<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Hanya staf dan calon staf (terlihat lebih dari 2 jam). Wajah customer tidak pernah sampai ke sini.
        Schema::create('staff_profiles', function (Blueprint $table) {
            $table->id();
            $table->string('name', 80)->nullable();
            $table->string('role', 20)->nullable();
            $table->string('status', 20)->default('candidate')->index();
            $table->json('embeddings');
            $table->string('photo_path')->nullable();
            $table->timestamp('first_seen_at')->nullable();
            $table->timestamps();
        });

        Schema::create('people_events', function (Blueprint $table) {
            $table->id();
            $table->uuid('source_event_id')->unique();
            $table->string('type', 20);
            $table->foreignId('camera_id')->nullable()->constrained()->nullOnDelete();
            $table->foreignId('staff_profile_id')->nullable()->constrained()->nullOnDelete();
            $table->unsignedInteger('seconds')->default(0);
            $table->unsignedInteger('idle_seconds')->default(0);
            $table->boolean('verified')->default(false);
            $table->timestamp('started_at');
            $table->timestamp('ended_at');
            $table->index(['type', 'started_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('people_events');
        Schema::dropIfExists('staff_profiles');
    }
};

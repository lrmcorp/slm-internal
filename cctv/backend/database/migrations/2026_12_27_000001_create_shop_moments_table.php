<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('shop_moments', function (Blueprint $table) {
            $table->id();
            $table->string('kind', 10);
            $table->foreignId('camera_id')->nullable()->constrained()->nullOnDelete();
            $table->unsignedSmallInteger('people')->default(0);
            $table->string('photo_path');
            $table->timestamp('taken_at')->index();
            // Foto yang sama terkirim ulang, atau pekerja dimulai ulang di hari yang sama, tidak menjadi foto ganda.
            $table->string('dedupe_key', 80)->unique();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('shop_moments');
    }
};

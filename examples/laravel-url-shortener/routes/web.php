<?php

declare(strict_types=1);

use App\Http\Controllers\RedirectController;
use Illuminate\Support\Facades\Route;

Route::get('/r/{slug}', RedirectController::class)
    ->where('slug', '[A-Za-z0-9]{1,12}')
    ->name('links.redirect');

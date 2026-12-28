<?php

use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\WalletController;
use App\Http\Middleware\SandboxOnly;
use Illuminate\Support\Facades\Route;

Route::middleware(SandboxOnly::class)->group(function (): void {
    Route::post('/register', [AuthController::class, 'register'])->middleware('throttle:10,1');
    Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:10,1');

    Route::middleware('auth:sanctum')->group(function (): void {
        Route::post('/logout', [AuthController::class, 'logout']);
        Route::get('/dashboard', [AuthController::class, 'dashboard']);
        Route::put('/profile', [AuthController::class, 'updateProfile']);
        Route::get('/transactions', [WalletController::class, 'transactions']);
        Route::post('/wallet/deposits', [WalletController::class, 'deposit']);
        Route::post('/wallet/transfers', [WalletController::class, 'transfer']);
        Route::post('/wallet/bills', [WalletController::class, 'bill']);
    });
});

<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class WalletController extends Controller
{
    public function transactions(Request $request): JsonResponse
    {
        $wallet = $this->walletFor($request->user());

        return response()->json([
            'transactions' => $wallet->transactions()
                ->latest('id')
                ->limit(100)
                ->get()
                ->map(fn (WalletTransaction $transaction) => $this->serialize($transaction)),
        ]);
    }

    public function deposit(Request $request): JsonResponse
    {
        $data = $request->validate([
            'provider' => ['required', 'string', 'max:80'],
            'destination' => ['required', 'string', 'max:32'],
            'amount' => ['required', 'integer', 'min:1000', 'max:5000000'],
        ]);

        return $this->recordMovement(
            $request->user(),
            'deposit',
            'Wallet top-up',
            $data['provider'].' · Sandbox top-up',
            (int) $data['amount'],
            0,
            true,
        );
    }

    public function transfer(Request $request): JsonResponse
    {
        $data = $request->validate([
            'recipient' => ['required', 'string', 'max:120'],
            'channel' => ['required', 'in:mobile,bank'],
            'provider' => ['required', 'string', 'max:80'],
            'destination' => ['required', 'string', 'max:32'],
            'amount' => ['required', 'integer', 'min:1000', 'max:5000000'],
        ]);

        $amount = (int) $data['amount'];
        $fee = $data['channel'] === 'bank'
            ? 500
            : min(1200, max(50, (int) round($amount / 100)));
        $destinationType = $data['channel'] === 'bank' ? 'Bank transfer' : 'Mobile wallet';

        return $this->recordMovement(
            $request->user(),
            'sent',
            trim($data['recipient']),
            $data['provider'].' · '.$destinationType,
            $amount,
            $fee,
            false,
        );
    }

    public function bill(Request $request): JsonResponse
    {
        $data = $request->validate([
            'provider' => ['required', 'string', 'max:120'],
            'reference' => ['required', 'string', 'max:80'],
            'amount' => ['required', 'integer', 'min:1000', 'max:5000000'],
        ]);

        return $this->recordMovement(
            $request->user(),
            'bill',
            trim($data['provider']),
            'Sandbox bill payment · '.$this->mask($data['reference']),
            (int) $data['amount'],
            500,
            false,
        );
    }

    private function recordMovement(
        User $user,
        string $kind,
        string $title,
        string $detail,
        int $amount,
        int $fee,
        bool $credit,
    ): JsonResponse {
        [$wallet, $transaction] = DB::transaction(function () use (
            $user,
            $kind,
            $title,
            $detail,
            $amount,
            $fee,
            $credit,
        ): array {
            $wallet = $this->walletFor($user, lock: true);
            $total = $amount + $fee;

            if (! $credit && $wallet->balance < $total) {
                throw ValidationException::withMessages([
                    'amount' => ['Insufficient sandbox wallet balance for this amount and fee.'],
                ]);
            }

            $wallet->balance += $credit ? $amount : -$total;
            $wallet->save();

            $transaction = $wallet->transactions()->create([
                'kind' => $kind,
                'title' => $title,
                'detail' => $detail,
                'amount' => $amount,
                'fee' => $fee,
                'status' => 'Simulated',
            ]);

            return [$wallet, $transaction];
        });

        return response()->json([
            'transaction' => $this->serialize($transaction),
            'wallet' => ['balance' => $wallet->balance, 'currency' => 'TZS'],
        ], 201);
    }

    private function walletFor(User $user, bool $lock = false): Wallet
    {
        $wallet = $user->wallet()->firstOrCreate([], ['balance' => 0]);

        return $lock
            ? Wallet::query()->whereKey($wallet->id)->lockForUpdate()->firstOrFail()
            : $wallet;
    }

    private function serialize(WalletTransaction $transaction): array
    {
        return [
            'id' => sprintf('TX-%06d', $transaction->id),
            'title' => $transaction->title,
            'detail' => $transaction->detail,
            'amount' => $transaction->amount,
            'fee' => $transaction->fee,
            'kind' => $transaction->kind,
            'status' => $transaction->status,
            'date' => $transaction->created_at->format('d M Y, H:i'),
            'at' => $transaction->created_at->toIso8601String(),
        ];
    }

    private function mask(string $value): string
    {
        $digits = preg_replace('/\\D/', '', $value) ?? '';

        return '••••'.substr($digits, -4);
    }
}

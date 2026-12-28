<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

#[Fillable(['wallet_id', 'kind', 'title', 'detail', 'amount', 'fee', 'status'])]
class WalletTransaction extends Model
{
    protected function casts(): array
    {
        return [
            'amount' => 'integer',
            'fee' => 'integer',
        ];
    }

    public function wallet(): BelongsTo
    {
        return $this->belongsTo(Wallet::class);
    }
}

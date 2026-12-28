<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AirLipaApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_registration_returns_a_sandbox_session_and_empty_wallet(): void
    {
        $response = $this->postJson('/api/register', [
            'name' => 'Neema Joseph',
            'email' => 'neema@example.com',
            'phone' => '+255754000111',
            'password' => 'password123',
            'password_confirmation' => 'password123',
        ]);

        $response
            ->assertCreated()
            ->assertJsonPath('user.name', 'Neema Joseph')
            ->assertJsonPath('user.phone', '+255754000111')
            ->assertJsonPath('wallet.balance', 0)
            ->assertJsonPath('transactions', []);

        $this->assertDatabaseHas('users', ['email' => 'neema@example.com']);
        $this->assertDatabaseHas('wallets', ['balance' => 0]);
    }

    public function test_login_accepts_email_or_phone_and_logout_revokes_the_token(): void
    {
        $user = User::factory()->create(['phone' => '+255754000111']);

        $login = $this->postJson('/api/login', [
            'identifier' => $user->phone,
            'password' => 'password',
        ])->assertOk();

        $token = $login->json('token');
        $this->withToken($token)->getJson('/api/dashboard')->assertOk();
        $this->withToken($token)->postJson('/api/logout')->assertOk();
        $this->withToken($token)->getJson('/api/dashboard')->assertUnauthorized();
    }

    public function test_authenticated_user_can_update_their_account_profile(): void
    {
        $user = User::factory()->create(['phone' => '+255754000111']);
        $token = $user->createToken('test')->plainTextToken;

        $this->withToken($token)->putJson('/api/profile', [
            'name' => 'Neema Joseph',
            'email' => $user->email,
            'phone' => '+255 713 004 551',
        ])->assertOk()
            ->assertJsonPath('user.name', 'Neema Joseph')
            ->assertJsonPath('user.phone', '+255713004551');

        $this->assertDatabaseHas('users', [
            'id' => $user->id,
            'phone' => '+255713004551',
        ]);
    }

    public function test_sandbox_deposits_transfers_and_bills_persist_with_server_calculated_fees(): void
    {
        $user = User::factory()->create();
        $token = $user->createToken('test')->plainTextToken;

        $this->withToken($token)->postJson('/api/wallet/deposits', [
            'provider' => 'M-PESA',
            'destination' => '+255754000111',
            'amount' => 100000,
        ])->assertCreated()
            ->assertJsonPath('wallet.balance', 100000)
            ->assertJsonPath('transaction.status', 'Simulated');

        $this->withToken($token)->postJson('/api/wallet/transfers', [
            'recipient' => 'Asha Mushi',
            'channel' => 'mobile',
            'provider' => 'M-PESA',
            'destination' => '+255754000222',
            'amount' => 75000,
        ])->assertCreated()
            ->assertJsonPath('wallet.balance', 24250)
            ->assertJsonPath('transaction.fee', 750)
            ->assertJsonPath('transaction.kind', 'sent');

        $this->withToken($token)->postJson('/api/wallet/bills', [
            'provider' => 'TANESCO - Electricity (LUKU)',
            'reference' => '0420 6812',
            'amount' => 20000,
        ])->assertCreated()
            ->assertJsonPath('wallet.balance', 3750)
            ->assertJsonPath('transaction.fee', 500)
            ->assertJsonPath('transaction.status', 'Simulated');

        $this->assertDatabaseCount('wallet_transactions', 3);
    }

    public function test_wallet_rejects_spending_more_than_the_balance(): void
    {
        $user = User::factory()->create();
        $token = $user->createToken('test')->plainTextToken;

        $this->withToken($token)->postJson('/api/wallet/transfers', [
            'recipient' => 'Asha Mushi',
            'channel' => 'bank',
            'provider' => 'NMB Bank',
            'destination' => '0123456789',
            'amount' => 1000,
        ])->assertUnprocessable()
            ->assertJsonValidationErrors('amount');

        $this->assertDatabaseCount('wallet_transactions', 0);
    }
}

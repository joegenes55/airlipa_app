# AirLipa sandbox API

This Laravel service backs mobile account registration/login, account summary, wallet history, and
simulated top-up, transfer, and bill-payment ledger entries. **It does not integrate with any
financial institution or move real money.** Sandbox routes are available only when `APP_ENV` is
`local` or `testing`; they return HTTP 403 in other environments.

## Run locally

Requirements: PHP 8.3+, Composer, and the dependencies in `vendor/`.

```powershell
php artisan migrate
php artisan serve --host 0.0.0.0 --port 8000
```

The app's API URL is selected in `../src/api.ts`: Android emulator uses `10.0.2.2`, while iOS
simulator uses loopback. For a physical device, replace that host with the development computer's
LAN IP and keep both devices on the same trusted network. Do not expose this sandbox service to the
public internet.

Create a sandbox account in the app. It starts with a zero balance; the simulated top-up flow adds
ledger balance without contacting the selected operator. Verification codes are not sent; the UI
accepts any six digits in sandbox mode.

## API

All paths are prefixed with `/api`.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/register` | No | Create an account and empty wallet; returns a bearer token and dashboard |
| POST | `/login` | No | Sign in by email or Tanzanian phone number |
| GET | `/dashboard` | Bearer token | Return account, TZS balance, and recent transactions |
| PUT | `/profile` | Bearer token | Update name, email, and Tanzanian phone number |
| GET | `/transactions` | Bearer token | Return recent wallet ledger entries |
| POST | `/logout` | Bearer token | Revoke the current Sanctum token |
| POST | `/wallet/deposits` | Bearer token | Record a simulated credit |
| POST | `/wallet/transfers` | Bearer token | Record a simulated debit and server-calculated fee |
| POST | `/wallet/bills` | Bearer token | Record a simulated bill debit and TZS 500 fee |

Wallet changes and ledger entries are committed in one database transaction. Spending is rejected
when the available sandbox balance cannot cover the amount and fee. Sandbox transaction status is
`Simulated`; it is not evidence that an external payment was made.

Run the backend tests with:

```powershell
php artisan test
```

---

<p align="center"><a href="https://laravel.com" target="_blank"><img src="https://raw.githubusercontent.com/laravel/art/master/logo-lockup/5%20SVG/2%20CMYK/1%20Full%20Color/laravel-logolockup-cmyk-red.svg" width="400" alt="Laravel Logo"></a></p>

<p align="center">
<a href="https://github.com/laravel/framework/actions"><img src="https://github.com/laravel/framework/workflows/tests/badge.svg" alt="Build Status"></a>
<a href="https://packagist.org/packages/laravel/framework"><img src="https://img.shields.io/packagist/dt/laravel/framework" alt="Total Downloads"></a>
<a href="https://packagist.org/packages/laravel/framework"><img src="https://img.shields.io/packagist/v/laravel/framework" alt="Latest Stable Version"></a>
<a href="https://packagist.org/packages/laravel/framework"><img src="https://img.shields.io/packagist/l/laravel/framework" alt="License"></a>
</p>

## About Laravel

Laravel is a web application framework with expressive, elegant syntax. We believe development must be an enjoyable and creative experience to be truly fulfilling. Laravel takes the pain out of development by easing common tasks used in many web projects, such as:

- [Simple, fast routing engine](https://laravel.com/docs/routing).
- [Powerful dependency injection container](https://laravel.com/docs/container).
- Multiple back-ends for [session](https://laravel.com/docs/session) and [cache](https://laravel.com/docs/cache) storage.
- Expressive, intuitive [database ORM](https://laravel.com/docs/eloquent).
- Database agnostic [schema migrations](https://laravel.com/docs/migrations).
- [Robust background job processing](https://laravel.com/docs/queues).
- [Real-time event broadcasting](https://laravel.com/docs/broadcasting).

Laravel is accessible, powerful, and provides tools required for large, robust applications.

## Learning Laravel

Laravel has the most extensive and thorough [documentation](https://laravel.com/docs) and video tutorial library of all modern web application frameworks, making it a breeze to get started with the framework.

In addition, [Laracasts](https://laracasts.com) contains thousands of video tutorials on a range of topics including Laravel, modern PHP, unit testing, and JavaScript. Boost your skills by digging into our comprehensive video library.

You can also watch bite-sized lessons with real-world projects on [Laravel Learn](https://laravel.com/learn), where you will be guided through building a Laravel application from scratch while learning PHP fundamentals.

## Agentic Development

Laravel's predictable structure and conventions make it ideal for AI coding agents like Claude Code, Cursor, and GitHub Copilot. Install [Laravel Boost](https://laravel.com/docs/ai) to supercharge your AI workflow:

```bash
composer require laravel/boost --dev

php artisan boost:install
```

Boost provides your agent 15+ tools and skills that help agents build Laravel applications while following best practices.

## Contributing

Thank you for considering contributing to the Laravel framework! The contribution guide can be found in the [Laravel documentation](https://laravel.com/docs/contributions).

## Code of Conduct

In order to ensure that the Laravel community is welcoming to all, please review and abide by the [Code of Conduct](https://laravel.com/docs/contributions#code-of-conduct).

## Security Vulnerabilities

If you discover a security vulnerability within Laravel, please send an e-mail to Taylor Otwell via [taylor@laravel.com](mailto:taylor@laravel.com). All security vulnerabilities will be promptly addressed.

## License

The Laravel framework is open-sourced software licensed under the [MIT license](https://opensource.org/licenses/MIT).

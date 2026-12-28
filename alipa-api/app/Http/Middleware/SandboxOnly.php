<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class SandboxOnly
{
    public function handle(Request $request, Closure $next): Response
    {
        if (! app()->environment(['local', 'testing'])) {
            return response()->json([
                'message' => 'Sandbox API routes are disabled outside local and testing environments.',
            ], 403);
        }

        return $next($request);
    }
}

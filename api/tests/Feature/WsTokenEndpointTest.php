<?php

declare(strict_types=1);

use App\Support\WsToken;

it('issues a token the ws server will accept', function () {
    $response = $this->getJson('/ws-token')
        ->assertOk()
        ->assertJsonPath('expires_in', 60);

    $token = $response->json('token');

    expect($token)->toMatch('/^\d+\.[0-9a-f]{64}$/')
        ->and(app(WsToken::class)->isValid($token))->toBeTrue();
});

import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

process.env.KUI_NO_AUTOSTART = '1';
process.env.SESSION_SECRET = 'integration-test-session-secret-0123456789';
delete process.env.GEMINI_API_KEY;

const { startServer } = await import('../../server.ts');

test('HTTP and WebSocket endpoints enforce origin, strict cookie-token binding, and serve GLB', async () => {
  const srv = await startServer({ port: 0, host: '127.0.0.1', skipVite: true });
  const addr = srv.server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsBaseUrl = `ws://127.0.0.1:${addr.port}`;

  try {
    // 1. Health endpoint
    const healthResp = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthResp.status, 200);
    const healthJson = (await healthResp.json()) as { ok: boolean; voice: string };
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.voice, 'Kore');

    // 2. 3D avatar GLB model resolves cleanly
    const modelResp = await fetch(`${baseUrl}/models/avatar.glb`);
    assert.equal(modelResp.status, 200);
    assert.ok(modelResp.headers.get('content-type')?.includes('model/gltf-binary'));
    const glbBytes = await modelResp.arrayBuffer();
    assert.ok(glbBytes.byteLength > 1000, 'GLB model payload must be non-empty');

    // 3. Session token rejects missing Origin and succeeds with same Origin
    const noOriginTokenResp = await fetch(`${baseUrl}/api/session-token`, { method: 'POST' });
    assert.equal(noOriginTokenResp.status, 403);

    const tokenResp = await fetch(`${baseUrl}/api/session-token`, {
      method: 'POST',
      headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
    });
    assert.equal(tokenResp.status, 200);
    const setCookieHeader = tokenResp.headers.get('set-cookie') ?? '';
    assert.ok(setCookieHeader.includes('kui_sid='), 'Must issue kui_sid session cookie');
    assert.ok(setCookieHeader.includes('HttpOnly'));
    const cookiePair = setCookieHeader.split(';')[0];
    const tokenBody = (await tokenResp.json()) as {
      token: string;
      limits: { maxSessionDurationMs: number; remainingDailyMs: number };
    };
    assert.ok(tokenBody.token.includes('.'));
    assert.ok(tokenBody.limits.remainingDailyMs >= tokenBody.limits.maxSessionDurationMs);

    // 4. Protected REST endpoints must REJECT valid token when kui_sid cookie is omitted or wrong
    const noCookieTranslate = await fetch(`${baseUrl}/api/translate-utterance`, {
      method: 'POST',
      headers: {
        Origin: baseUrl,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenBody.token}`,
      },
      body: JSON.stringify({ text: 'Hola' }),
    });
    assert.equal(noCookieTranslate.status, 401);

    const wrongCookieSummary = await fetch(`${baseUrl}/api/meeting-summary`, {
      method: 'POST',
      headers: {
        Origin: baseUrl,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenBody.token}`,
        Cookie: 'kui_sid=00000000000000000000000000000000',
      },
      body: JSON.stringify({ history: [{ heardText: 'Hi', translatedText: 'Hola' }] }),
    });
    assert.equal(wrongCookieSummary.status, 401);

    // Valid token + matching cookie passes auth (empty text returns 200 or 500 only if missing API key)
    const authedTranslate = await fetch(`${baseUrl}/api/translate-utterance`, {
      method: 'POST',
      headers: {
        Origin: baseUrl,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenBody.token}`,
        Cookie: cookiePair,
      },
      body: JSON.stringify({ text: '' }),
    });
    assert.notEqual(authedTranslate.status, 401);
    assert.notEqual(authedTranslate.status, 403);

    // 5. WebSocket /live rejects missing cookie with 401 and bad origin with 403
    await new Promise<void>((resolve) => {
      const wsNoCookie = new WebSocket(`${wsBaseUrl}/live?token=${encodeURIComponent(tokenBody.token)}`, {
        headers: { Origin: baseUrl },
      });
      wsNoCookie.on('unexpected-response', (_req, res) => {
        assert.equal(res.statusCode, 401);
        resolve();
      });
      wsNoCookie.on('open', () => {
        wsNoCookie.close();
        assert.fail('WebSocket without kui_sid cookie must not open');
      });
    });

    await new Promise<void>((resolve) => {
      const wsBadOrigin = new WebSocket(`${wsBaseUrl}/live?token=${encodeURIComponent(tokenBody.token)}`, {
        headers: { Origin: 'https://evil.example.com', Cookie: cookiePair },
      });
      wsBadOrigin.on('unexpected-response', (_req, res) => {
        assert.equal(res.statusCode, 403);
        resolve();
      });
      wsBadOrigin.on('open', () => {
        wsBadOrigin.close();
        assert.fail('WebSocket from unauthorized origin must not open');
      });
    });

    // Valid token + valid cookie + valid Origin passes upgrade handshake
    await new Promise<void>((resolve, reject) => {
      const wsValid = new WebSocket(`${wsBaseUrl}/live?token=${encodeURIComponent(tokenBody.token)}`, {
        headers: { Origin: baseUrl, Cookie: cookiePair },
      });
      const timer = setTimeout(() => {
        wsValid.terminate();
        reject(new Error('Timed out waiting for valid WS upgrade'));
      }, 4000);
      wsValid.on('open', () => {
        wsValid.once('message', (raw) => {
          const parsed = JSON.parse(raw.toString()) as { type?: string };
          assert.equal(parsed.type, 'error');
          clearTimeout(timer);
          wsValid.close();
          resolve();
        });
      });
      wsValid.on('unexpected-response', (_req, res) => {
        clearTimeout(timer);
        reject(new Error(`Expected WS upgrade, got HTTP ${res.statusCode}`));
      });
    });
  } finally {
    await srv.close();
  }
});

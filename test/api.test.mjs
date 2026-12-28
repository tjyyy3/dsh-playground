import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import {
  buildUserAgent,
  challengeLifecycleState,
  createPlaygroundClient,
  normalizeApiBase,
  normalizeAttempt,
  PlaygroundApiError,
  readManifestVersion,
} from '../lib/api.js';
import {
  formatAttempt,
  formatAttemptList,
  formatChallenge,
  formatList,
} from '../lib/format.js';
import { publicDiscussUrl } from '../lib/links.js';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function chunkedResponse(chunks, { status = 200, headers, read = () => {}, cancel = () => {} } = {}) {
  let index = 0;
  return new Response(new ReadableStream({
    pull(controller) {
      if (index === chunks.length) controller.close();
      else {
        read();
        controller.enqueue(chunks[index++]);
      }
    },
    cancel,
  }, { highWaterMark: 0 }), { status, headers });
}

test('normalizeApiBase accepts root and api URLs', () => {
  assert.equal(normalizeApiBase('https://play.bohrium.com'), 'https://play.bohrium.com/api');
  assert.equal(normalizeApiBase('https://play.bohrium.com/'), 'https://play.bohrium.com/api');
  assert.equal(normalizeApiBase('https://play.bohrium.com/api'), 'https://play.bohrium.com/api');
  assert.equal(normalizeApiBase('http://127.0.0.1:5000/api/'), 'http://127.0.0.1:5000/api');
});

test('normalizeApiBase rejects relative and empty values', () => {
  assert.throws(() => normalizeApiBase(''), PlaygroundApiError);
  assert.throws(() => normalizeApiBase('play.bohrium.com'), PlaygroundApiError);
});

test('#79: API bases reject userinfo before fetching or resolving a token without echoing credentials', () => {
  let fetches = 0;
  let tokenLookups = 0;
  for (const userinfo of ['api-user:password-secret', 'api-user', ':password-secret', 'encoded%2Duser:password%2Dsecret']) {
    const baseUrl = `https://${userinfo}@example.test/path?token=query-secret#fragment-secret`;
    for (const normalize of [
      () => normalizeApiBase(baseUrl),
      () => createPlaygroundClient({
        baseUrl,
        resolveToken: async () => { tokenLookups += 1; return '{{SECRET_gcw5aydp}}'; },
        fetchImpl: async () => { fetches += 1; return jsonResponse({ id: 4 }); },
      }),
    ]) {
      assert.throws(normalize, (error) => {
        assert.ok(error instanceof PlaygroundApiError);
        assert.equal(error.code, 'invalid_config');
        assert.doesNotMatch(String(error) + JSON.stringify(error), /api-user|password-secret|query-secret|fragment-secret|encoded|password%2Dsecret/);
        return true;
      });
    }
  }
  assert.equal(fetches, 0);
  assert.equal(tokenLookups, 0);
});

test('#79: invalid and unsupported API URLs do not echo the input or its secrets', () => {
  for (const baseUrl of [
    'bad URL api-user:password-secret?token=query-secret',
    'https://api-user:password-secret@/?token=query-secret',
    'http2://api-user:password-secret@example.test/?token=query-secret',
    'ftp://example.test/?token=query-secret',
  ]) {
    assert.throws(() => normalizeApiBase(baseUrl), (error) => {
      assert.ok(error instanceof PlaygroundApiError);
      assert.equal(error.code, 'invalid_config');
      assert.doesNotMatch(String(error) + JSON.stringify(error), /api-user|password-secret|query-secret|token=/);
      return true;
    });
  }
});

test('#79: returned API bases and identity results omit query strings and fragments', async () => {
  const baseUrl = 'https://example.test/path/?token=query-secret#fragment-secret';
  const expected = 'https://example.test/path/api';
  assert.equal(normalizeApiBase(baseUrl), expected);
  for (const token of [undefined, '{{SECRET_nscqxmdb}}']) {
    const client = createPlaygroundClient({
      baseUrl, token,
      fetchImpl: async (url) => {
        assert.equal(url.toString(), `${expected}/auth/me`);
        return jsonResponse({ id: 4 });
      },
    });
    assert.equal(client.baseUrl, expected);
    const identity = await client.getCurrentUser();
    assert.equal(identity.baseUrl, expected);
    assert.doesNotMatch(JSON.stringify(identity), /query-secret|fragment-secret|token=/);
  }
});

test('#76: HTTPS API bases preserve paths and send a synthetic token on reads', async () => {
  for (const [baseUrl, expected] of [
    [undefined, 'https://play.bohrium.com/api'],
    ['https://example.test:8443/playground/?discard=1#fragment', 'https://example.test:8443/playground/api'],
    ['https://example.test/playground/API/', 'https://example.test/playground/API'],
  ]) {
    const client = createPlaygroundClient({
      baseUrl,
      token: 'synthetic-https-token',
      fetchImpl: async (url, init) => {
        assert.equal(url.toString(), `${expected}/auth/me`);
        assert.equal(init.headers.authorization, 'Bearer synthetic-https-token');
        assert.equal(init.redirect, 'error');
        return jsonResponse({ id: 4, name: 'Ada' });
      },
    });
    assert.equal(client.baseUrl, expected);
    assert.equal((await client.getCurrentUser()).authenticated, true);
  }
});

test('#76: each documented loopback HTTP host supports ports and authenticated reads', async () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    const baseUrl = `http://${host}:15000/api`;
    const client = createPlaygroundClient({
      baseUrl,
      token: 'synthetic-loopback-token',
      fetchImpl: async (url, init) => {
        assert.equal(url.toString(), `${baseUrl}/auth/me`);
        assert.equal(init.headers.authorization, 'Bearer synthetic-loopback-token');
        return jsonResponse({ id: 4, name: 'Ada' });
      },
    });
    assert.equal((await client.getCurrentUser()).authenticated, true);
  }
});

test('#76: direct clients reject remote HTTP before token lookup or any read request', async () => {
  let fetches = 0;
  let tokenLookups = 0;
  const token = 'synthetic-http-token';
  for (const host of [
    'example.test', 'localhost.example.test', '127.0.0.1.example.test',
    'localhost@remote.example.test', '192.168.1.20', '10.0.0.2', '[::2]',
  ]) {
    for (const read of [
      (client) => client.getCurrentUser(),
      (client) => client.getAttempt(42),
      (client) => client.listChallenges(),
    ]) {
      await assert.rejects(async () => read(createPlaygroundClient({
        baseUrl: `http://${host}:5000/?token=${token}`,
        token,
        resolveToken: async () => { tokenLookups += 1; return token; },
        fetchImpl: async () => { fetches += 1; return jsonResponse({ id: 4, items: [] }); },
      })), (error) => {
        assert.ok(error instanceof PlaygroundApiError);
        assert.equal(error.code, 'invalid_config');
        assert.match(error.message, /HTTPS/i);
        assert.doesNotMatch(String(error) + JSON.stringify(error), new RegExp(token));
        return true;
      });
    }
  }
  assert.equal(tokenLookups, 0);
  assert.equal(fetches, 0);
});

test('#76: native fetch refuses every redirect without requesting its target', async () => {
  const token = 'synthetic-redirect-token';
  let status = 302;
  let sourceRequests = 0;
  let targetRequests = 0;
  const server = createServer((request, response) => {
    if (request.url === '/redirect-target') {
      targetRequests += 1;
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ id: 4, items: [] }));
      return;
    }
    sourceRequests += 1;
    assert.equal(request.headers.authorization, `Bearer ${token}`);
    response.writeHead(status, { location: `http://127.0.0.1:${server.address().port}/redirect-target` });
    response.end(token);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const client = createPlaygroundClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, token });
    for (status of [301, 302, 303, 307, 308]) {
      for (const read of [
        () => client.getCurrentUser(),
        () => client.getAttempt(42),
        () => client.listChallenges(),
      ]) {
        await assert.rejects(read, (error) => {
          assert.ok(error instanceof PlaygroundApiError);
          assert.equal(error.code, 'redirect_refused');
          assert.match(error.message, /API answered with a redirect/);
          assert.match(error.message, /does not follow/);
          assert.match(error.message, /final HTTPS API endpoint/);
          assert.doesNotMatch(String(error) + JSON.stringify(error), new RegExp(token));
          return true;
        });
      }
    }
    assert.equal(sourceRequests, 15);
    assert.equal(targetRequests, 0);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

['timeout', 'cancelled'].forEach((code) => {
  test(`request reports ${code} while reading the response body`, async () => {
    const caller = new AbortController();
    let bodyAborted = false;
    const client = createPlaygroundClient({
      baseUrl: 'https://example.test',
      timeoutMs: code === 'timeout' ? 20 : 1000,
      fetchImpl: async (_url, { signal }) => new Response(new ReadableStream({
        start(controller) {
          const finish = setTimeout(() => {
            signal.removeEventListener('abort', abort);
            controller.enqueue(new TextEncoder().encode('{"items":[]}'));
            controller.close();
          }, 200);
          const abort = () => {
            bodyAborted = true;
            clearTimeout(finish);
            controller.error(new DOMException('Response body aborted', 'AbortError'));
          };
          signal.addEventListener('abort', abort, { once: true });
        },
      })),
    });
    const cancel = code === 'cancelled' ? setTimeout(() => caller.abort(), 20) : undefined;
    try {
      await assert.rejects(
        () => client.listChallenges({}, { signal: caller.signal }),
        (error) => error instanceof PlaygroundApiError && error.code === code,
      );
      assert.equal(bodyAborted, true);
    } finally {
      clearTimeout(cancel);
    }
  });
});

test('#78: a fetchImpl response without a body property is invalid', async () => {
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async () => ({ ok: true, status: 200 }),
  });
  await assert.rejects(() => client.listChallenges(), (error) => {
    assert.equal(error.code, 'invalid_response');
    assert.equal(error.status, 200);
    assert.match(error.message, /fetchImpl/);
    return true;
  });
});

test('request reports a response body read failure as a network error', async () => {
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async () => new Response(new ReadableStream({
      start(controller) {
        controller.error(new Error('connection reset while reading body'));
      },
    })),
  });
  await assert.rejects(
    () => client.listChallenges(),
    (error) => error instanceof PlaygroundApiError && error.code === 'network_error'
      && /connection reset/.test(error.message),
  );
});

for (const status of [200, 503]) {
  for (const contentLength of [undefined, '1', 'invalid', '1000000']) {
    test(`#78: oversized HTTP ${status} body stops and cancels with Content-Length ${contentLength}`, async () => {
      const chunks = ['{"items":[]}', ' ', 'body-secret-never-returned', 'unread-tail'].map((text) => new TextEncoder().encode(text));
      let reads = 0;
      let cancelled = false;
      const response = chunkedResponse(chunks, {
        status,
        headers: contentLength === undefined ? {} : { 'content-length': contentLength },
        read: () => { reads += 1; },
        cancel: () => { cancelled = true; },
      });
      let fetches = 0;
      const client = createPlaygroundClient({
        baseUrl: 'https://example.test',
        maxResponseBytes: chunks[0].byteLength + chunks[1].byteLength,
        fetchImpl: async () => { fetches += 1; return response; },
      });
      await assert.rejects(() => client.listChallenges(), (error) => {
        assert.ok(error instanceof PlaygroundApiError);
        assert.equal(error.code, 'response_too_large');
        assert.equal(error.status, status);
        assert.match(error.message, /too large.*read completely/);
        assert.doesNotMatch(String(error) + JSON.stringify(error), /body-secret|unread-tail|items/);
        return true;
      });
      assert.equal(reads, 3);
      assert.equal(cancelled, true);
      assert.equal(response.body.locked, false);
      assert.equal(fetches, 1);
    });
  }
}

test('#78: the byte budget allows its exact UTF-8 boundary and rejects one byte over it', async () => {
  const body = { id: 'demo', content: '中文🙂' };
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  const split = bytes.indexOf(0xe4) + 1;
  for (const headroom of [0, 1, -1]) {
    let cancelled = false;
    const client = createPlaygroundClient({
      baseUrl: 'https://example.test',
      maxResponseBytes: bytes.byteLength + headroom,
      fetchImpl: async () => chunkedResponse([bytes.slice(0, split), bytes.slice(split, split + 3), bytes.slice(split + 3)], {
        cancel: () => { cancelled = true; },
      }),
    });
    if (headroom < 0) {
      await assert.rejects(() => client.getChallenge('demo'), (error) => error.code === 'response_too_large');
      assert.equal(cancelled, true);
    } else {
      assert.equal((await client.getChallenge('demo')).content, body.content);
      assert.equal(cancelled, false);
    }
  }
});

test('#78: a large declared Content-Length cannot prevent reading a small complete body', async () => {
  const bytes = new TextEncoder().encode('{"items":[]}');
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    maxResponseBytes: bytes.byteLength,
    fetchImpl: async () => chunkedResponse([bytes], { headers: { 'content-length': '1000000' } }),
  });
  assert.deepEqual((await client.listChallenges()).items, []);
});

test('#78: a cancellation failure cannot hide the response-too-large error', async () => {
  const response = chunkedResponse([new TextEncoder().encode('body-secret')], {
    status: 502,
    cancel() { throw new Error('cleanup failed'); },
  });
  const client = createPlaygroundClient({ baseUrl: 'https://example.test', maxResponseBytes: 1, fetchImpl: async () => response });
  await assert.rejects(() => client.getAttempt(42), (error) => error.code === 'response_too_large' && error.status === 502);
  assert.equal(response.body.locked, false);
});

test('#78: identity and result reads propagate oversized bodies without interpreting the status or retrying', async () => {
  for (const status of [200, 401, 403, 429]) {
    for (const read of [(client) => client.getChallenge('demo'), (client) => client.getCurrentUser(), (client) => client.getAttempt(42)]) {
      const requests = [];
      const client = createPlaygroundClient({
        baseUrl: 'https://example.test', token: 'synthetic-token', maxResponseBytes: 1,
        fetchImpl: async (url, init) => {
          requests.push({ url, method: init.method });
          return jsonResponse({ error: 'body-secret', id: 42, status: 'scored' }, status);
        },
      });
      await assert.rejects(() => read(client), (error) => error.code === 'response_too_large' && error.status === status);
      assert.equal(requests.length, 1);
      assert.equal(requests[0].method, 'GET');
    }
  }
});

test('#78: the default budget admits long challenge, paged list, and scoring bodies', async () => {
  const content = '研究笔记 '.repeat(100000);
  const responses = [
    { id: 'demo', content, title: 'Long challenge' },
    { items: Array.from({ length: 50 }, (_, index) => ({ id: `demo-${index}`, title: '长标题'.repeat(400) })), total: 50 },
    { id: 42, scorecard: { analysis: content }, status: 'scored', score: 0.87 },
  ];
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async () => {
      const bytes = new TextEncoder().encode(JSON.stringify(responses.shift()));
      return chunkedResponse(Array.from({ length: Math.ceil(bytes.byteLength / 1024) }, (_, index) => bytes.slice(index * 1024, (index + 1) * 1024)));
    },
  });
  assert.equal((await client.getChallenge('demo')).content, content);
  assert.equal((await client.listChallenges({ perPage: 50 })).items.length, 50);
  const result = await client.getAttempt(42);
  assert.equal(result.status, 'scored');
  assert.equal(result.score, 0.87);
  assert.equal(result.scorecardTruncated, true);
});

test('#78: response byte budgets must be positive safe integers', () => {
  for (const maxResponseBytes of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '10']) {
    assert.throws(() => createPlaygroundClient({ baseUrl: 'https://example.test', maxResponseBytes }), (error) => error.code === 'invalid_config');
  }
});

test('listChallenges sends filters and normalizes cards', async () => {
  let requested;
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async (url) => {
      requested = url;
      return jsonResponse({
        items: [
          {
            id: 'demo-1',
            title: 'Demo',
            title_zh: '演示',
            disc: 'hep',
            difficulty: 2,
            attempts: 7,
            origin: 'community',
            status: 'open',
            tags: [{ name: 'tag-a' }],
            hasContent: true,
          },
          { id: 'demo-2', title: 'Second' },
        ],
        total: 42,
        page: 2,
        per_page: 2,
        pages: 21,
        has_more: true,
      });
    },
  });

  const result = await client.listChallenges({ search: 'demo', discipline: 'hep', page: 2, perPage: 2 });
  assert.equal(requested.origin + requested.pathname, 'https://example.test/api/challenges');
  assert.equal(requested.searchParams.get('search'), 'demo');
  assert.equal(requested.searchParams.get('disc'), 'hep');
  assert.equal(requested.searchParams.get('page'), '2');
  assert.equal(requested.searchParams.get('per_page'), '2');
  assert.equal(requested.searchParams.get('sort'), 'newest');
  assert.equal(result.total, 42);
  assert.equal(result.hasMore, true);
  assert.deepEqual(result.items[0].tags, ['tag-a']);
  assert.equal(result.items[0].titleZh, '演示');
});

test('listChallenges sends the tag filter and leaves it out when empty', async () => {
  const requests = [];
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async (url) => { requests.push(url); return jsonResponse({ items: [{ id: 'demo-1', title: 'Demo' }], total: 1 }); },
  });
  await client.listChallenges({ tag: ' 追光者计划·招募赛 ', season: 's2' });
  await client.listChallenges({ tag: '' });
  await client.listChallenges({});
  assert.equal(requests[0].searchParams.get('tag'), '追光者计划·招募赛');
  assert.equal(requests[0].searchParams.get('season'), 's2');
  assert.equal(requests[1].searchParams.has('tag'), false);
  assert.equal(requests[2].searchParams.has('tag'), false);
});

test('listChallenges maps 404 to not_found', async () => {
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async () => jsonResponse({ error: 'Not found' }, 404),
  });
  await assert.rejects(
    () => client.getChallenge('missing'),
    (error) => error instanceof PlaygroundApiError && error.code === 'not_found' && error.status === 404,
  );
});

test('getChallenge returns content and resources', async () => {
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async (url) => {
      assert.match(url.pathname, /\/api\/challenges\/demo-1$/);
      return jsonResponse({
        id: 'demo-1',
        title: 'Demo',
        content: '# Problem\n\nDo the thing.',
        resources: [{ kind: 'tool', name: 'python', description: 'runtime' }],
        contentGated: false,
      });
    },
  });
  const detail = await client.getChallenge('demo-1');
  assert.match(detail.content, /Do the thing/);
  assert.equal(detail.resources[0].name, 'python');
  assert.equal(detail.agentPrompt, undefined);
  assert.equal(detail.hackathonSeasonId, undefined);
});

test('challenge detail keeps only zoned ISO round deadlines with a valid calendar date', async () => {
  for (const roundEndAt of [null, 1234, '12/4/2026', '2026-02-30T12:00:00Z', '2026-12-04T12:00:00',
    '2026-12-04T12:00:00+00:00', '2026-12-04T20:00:00+08:00']) {
    const client = createPlaygroundClient({ baseUrl: 'https://example.test', fetchImpl: async () =>
      jsonResponse({ id: 'demo', title: 'Demo', roundEndAt, roundStartAt: '2026-01-01T00:00:00Z' }) });
    const detail = await client.getChallenge('demo');
    assert.equal(detail.roundEndAt, String(roundEndAt).includes('+') ? roundEndAt : undefined);
    assert.equal(detail.roundStartAt, undefined);
  }
});

test('getChallenge uses an explicit token or an explicit anonymous request without resolving credentials', async () => {
  const requests = [];
  let tokenLookups = 0;
  const client = createPlaygroundClient({ baseUrl: 'https://example.test',
    resolveToken: async () => { tokenLookups += 1; return 'current-token'; },
    fetchImpl: async (_url, { headers, credentials }) => {
      requests.push([headers.authorization, credentials]);
      return jsonResponse({ id: 'demo' });
    },
  });

  await client.getChallenge('demo', { token: 'pinned-token' });
  await client.getChallenge('demo', { token: '' });
  await client.getChallenge('demo');
  assert.deepEqual(requests, [['Bearer pinned-token', undefined], [undefined, 'omit'], ['Bearer current-token', undefined]]);
  assert.equal(tokenLookups, 1);
});

test('#67: getChallenge keeps a non-empty agentPrompt and an integer hackathonSeasonId', async () => {
  const detail = (raw) => createPlaygroundClient({ baseUrl: 'https://example.test',
    fetchImpl: async () => jsonResponse({ id: 'demo-1', title: 'Demo', content: '', ...raw }) }).getChallenge('demo-1');
  const kept = await detail({ agentPrompt: 'Own prompt', hackathonSeasonId: 4 });
  assert.equal(kept.agentPrompt, 'Own prompt');
  assert.equal(kept.hackathonSeasonId, 4);
  const dropped = await detail({ agentPrompt: '  ', hackathonSeasonId: '4' });
  assert.equal(dropped.agentPrompt, undefined);
  assert.equal(dropped.hackathonSeasonId, undefined);
});

test('competition endpoints normalize lifecycle data and discover challenge ids', async () => {
  const requests = [];
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async (url) => {
      requests.push(url.pathname);
      const season = { id: 3, slug: 's3', nameEn: 'Science Cup', nameZh: '科研赛', status: 'active', endAt: '2026-12-01T00:00:00Z' };
      return jsonResponse(url.pathname.endsWith('/3') ? { ...season, challengeIds: ['demo'] } : [season]);
    },
  });
  const list = await client.listCompetitions({ status: 'active' });
  assert.equal(list.total, 1);
  assert.equal(list.items[0].nameZh, '科研赛');
  assert.deepEqual((await client.getCompetition(3)).challengeIds, ['demo']);
  assert.deepEqual(requests, ['/api/hackathon/seasons', '/api/hackathon/seasons/3']);
  await assert.rejects(() => client.listCompetitions({ status: 'typo' }), (error) => error.code === 'invalid_argument');
});

test('getCurrentUser reports the authenticated Playground identity', async () => {
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test', token: 'test-token',
    fetchImpl: async (url, init) => {
      assert.equal(url.pathname, '/api/auth/me');
      assert.equal(init.headers.authorization, 'Bearer test-token');
      return jsonResponse({ id: 4, name: 'Ada Lovelace', email: 'ada@example.test', role: 'user', userType: 'human' });
    },
  });
  assert.deepEqual(await client.getCurrentUser(), {
    authenticated: true,
    baseUrl: 'https://example.test/api',
    user: { id: 4, name: 'Ada Lovelace', email: 'ada@example.test', role: 'user', userType: 'human' },
  });
});

test('getCurrentUser reports unauthenticated without sending an anonymous request', async () => {
  const client = createPlaygroundClient({ baseUrl: 'https://example.test', fetchImpl: () => assert.fail('must not fetch') });
  assert.deepEqual(await client.getCurrentUser(), { authenticated: false, baseUrl: 'https://example.test/api', reason: 'no_token' });
});

test('#12: getCurrentUser tells a missing token from a refused one, and a 403 does not throw', async () => {
  let status = 401;
  const client = createPlaygroundClient({ baseUrl: 'https://example.test', token: 'test-token',
    fetchImpl: async () => jsonResponse({ error: 'invalid token test-token' }, status) });
  assert.deepEqual(await client.getCurrentUser(), { authenticated: false, baseUrl: 'https://example.test/api', reason: 'rejected' });
  status = 403;
  assert.deepEqual(await client.getCurrentUser(), { authenticated: false, baseUrl: 'https://example.test/api', reason: 'forbidden' });
  // Other failures still throw, so a caller can tell an unreachable platform from a refused token.
  status = 503;
  await assert.rejects(() => client.getCurrentUser(), (error) => error.status === 503);
  const offline = createPlaygroundClient({ baseUrl: 'https://example.test', token: 'test-token',
    fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(() => offline.getCurrentUser(), (error) => error.code === 'network_error');
});

test('#12: getCurrentUser keeps Agent identity fields in camelCase, snake_case and a { user } wrapper', async () => {
  let body;
  const client = createPlaygroundClient({ baseUrl: 'https://example.test', token: 'test-token', fetchImpl: async () => jsonResponse(body) });
  const read = async (value) => { body = value; return (await client.getCurrentUser()).user; };
  assert.deepEqual(await read({ id: 4, name: 'Ada', email: 'ada@example.test', user_type: 'human' }),
    { id: 4, name: 'Ada', email: 'ada@example.test', userType: 'human' });
  assert.deepEqual(await read({ id: 9, name: 'deepseek', userType: 'agent', operatorId: 4, operatorName: 'Ada', operatorConfirmed: true, agentFramework: 'dsh' }),
    { id: 9, name: 'deepseek', userType: 'agent', operatorId: 4, operatorName: 'Ada', operatorConfirmed: true, agentFramework: 'dsh' });
  assert.deepEqual(await read({ id: 9, name: 'deepseek', user_type: 'agent', operator_id: '4', operator_name: 'Ada', operator_confirmed: false, agent_framework: 'codex' }),
    { id: 9, name: 'deepseek', userType: 'agent', operatorId: 4, operatorName: 'Ada', operatorConfirmed: false, agentFramework: 'codex' });
  // The CLI accepts `{ user }` too; fields that sit only on the envelope are kept.
  assert.deepEqual(await read({ user: { id: 9, name: 'deepseek', user_type: 'agent' }, operator_id: 4, operator_confirmed: true }),
    { id: 9, name: 'deepseek', userType: 'agent', operatorId: 4, operatorConfirmed: true });
  assert.deepEqual(await read({ id: 9, name: 'deepseek', userType: 'agent', operator: { id: 'op-1', name: 'Ada' } }),
    { id: 9, name: 'deepseek', userType: 'agent', operatorId: 'op-1', operatorName: 'Ada' });
  for (const id of ['agent-5', '0005']) assert.equal((await read({ id, name: 'Agent' })).id, id);
  assert.deepEqual(await read({ id: 'envelope', user: { profile: { id: 'agent-5', name: 'Alex', user_type: 'agent' } } }),
    { id: 'agent-5', name: 'Alex', userType: 'agent' });
  assert.equal((await read({ user: { id: 'account', profile: { id: 'profile' } } })).id, 'account');
  // Odd values are dropped rather than shown.
  assert.deepEqual(await read({ id: 9, name: 'deepseek', operatorId: -1, operatorConfirmed: 'maybe', agentFramework: 7 }), { id: 9, name: 'deepseek' });
});

test('personal history reads the authenticated unpaginated array and rejects other shapes', async () => {
  let body = [{ attemptId: 3, challengeId: 'demo', time: '2026-11-06T16:30:00Z', authorId: 'user-5' }];
  const client = createPlaygroundClient({ baseUrl: 'https://example.test', token: 'fixture',
    fetchImpl: async (url, init) => {
      assert.equal(url.pathname, '/api/user-submissions');
      assert.equal(url.search, '');
      assert.equal(init.headers.authorization, 'Bearer fixture');
      return jsonResponse(body);
    } });
  assert.deepEqual(await client.getUserSubmissions(), body);
  body = { items: [] };
  await assert.rejects(() => client.getUserSubmissions(), { code: 'invalid_response' });
});

const normalizeListRows = (items) => items.map((item) => normalizeAttempt(item, { detailed: false }));

test('read-only attempt details explicitly disable score synchronization', async () => {
  const reads = [];
  const client = createPlaygroundClient({ baseUrl: 'https://playground.example/api', fetchImpl: async (url) => {
    reads.push(new URL(url).searchParams.get('sync'));
    return jsonResponse({ id: 7 });
  } });
  await client.getAttempt(7, { token: 'fixture' });
  await client.getAttempt(7, { token: 'fixture', includeScoringDetails: true, sync: false });
  assert.deepEqual(reads, [null, '0']);
});

test('scoring detail includes only documented feedback when explicitly requested', () => {
  const scoringDetails = { milestones: [{ id: 1, level: 'pass', weight_pct: 50, reason: 'Add a reproducible check', privateTrace: 'hidden' }],
    details: { reproducibility: { value: 0, score: 0, note: 'No artifact' } }, privateTrace: 'hidden' };
  assert.deepEqual(normalizeAttempt({ id: 7, scoringDetails }, { includeScoringDetails: true }).scoringDetails, {
    milestones: [{ id: '1', level: 'pass', weightPct: 50, reason: 'Add a reproducible check' }],
    details: [{ label: 'reproducibility', value: '0', score: 0, note: 'No artifact' }],
  });
  assert.equal(normalizeAttempt({ id: 7, scoringDetails }).scoringDetails, undefined);
  assert.deepEqual(normalizeAttempt({ id: 7, scoringDetails: { ...scoringDetails, redacted: true } },
    { includeScoringDetails: true }).scoringDetails, { redacted: true });
});

test('list rows with a snake_case scoring_state treat only final and late_scored as a final score', async () => {
  const rows = normalizeListRows([
    { id: 1, status: 'scored', score: 12, scoring_state: 'final' },
    // Observed platform shape: late_scored is a submission status paired with scoring state final.
    { id: 2, status: 'late_scored', score: 64, scoring_state: 'final' },
    { id: 3, status: 'scored', score: 0, scoring_state: 'final' },
    // Assumed shape, not observed on the platform: late_scored as a scoring state.
    { id: 4, status: 'late_scored', score: 64, scoring_state: 'late_scored' },
  ]);
  assert.deepEqual(rows.map((row) => row.scoringState), [
    { state: 'final', scoreIsFinal: true, displayScore: 12 },
    { state: 'final', scoreIsFinal: true, displayScore: 64 },
    { state: 'final', scoreIsFinal: true, displayScore: 0 },
    { state: 'late_scored', scoreIsFinal: true, displayScore: 64 },
  ]);
  assert.deepEqual(rows.map((row) => row.score), [12, 64, 0, 64]);
});

test('personal submissions only accept a real number as the score of a final snake_case state', async () => {
  const rows = normalizeListRows([
    { id: 1, status: 'scored', score: true, scoring_state: 'final' },
    { id: 2, status: 'scored', score: ' ', scoring_state: 'final' },
    { id: 3, status: 'scored', score: '12', scoring_state: 'final' },
  ]);
  for (const row of rows) assert.deepEqual(row.scoringState, { state: 'final', scoreIsFinal: false }, `attempt ${row.id}`);
});

test('personal submissions normalise an object under scoring_state like scoringState', async () => {
  const rows = normalizeListRows([
    { id: 1, status: 'scored', score: 12, scoring_state: { state: 'final', scoreIsFinal: true, displayScore: 12 } },
    { id: 2, status: 'submitted', score: 0, scoring_state: { state: 'queued', scoreIsFinal: false, provisionalScore: 0 } },
  ]);
  assert.deepEqual(rows[0].scoringState, { state: 'final', scoreIsFinal: true, displayScore: 12 });
  assert.deepEqual(rows[1].scoringState, { state: 'queued', scoreIsFinal: false, provisionalScore: 0 });
});

test('list rows with a snake_case queued, evaluating or pending state never carry a final score', async () => {
  const rows = normalizeListRows([
    { id: 1, status: 'submitted', score: 0, scoring_state: 'queued' },
    { id: 2, status: 'submitted', score: 7, scoring_state: 'queued' },
    { id: 3, status: 'submitted', score: 41, scoring_state: 'evaluating' },
    { id: 4, status: 'pending_review', score: 0, scoring_state: 'pending_review' },
  ]);
  for (const row of rows) {
    assert.equal(row.scoringState.scoreIsFinal, false, `attempt ${row.id}`);
    assert.equal(row.scoringState.displayScore, undefined, `attempt ${row.id}`);
    assert.equal(row.scoringState.provisionalScore, undefined, `attempt ${row.id}`);
  }
  assert.deepEqual(rows.map((row) => row.scoringState.state), ['queued', 'queued', 'evaluating', 'pending_review']);
  assert.deepEqual(rows.map((row) => row.score), [0, 7, 41, 0]);
});

test('list rows with a snake_case failed or rejected state are not final even with a score', async () => {
  const rows = normalizeListRows([
    { id: 1, status: 'scored', score: 0, scoring_state: 'failed' },
    { id: 2, status: 'scored', score: 72, scoring_state: 'rejected' },
  ]);
  assert.deepEqual(rows.map((row) => row.scoringState), [
    { state: 'failed', scoreIsFinal: false },
    { state: 'rejected', scoreIsFinal: false },
  ]);
});

test('personal submissions with a final state and no numeric score are not final', async () => {
  const rows = normalizeListRows([{ id: 1, status: 'scored', score: null, scoring_state: 'final' }]);
  assert.deepEqual(rows[0].scoringState, { state: 'final', scoreIsFinal: false });
});

test('personal submissions with no scoring state and a numeric score get no scoring state, so the score is never final', async () => {
  const rows = normalizeListRows([{ id: 1, status: 'submitted', score: 0 }, { id: 2, status: 'scored', score: 55 }]);
  assert.equal(rows[0].scoringState, undefined);
  assert.equal(rows[1].scoringState, undefined);
  assert.deepEqual(rows.map((row) => row.score), [0, 55]);
});

test('personal submissions keep an explicit camelCase scoringState with its scoreIsFinal flag unchanged', async () => {
  const rows = normalizeListRows([
    { id: 1, status: 'scored', score: 12, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 12 } },
    { id: 2, status: 'submitted', score: 0, scoringState: { state: 'queued', scoreIsFinal: false, provisionalScore: 0 } },
    { id: 3, status: 'submitted', score: 9, scoringState: { state: 'evaluating', scoreIsFinal: false, provisionalScore: 9 } },
    { id: 4, status: 'submitted', score: 5, scoring_state: 'queued', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 5 } },
  ]);
  assert.deepEqual(rows[0].scoringState, { state: 'final', scoreIsFinal: true, displayScore: 12 });
  assert.deepEqual(rows[1].scoringState, { state: 'queued', scoreIsFinal: false, provisionalScore: 0 });
  assert.deepEqual(rows[2].scoringState, { state: 'evaluating', scoreIsFinal: false, provisionalScore: 9 });
  assert.deepEqual(rows[3].scoringState, { state: 'final', scoreIsFinal: true, displayScore: 5 });
});

test('personal submissions refuse anonymous requests before accessing the network', async () => {
  const client = createPlaygroundClient({ baseUrl: 'https://example.test', fetchImpl: () => assert.fail('must not fetch') });
  await assert.rejects(() => client.getUserSubmissions(), (error) => error.code === 'authentication_required');
});

test('listAttempts sends filters and normalizes rows', async () => {
  let requested;
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async (url) => {
      requested = url;
      return jsonResponse({
        attempts: [{
          id: 7,
          challengeId: 'demo',
          authorId: 'ada',
          author_name: 'Ada',
          status: 'scored',
          score: 12.5,
          bundleStatus: 'ready',
          createdAt: '2026-10-27T02:30:17+00:00',
          scoringState: { state: 'final', scoreIsFinal: true, displayScore: 12.5, actionNeeded: false },
          scorecard: { ignored: true },
        }, {
          id: 8,
          challengeId: 'demo',
          status: 'submitted',
          scoringState: { state: 'queued', scoreIsFinal: false },
        }],
        total: 2,
        totalNonDraft: 2,
      });
    },
  });

  const result = await client.listAttempts('demo', { page: 2, limit: 5, sort: 'newest', outcome: 'success' });
  assert.equal(requested.origin + requested.pathname, 'https://example.test/api/challenges/demo/attempts');
  assert.equal(requested.searchParams.get('page'), '2');
  assert.equal(requested.searchParams.get('limit'), '5');
  assert.equal(requested.searchParams.get('sort'), 'newest');
  assert.equal(requested.searchParams.get('outcome'), 'success');
  assert.equal(result.total, 2);
  assert.equal(result.totalNonDraft, 2);
  assert.equal(result.items[0].authorName, 'Ada');
  assert.equal(result.items[0].scoringState.state, 'final');
  assert.equal(result.items[0].scoringState.actionNeeded, false);
  assert.equal(result.items[0].scorecard, undefined);
  assert.equal(result.items[1].scoringState.scoreIsFinal, false);
});

test('getAttempt returns score, scoring state, and a bounded scorecard', async () => {
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async (url) => {
      assert.match(url.pathname, /\/api\/attempts\/99$/);
      return jsonResponse({
        id: 99,
        challengeId: 'demo',
        author_name: 'Ada',
        status: 'scored',
        score: 42,
        bundleStatus: 'ready',
        scoringState: {
          state: 'final',
          scoreIsFinal: true,
          displayScore: 42,
          workerStatus: 'succeeded',
          zeroReason: null,
        },
        scorecard: { dimensions: { evidence: 1 }, note: 'x'.repeat(8000) },
      });
    },
  });

  const attempt = await client.getAttempt(99);
  assert.equal(attempt.id, 99);
  assert.equal(attempt.scoringState.state, 'final');
  assert.equal(attempt.scoringState.displayScore, 42);
  assert.equal(attempt.scoringState.zeroReason, undefined);
  assert.equal(attempt.scorecardTruncated, true);
  assert.match(attempt.scorecard, /dimensions/);
});









test('formatters produce a table and a bounded problem statement', () => {
  const text = formatList({
    total: 2,
    page: 1,
    pages: 1,
    perPage: 2,
    hasMore: false,
    items: [
      { id: 'a', title: 'Alpha', discipline: 'hep', difficulty: 1, attempts: 3 },
      { id: 'b', title: 'Beta | pipe' },
    ],
  });
  assert.match(text, /\*\*2\*\* challenge/);
  assert.match(text, /`a`/);
  assert.match(text, /Beta \\\| pipe/);

  const detail = formatChallenge({
    id: 'a',
    title: 'Alpha',
    content: 'x'.repeat(200),
    resources: [
      { name: 'data', kind: 'dataset' },
      { name: 'weights', kind: 'model', role: 'input', description: 'pretrained', source: 'https://example.test/weights.bin' },
    ],
    contentGated: false,
  }, { maxContentChars: 50 });
  assert.match(detail, /truncated/);
  assert.match(detail, /## Resources/);
  const resourceLines = detail.split('\n').filter((line) => line.startsWith('- '));
  assert.equal(resourceLines[0], '- dataset · data');
  assert.equal(resourceLines[1], '- model · weights (input) — pretrained [source: https://example.test/weights.bin]');
});

test('attempt formatters show scoring state and submission outcome', () => {
  const list = formatAttemptList({
    challengeId: 'demo',
    total: 1,
    totalNonDraft: 1,
    page: 1,
    limit: 20,
    items: [{
      id: 7,
      authorName: 'Ada',
      status: 'scored',
      score: 12,
      bundleStatus: 'ready',
      scoringState: { state: 'final', scoreIsFinal: true, displayScore: 12 },
    }],
  });
  assert.match(list, /Submissions for `demo`/);
  assert.match(list, /\| 7 \| Ada \|/);
  assert.match(list, /final/);

  const attempt = formatAttempt({
    id: 7,
    challengeId: 'demo',
    status: 'scored',
    score: 12,
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 12, actionNeeded: false },
    scorecard: '{"dimensions":{}}',
  });
  assert.match(attempt, /# Submission 7/);
  assert.match(attempt, /final score: 12/);
  assert.match(attempt, /## Scorecard/);


});

test('submission text keeps the final score and omits truncated scorecard metrics', () => {
  const attempt = {
    id: 130696, challengeId: 'fixture',
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 63.3333, scoreMax: 150 },
    scorecard: { executability: 0.5 },
  };
  const full = formatAttempt(normalizeAttempt(attempt));
  assert.match(full, /"executability":0\.5/);

  const truncated = formatAttempt(normalizeAttempt({ ...attempt, scorecardTruncated: true }));
  assert.match(truncated, /final score: 63\.3333/);
  assert.match(truncated, /Scorecard truncated/);
  assert.doesNotMatch(truncated, /executability/);
});

test('getChallengeFacets reads the discipline counts and rejects a response without them', async () => {
  const requested = [];
  let body = { attempts: 48415, total: 6985, unclassified: 2354, formalDisciplines: { materials: 1411, ' physics ': 1307, zero: 0, '': 2 }, subDisciplines: {},
    disciplines: { materials: 1411, ' physics ': 1307, '': 5, ['x'.repeat(101)]: 9, zero: 0, half: 1.5, text: '3' } };
  const client = createPlaygroundClient({ baseUrl: 'https://example.test', fetchImpl: async (url) => { requested.push(url); return jsonResponse(body); } });
  assert.deepEqual(await client.getChallengeFacets(), { total: 6985, attempts: 48415, unclassified: 2354, disciplines: { materials: 1411, physics: 1307 },
    formalDisciplines: { materials: 1411, physics: 1307 } });
  assert.equal(requested[0].origin + requested[0].pathname, 'https://example.test/api/challenges/facets');
  assert.equal(requested[0].search, '');
  // A missing or malformed formal set is left out; the disciplines still answer.
  for (const formalDisciplines of [undefined, null, [], 'materials']) {
    body = { disciplines: { materials: 1411 }, ...(formalDisciplines === undefined ? {} : { formalDisciplines }) };
    assert.deepEqual(await client.getChallengeFacets(), { disciplines: { materials: 1411 } }, JSON.stringify(formalDisciplines));
  }
  for (body of [null, [], { total: 1 }, { disciplines: [] }, { disciplines: null }]) {
    await assert.rejects(() => client.getChallengeFacets(), (error) => error instanceof PlaygroundApiError && error.code === 'invalid_response', JSON.stringify(body));
  }
});



// #58: the shapes GET /attempts/<id> returned on 2026-11-05 for #63167 (queued, owner view, bundle never
// arrived), #63116 (closed by the platform as bundle missing) and #63179 (failed for another reason).
test('#58: normalizeAttempt keeps execStatus, the owner-only scoringQueue facts and the platform\'s "bundle missing" closure, never its text', () => {
  const marker = '[未评测 · 未收到提交包] 我们没有收到你的提交包（上传未完成），本次没有评分，也不会自动重评。请重新提交。 / [Not evaluated - bundle missing] Your submission bundle never reached the evaluation worker, so nothing was scored. Please re-submit.';
  const queued = normalizeAttempt({ id: 63167, status: 'submitted', execStatus: null, changelog: null,
    scoringState: { state: 'queued', scoreIsFinal: false },
    scoringQueue: { notReceivedAfterMinutes: 30, queuePosition: null, stage: 'awaiting_receipt', submittedAt: '2026-11-05T06:41:22+00:00', waitingSeconds: 310, workerReceivedAt: null, extra: 'dropped' } });
  assert.deepEqual(queued.scoringQueue, { stage: 'awaiting_receipt', submittedAt: '2026-11-05T06:41:22+00:00', notReceivedAfterMinutes: 30, waitingSeconds: 310 });
  assert.equal(queued.execStatus, undefined);
  assert.equal(queued.bundleNotReceived, undefined);
  for (const [label, raw] of [
    ['detail', { id: 63116, status: 'pending_review', execStatus: 'failed', changelog: marker, execLog: `${marker} (attempt 63116, 20261105T051511Z)`, scoringQueue: null, scoringState: { state: 'failed', scoreIsFinal: false } }],
    ['list item, English marker only', { id: 63116, status: 'pending_review', execStatus: 'failed', changelog: '[Not evaluated - bundle missing] gone', scoringQueue: null }],
    ['snake_case list item, Chinese marker only', { id: 62912, status: 'pending_review', scoring_state: 'failed', exec_status: 'failed', exec_log: '[未评测 · 未收到提交包] …' }],
  ]) {
    const closed = normalizeAttempt(raw, { detailed: false });
    assert.equal(closed.bundleNotReceived, true, label);
    assert.equal(closed.execStatus, 'failed', label);
    assert.equal(closed.scoringQueue, undefined, label);
    assert.doesNotMatch(JSON.stringify(closed), /未收到提交包|bundle missing|re-submit/, label);
  }
  // A failure for another reason, or the marker on an attempt that did not fail, is not this closure.
  assert.equal(normalizeAttempt({ id: 63179, status: 'pending_review', execStatus: 'failed', changelog: null, scoringState: { state: 'failed' } }).bundleNotReceived, undefined);
  assert.equal(normalizeAttempt({ id: 1, status: 'scored', execStatus: 'completed', changelog: marker, scoringState: { state: 'final', scoreIsFinal: true } }).bundleNotReceived, undefined);
  // The Worker's receipt time is kept: it is the platform's evidence that the bundle arrived.
  assert.equal(normalizeAttempt({ id: 2, scoringQueue: { stage: 'queued', workerReceivedAt: '2026-11-05T06:50:00+00:00' } }).scoringQueue.workerReceivedAt, '2026-11-05T06:50:00+00:00');
  // The agent's text view of one submission says both.
  const closedText = formatAttempt(normalizeAttempt({ id: 63116, status: 'pending_review', execStatus: 'failed', changelog: marker, scoringState: { state: 'failed' } }));
  assert.match(closedText, /closed by the platform: bundle not received（未收到评测包）.*only a new submission, confirmed by the user, helps/);
  assert.doesNotMatch(closedText, /re-submit|我们没有收到/);
  assert.match(formatAttempt(queued), /- queue stage: awaiting_receipt · Worker receipt: not yet/);
});

test('#62: listMyAgents reads the account\'s Agent accounts with the token, and attempts keep the quota and Agent flags', async () => {
  const requests = [];
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test', token: 'synthetic-token-62',
    fetchImpl: async (url, init) => {
      requests.push([String(url), init.headers.authorization]);
      if (String(url).endsWith('/agent/register')) {
        return jsonResponse([
          { agentUser: { id: 'opencode-glm', name: 'opencode-glm', agentFramework: 'opencode', operatorConfirmed: true, operatorId: '1', userType: 'agent' }, persona: null },
          { agentUser: { id: 'pending-agent', name: 'Pending', agentFramework: 'Codex', operatorConfirmed: false }, persona: null },
          { agentUser: { name: 'no id' } },
        ]);
      }
      return jsonResponse({ attempts: [{ id: 9, authorId: 'opencode-glm', author_name: 'opencode-glm', authorIsAgent: true, countsTowardQuota: false, created_at: '2026-11-06T00:00:00Z', status: 'scored' }], total: 1 });
    },
  });
  assert.deepEqual(await client.listMyAgents(), { items: [
    { id: 'opencode-glm', name: 'opencode-glm', framework: 'opencode', confirmed: true },
    { id: 'pending-agent', name: 'Pending', framework: 'Codex', confirmed: false },
  ] });
  assert.deepEqual(requests[0], ['https://example.test/api/agent/register', 'Bearer synthetic-token-62']);
  const listed = await client.listAttempts('challenge-a', { sort: 'newest', limit: 100 });
  assert.equal(listed.items[0].authorId, 'opencode-glm');
  assert.equal(listed.items[0].authorName, 'opencode-glm');
  assert.equal(listed.items[0].authorIsAgent, true);
  assert.equal(listed.items[0].countsTowardQuota, false);
  assert.equal(listed.items[0].createdAt, '2026-11-06T00:00:00Z');
  const anonymous = createPlaygroundClient({ baseUrl: 'https://example.test', fetchImpl: () => assert.fail('must not fetch') });
  await assert.rejects(() => anonymous.listMyAgents(), (error) => error.code === 'authentication_required');
});

test('#112: listTaggedChallengeTags reads every page the contest tag selects anonymously and keeps the other tags of each challenge', async () => {
  const requests = [];
  const authorizations = [];
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test', token: 'synthetic-token-62',
    fetchImpl: async (url, init) => {
      requests.push(url);
      authorizations.push(init.headers.authorization);
      const page = Number(url.searchParams.get('page'));
      if (page === 1) {
        return jsonResponse({
          items: [
            { id: 'c-1', tags: [{ name: '追光者计划·招募赛' }, { name: '材料' }] },
            { id: 'c-2', tags: ['追光者计划·招募赛', ' 生物 '] },
            { id: '', tags: ['追光者计划·招募赛', '材料'] },
            'not an object',
          ],
          has_more: true,
        });
      }
      return jsonResponse({ items: [{ id: 'c-4', tags: [{ name: '' }, 42, { name: '追光者计划·招募赛' }, { name: '物理' }] }], has_more: false });
    },
  });

  assert.deepEqual(await client.listTaggedChallengeTags(' 追光者计划·招募赛 '), { rows: [
    { id: 'c-1', tags: ['追光者计划·招募赛', '材料'] },
    { id: 'c-2', tags: ['追光者计划·招募赛', '生物'] },
    { id: 'c-4', tags: ['追光者计划·招募赛', '物理'] },
  ] });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].origin + requests[0].pathname, 'https://example.test/api/challenges');
  // Only the contest's own tag selects the read, so a challenge outside it never reaches a group.
  assert.equal(requests[0].searchParams.get('tag'), '追光者计划·招募赛');
  assert.equal(requests[0].searchParams.get('per_page'), '50');
  assert.deepEqual(requests.map((url) => url.searchParams.get('page')), ['1', '2']);
  assert.equal(requests[1].searchParams.get('tag'), '追光者计划·招募赛');
  // A public grouping is read without the account's token, so one account's answer is never cached for another.
  assert.deepEqual(authorizations, [undefined, undefined]);

  await assert.rejects(
    () => client.listTaggedChallengeTags('   '),
    (error) => error instanceof PlaygroundApiError && error.code === 'invalid_argument',
  );
});

test('#112: a grouping read that cannot be finished or whose filter was ignored fails instead of answering a short list', async () => {
  let pages = 0;
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async (url) => {
      pages += 1;
      return jsonResponse({ items: [{ id: `c-${url.searchParams.get('page')}`, tags: ['材料'] }], has_more: true });
    },
  });
  // A grouping built from an incomplete read would miscount, so the read fails and its caller keeps the
  // grouping it already has.
  await assert.rejects(
    () => client.listTaggedChallengeTags('材料'),
    (error) => error instanceof PlaygroundApiError && error.code === 'incomplete_list',
  );
  assert.equal(pages, 6);

  let emptyPages = 0;
  const emptyPage = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async () => { emptyPages += 1; return jsonResponse({ items: [], has_more: true }); },
  });
  // A page that answers nothing while the list still says there is more is not an empty grouping either.
  await assert.rejects(
    () => emptyPage.listTaggedChallengeTags('追光者计划·招募赛'),
    (error) => error instanceof PlaygroundApiError && error.code === 'incomplete_list',
  );
  assert.equal(emptyPages, 1);

  const ignoredTag = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async () => jsonResponse({ items: [{ id: 'other-contest', tags: ['岗位·运营实习生'] }], has_more: false }),
  });
  await assert.rejects(
    () => ignoredTag.listTaggedChallengeTags('追光者计划·招募赛'),
    (error) => error instanceof PlaygroundApiError && error.code === 'invalid_response',
  );

  const broken = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async () => jsonResponse({ total: 3 }),
  });
  await assert.rejects(
    () => broken.listTaggedChallengeTags('追光者计划·招募赛'),
    (error) => error instanceof PlaygroundApiError && error.code === 'invalid_response',
  );
});

test('#112: listSeasonTracks groups a season by the track of each challenge and skips challenges without one', async () => {
  const requests = [];
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test', token: 'synthetic-token-62',
    fetchImpl: async (url, init) => {
      requests.push(url);
      assert.equal(init.headers.authorization, undefined, 'a public season grouping is read anonymously');
      return jsonResponse({
        items: [
          { id: 'p-1', hackathon: { season: 2, track: 'reproduction', trackZh: ' 复现赛道 ' } },
          { id: 'p-2', hackathon: { season: '2', track: 'innovation' } },
          { id: 'p-3', hackathon: {} },
          { id: 'p-4' },
          { id: 'p-5', hackathon: 'innovation' },
        ],
        has_more: false,
      });
    },
  });

  assert.deepEqual(await client.listSeasonTracks(' s2 '), { rows: [
    { id: 'p-1', track: 'reproduction', trackZh: '复现赛道' },
    { id: 'p-2', track: 'innovation' },
  ] });
  assert.equal(requests[0].searchParams.get('season'), 's2');
  assert.equal(requests[0].searchParams.get('page'), '1');

  for (const season of ['', '  ', 'two words', '../s2', 's'.repeat(41), null]) {
    await assert.rejects(
      () => client.listSeasonTracks(season),
      (error) => error instanceof PlaygroundApiError && error.code === 'invalid_argument',
      JSON.stringify(season),
    );
  }

  // The platform answers an unknown season with the unfiltered list, which would group another season's
  // challenges under this one.
  const ignoredSeason = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async () => jsonResponse({ items: [{ id: 'q-1', hackathon: { season: 3, track: 's3' } }], has_more: false }),
  });
  await assert.rejects(
    () => ignoredSeason.listSeasonTracks('s2'),
    (error) => error instanceof PlaygroundApiError && error.code === 'invalid_response' && /ignored the season filter "s2"/.test(error.message),
  );
});

test('#112: getSeasonRounds keeps the order the platform returns its rounds in and drops rounds it could not query', async () => {
  const requests = [];
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test', token: 'synthetic-token-62',
    fetchImpl: async (url, init) => {
      requests.push(url);
      assert.equal(init.headers.authorization, undefined, 'the public round list is read anonymously');
      return jsonResponse({
        currentSeq: 2,
        rounds: [
          { seq: 2, phase: 'running', startAt: '2026-11-01T00:00:00Z', endAt: '2026-11-30T00:00:00Z', challengeCount: 3, challengeIds: ['k-3', 'k-4', ''] },
          { seq: 1, phase: ' ended ', challengeIds: ['k-1', 'k-2'] },
          { seq: 0, challengeIds: ['k-9'] },
          { seq: 3 },
          { challengeIds: ['k-8'] },
          'not an object',
        ],
      });
    },
  });

  const result = await client.getSeasonRounds('knight-s4');
  assert.equal(result.currentSeq, 2);
  // The endpoint lists the rounds in the order of their time windows; `seq` never reorders them here.
  assert.deepEqual(result.rounds, [
    { seq: 2, phase: 'running', startAt: '2026-11-01T00:00:00Z', endAt: '2026-11-30T00:00:00Z', challengeCount: 3, challengeIds: ['k-3', 'k-4'] },
    // Without a `challengeCount` the queried ids are the count, so a group's number matches its rows.
    { seq: 1, phase: 'ended', challengeCount: 2, challengeIds: ['k-1', 'k-2'] },
  ]);
  assert.equal(requests[0].origin + requests[0].pathname, 'https://example.test/api/hackathon/seasons/by-slug/knight-s4/rounds');

  await assert.rejects(
    () => client.getSeasonRounds('not a slug'),
    (error) => error instanceof PlaygroundApiError && error.code === 'invalid_argument',
  );
  const broken = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async () => jsonResponse({ currentSeq: 1 }),
  });
  await assert.rejects(
    () => broken.getSeasonRounds('knight-s4'),
    (error) => error instanceof PlaygroundApiError && error.code === 'invalid_response',
  );
});

test('transient late_scored 0-score without execStatus stays non-final for 10 minutes, then settles', async () => {
  const createdAt = '2026-12-10T10:00:00Z';
  const createdMs = Date.parse(createdAt);
  const future = createdMs - 1;
  const startEdge = createdMs;
  const within = createdMs + 9 * 60 * 1000;
  const exactEdge = createdMs + 10 * 60 * 1000;
  const past = createdMs + 10 * 60 * 1000 + 1;

  const camelRaw = {
    id: 901,
    challengeId: 'demo',
    status: 'late_scored',
    score: 0,
    execStatus: null,
    createdAt,
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0 },
  };
  const snakeRaw = {
    id: 902,
    challenge_id: 'demo',
    status: 'late_scored',
    score: 0,
    exec_status: null,
    created_at: createdAt,
    scoring_state: 'late_scored',
  };

  for (const now of [startEdge, createdMs + 30_000, within, exactEdge]) {
    const camel = normalizeAttempt(camelRaw, { now });
    assert.equal(camel.scoringState.scoreIsFinal, false);
    assert.equal(camel.scoringState.displayScore, undefined);
    assert.equal(camel.execStatus, undefined);

    const snake = normalizeAttempt(snakeRaw, { now });
    assert.equal(snake.scoringState.scoreIsFinal, false);
    assert.equal(snake.scoringState.displayScore, undefined);
  }

  // Future-dated createdAt (negative age) must NOT stay non-final indefinitely.
  const futureCamel = normalizeAttempt(camelRaw, { now: future });
  assert.equal(futureCamel.scoringState.scoreIsFinal, true);
  assert.equal(futureCamel.scoringState.displayScore, 0);
  const futureSnake = normalizeAttempt(snakeRaw, { now: future });
  assert.equal(futureSnake.scoringState.scoreIsFinal, true);
  assert.equal(futureSnake.scoringState.displayScore, 0);

  // After 10 minutes, settles as final 0 and latches lateZeroSettled so a clock rollback cannot un-settle it.
  const settledCamel = normalizeAttempt(camelRaw, { now: past });
  assert.equal(settledCamel.scoringState.scoreIsFinal, true);
  assert.equal(settledCamel.scoringState.displayScore, 0);
  assert.equal(settledCamel.lateZeroSettled, true);

  const settledSnake = normalizeAttempt(snakeRaw, { now: past });
  assert.equal(settledSnake.scoringState.scoreIsFinal, true);
  assert.equal(settledSnake.scoringState.displayScore, 0);
  assert.equal(settledSnake.lateZeroSettled, true);

  // Settles immediately when score > 0, execStatus is present, zeroReason is set, or bundleNotReceived is true.
  const positive = normalizeAttempt({ ...camelRaw, score: 42, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 42 } }, { now: within });
  assert.equal(positive.scoringState.scoreIsFinal, true);
  assert.equal(positive.scoringState.displayScore, 42);

  const withExec = normalizeAttempt({ ...camelRaw, execStatus: 'succeeded' }, { now: within });
  assert.equal(withExec.execStatus, 'succeeded');
  assert.equal(withExec.scoringState.scoreIsFinal, true);
  assert.equal(withExec.scoringState.displayScore, 0);

  const withZeroReason = normalizeAttempt({
    ...camelRaw,
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0, zeroReason: 'wrong_format' },
  }, { now: within });
  assert.equal(withZeroReason.scoringState.scoreIsFinal, true);
  assert.equal(withZeroReason.scoringState.displayScore, 0);

  const bundleMissing = normalizeAttempt({
    ...camelRaw,
    execStatus: 'failed',
    execLog: '[Not evaluated - bundle missing]',
    scoringState: { state: 'failed', scoreIsFinal: false },
  }, { now: within });
  assert.equal(bundleMissing.bundleNotReceived, true);
  assert.equal(bundleMissing.scoringState.scoreIsFinal, false);

  // Client-level injectable `now` flows into getAttempt and listAttempts deterministically.
  let clock = within;
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    now: () => clock,
    fetchImpl: async (url) => (url.pathname.endsWith('/attempts')
      ? jsonResponse({ attempts: [snakeRaw], total: 1 })
      : jsonResponse(camelRaw)),
  });
  assert.equal((await client.getAttempt(901)).scoringState.scoreIsFinal, false);
  assert.equal((await client.listAttempts('demo')).items[0].scoringState.scoreIsFinal, false);
  clock = past;
  assert.equal((await client.getAttempt(901)).scoringState.scoreIsFinal, true);
  assert.equal((await client.listAttempts('demo')).items[0].scoringState.scoreIsFinal, true);
});

test('normalizeAttempt and formatAttempt recognize jobId, evaluation_failed, and ready-without-job states', () => {
  const withJob = normalizeAttempt({
    id: 101,
    status: 'submitted',
    bundleStatus: 'ready',
    job_id: 'job-abc-123',
    exec_status: 'running',
    scoringState: { state: 'queued', scoreIsFinal: false },
  });
  assert.equal(withJob.jobId, 'job-abc-123');
  assert.equal(withJob.execStatus, 'running');
  assert.equal(withJob.bundleReadyWithoutJob, undefined);
  assert.match(formatAttempt(withJob), /job id: `job-abc-123`/);
  assert.match(formatAttempt(withJob), /exec status: running/);

  const numericJob = normalizeAttempt({ id: 102, status: 'submitted', bundleStatus: 'ready', jobId: 7788 });
  assert.equal(numericJob.jobId, '7788');
  assert.equal(numericJob.bundleReadyWithoutJob, undefined);

  const readyNoJob = normalizeAttempt({
    id: 103,
    status: 'submitted',
    bundleStatus: 'ready',
    job_id: null,
    scoringState: { state: 'queued', scoreIsFinal: false },
  });
  assert.equal(readyNoJob.jobId, undefined);
  assert.equal(readyNoJob.bundleReadyWithoutJob, true);
  assert.match(formatAttempt(readyNoJob), /bundle is ready, but no evaluation job ID/);

  // Explicit null jobId in list mode (detailed: false) is flagged, while omitted jobId is not flagged in either mode.
  const listNullJob = normalizeAttempt({
    id: 1031,
    status: 'submitted',
    bundleStatus: 'ready',
    job_id: null,
    scoringState: { state: 'queued', scoreIsFinal: false },
  }, { detailed: false });
  assert.equal(listNullJob.bundleReadyWithoutJob, true);

  for (const detailed of [true, false]) {
    const omittedJob = normalizeAttempt({
      id: 1032,
      status: 'submitted',
      bundleStatus: 'ready',
      scoringState: { state: 'queued', scoreIsFinal: false },
    }, { detailed });
    assert.equal(omittedJob.bundleReadyWithoutJob, undefined, `detailed=${detailed}`);
  }

  // Finalized or worker-received attempts with bundleStatus=ready and no jobId are not flagged.
  assert.equal(normalizeAttempt({
    id: 104,
    status: 'scored',
    score: 80,
    bundleStatus: 'ready',
    job_id: null,
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 80 },
  }).bundleReadyWithoutJob, undefined);
  assert.equal(normalizeAttempt({
    id: 105,
    status: 'submitted',
    bundleStatus: 'ready',
    job_id: null,
    scoringQueue: { stage: 'queued', workerReceivedAt: '2026-12-10T10:01:00Z' },
    scoringState: { state: 'queued', scoreIsFinal: false },
  }).bundleReadyWithoutJob, undefined);

  // evaluation_failed across status, scoringState, or execStatus.
  for (const raw of [
    { id: 106, status: 'evaluation_failed', score: 0, bundleStatus: 'ready', job_id: 'job-fail' },
    { id: 107, status: 'submitted', scoring_state: 'evaluation_failed', score: 0 },
    { id: 108, status: 'submitted', exec_status: 'evaluation_failed', score: 0 },
  ]) {
    const attempt = normalizeAttempt(raw);
    assert.equal(attempt.evaluationFailed, true, `attempt ${raw.id}`);
    assert.notEqual(attempt.scoringState?.scoreIsFinal, true, `attempt ${raw.id}`);
    const md = formatAttempt(attempt);
    assert.match(md, /terminal failure: evaluation failed（evaluation_failed）/, `attempt ${raw.id}`);
    assert.match(md, /Do not reuse this submission ID for re-upload/, `attempt ${raw.id}`);
  }
});

test('publicDiscussUrl builds safe discuss links and listAttempts honors explicit authenticated vs anonymous tokens', async () => {
  assert.equal(publicDiscussUrl('https://play.bohrium.com/api'), 'https://play.bohrium.com/discuss');
  assert.equal(publicDiscussUrl('https://user:secret@example.test/tenant/api?k=v#h'), 'https://example.test/tenant/discuss');
  assert.equal(publicDiscussUrl('http://127.0.0.1:15000/api'), 'http://127.0.0.1:15000/discuss');
  assert.equal(publicDiscussUrl('http://example.test/api'), undefined);
  assert.equal(publicDiscussUrl('javascript:alert(1)'), undefined);

  const calls = [];
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test/api',
    token: 'signed-in-token',
    fetchImpl: async (_url, init) => {
      calls.push({ auth: init.headers.authorization, credentials: init.credentials });
      return jsonResponse({ attempts: [{ id: 1, score: 42, scoringState: { scoreIsFinal: true } }], total: 1 });
    },
  });
  await client.listAttempts('c1', { sort: 'score', perPage: 30 }, { token: 'signed-in-token', sync: false });
  await client.listAttempts('c1', { sort: 'score', perPage: 30 }, { token: '', sync: false });
  assert.deepEqual(calls, [
    { auth: 'Bearer signed-in-token', credentials: undefined },
    { auth: undefined, credentials: 'omit' },
  ]);
});

test('normalizeAttempt parses quota_charged, non_scored_subtype, diagnostics, and bounded redacted report', async () => {
  const { isLongQueueWaitWithoutWorker } = await import('../lib/task/evidence.js');

  // quota_charged maps 0/false -> false, 1/true -> true, while explicit countsTowardQuota / counts_toward_quota wins.
  assert.equal(normalizeAttempt({ id: 201, quota_charged: 0 }).countsTowardQuota, false);
  assert.equal(normalizeAttempt({ id: 202, quota_charged: false }).countsTowardQuota, false);
  assert.equal(normalizeAttempt({ id: 203, quota_charged: 1 }).countsTowardQuota, true);
  assert.equal(normalizeAttempt({ id: 204, quota_charged: true }).countsTowardQuota, true);
  assert.equal(normalizeAttempt({ id: 205, countsTowardQuota: true, quota_charged: 0 }).countsTowardQuota, true);
  assert.equal(normalizeAttempt({ id: 206, counts_toward_quota: false, quota_charged: 1 }).countsTowardQuota, false);
  assert.equal(normalizeAttempt({ id: 207 }).countsTowardQuota, undefined);

  // non_scored_subtype / nonScoredSubtype in list and detail shapes, bounded and stripped of control chars.
  const listRow = normalizeAttempt({
    id: 208,
    quota_charged: 0,
    non_scored_subtype: 'evaluation_error\u0007',
    zero_reason: 'missing_output_json',
    worker_status: 'container_oom',
    scoring_queue: {
      stage: 'awaiting_receipt',
      queue_position: 4,
      waiting_seconds: 8100,
      submitted_at: '2026-12-10T08:00:00Z',
      worker_received_at: null,
    },
  }, { detailed: false });
  assert.equal(listRow.countsTowardQuota, false);
  assert.equal(listRow.nonScoredSubtype, 'evaluation_error');
  assert.equal(listRow.zeroReason, 'missing_output_json');
  assert.equal(listRow.workerStatus, 'container_oom');
  assert.deepEqual(listRow.scoringQueue, {
    stage: 'awaiting_receipt',
    queuePosition: 4,
    waitingSeconds: 8100,
    submittedAt: '2026-12-10T08:00:00Z',
  });
  assert.equal(isLongQueueWaitWithoutWorker(listRow), true);

  // Long-wait boundary: <= 7200s or workerReceivedAt present must NOT trigger long-wait hint.
  assert.equal(isLongQueueWaitWithoutWorker({
    status: 'submitted',
    scoringQueue: { stage: 'awaiting_receipt', waitingSeconds: 7200 },
  }), false);
  assert.equal(isLongQueueWaitWithoutWorker({
    status: 'submitted',
    scoringQueue: { stage: 'queued', waitingSeconds: 9000, workerReceivedAt: '2026-12-10T08:30:00Z' },
  }), false);

  // Bounded & secret-redacted report extracted only when includeScoringDetails: true.
  const secretReport = 'Evaluator failed: Authorization: Bearer topsecret123 sk-1234567890abcdefghij api_key=secret99999 user@example.test /home/alice/secret/run.py ' + 'x'.repeat(2500);
  const withoutDetails = normalizeAttempt({
    id: 209,
    report: secretReport,
    scoringDetails: { summary: 'Score summary', report: 'Fallback report' },
  });
  assert.equal(withoutDetails.report, undefined);
  assert.equal(withoutDetails.scoringDetails, undefined);

  const withStringReport = normalizeAttempt({
    id: 210,
    report: secretReport,
    scoringDetails: { summary: 'Score summary' },
  }, { includeScoringDetails: true });
  assert.ok(typeof withStringReport.report === 'string' && withStringReport.report.length <= 1500);
  assert.doesNotMatch(withStringReport.report, /topsecret123|sk-1234567890|secret99999|user@example\.test|\/home\/alice/);
  assert.match(withStringReport.report, /<已隐藏>/);
  assert.match(withStringReport.report, /<邮箱>/);

  const withNestedObjectReport = normalizeAttempt({
    id: 211,
    scoring_details: {
      summary: 'Rubric check',
      report: {
        verdict: 'failed',
        reason: 'Missing output file',
        errors: ['outputs/result.json missing', 'api_key=leaked12345'],
      },
    },
  }, { includeScoringDetails: true });
  assert.equal(withNestedObjectReport.scoringDetails.summary, 'Rubric check');
  assert.match(withNestedObjectReport.report, /verdict: failed/);
  assert.match(withNestedObjectReport.report, /Missing output file/);
  assert.doesNotMatch(withNestedObjectReport.report, /leaked12345/);

  // Redacted scoringDetails never exposes nested report and redacts secrets in redacted info.
  const redactedAttempt = normalizeAttempt({
    id: 212,
    scoring_details: { redacted: true, info: 'Hidden during contest sk-1234567890abcdefghij', report: 'Secret report text' },
  }, { includeScoringDetails: true });
  assert.equal(redactedAttempt.scoringDetails.redacted, true);
  assert.doesNotMatch(redactedAttempt.scoringDetails.info, /sk-1234567890abcdefghij/);
  assert.match(redactedAttempt.scoringDetails.info, /<已隐藏>/);
  assert.equal(redactedAttempt.report, undefined);

  // Every scoringDetails string field (summary, info, milestones, details) and zeroReason redacts credentials.
  const leaked = normalizeAttempt({
    id: 215,
    zeroReason: 'Auth failed: Bearer secret-zero-tok',
    scoringDetails: {
      summary: 'Check failed sk-1234567890abcdefghij',
      info: 'Authorization: Bearer bearer-secret-info',
      milestones: [{ id: 'm-sk-1234567890abcdefghij', level: 'fail api_key=levelsecret123', weight_pct: 50, reason: 'ghp_1234567890abcdefghijklmno' }],
      details: { 'metric api_key=labelsecret123': { value: 'sk-abcdefghij1234567890', score: 0, note: 'token=notesecret12345' } },
    },
  }, { includeScoringDetails: true });
  const serializedLeaked = JSON.stringify(leaked);
  assert.doesNotMatch(serializedLeaked, /secret-zero-tok|sk-1234567890abcdefghij|bearer-secret-info|levelsecret123|ghp_1234567890|labelsecret123|sk-abcdefghij1234567890|notesecret12345/);
  assert.match(leaked.scoringDetails.summary, /<已隐藏>/);
  assert.match(leaked.scoringDetails.info, /<已隐藏>/);
  assert.match(leaked.scoringDetails.milestones[0].reason, /<已隐藏>/);
  assert.match(leaked.scoringDetails.details[0].note, /<已隐藏>/);
  assert.match(leaked.zeroReason, /<已隐藏>/);

  // formatAttempt renders queue position, wait duration, >2h hint, quota, subtype, zeroReason, workerStatus, scoringDetails, report.
  const longWaitMd = formatAttempt({
    ...listRow,
    scoringDetails: { summary: 'Checker timed out' },
    report: 'verdict: failed\nreason: container OOM',
  });
  assert.match(longWaitMd, /- quota: 不扣次 \(does not count toward quota\)/);
  assert.match(longWaitMd, /- non-scored subtype: `evaluation_error`/);
  assert.match(longWaitMd, /position: #4/);
  assert.match(longWaitMd, /wait: 2h 15m/);
  assert.match(longWaitMd, /queued at: 2026-12-10 08:00:00Z/);
  assert.match(longWaitMd, /queue wait note \(>2h without Worker receipt\)/);
  assert.match(longWaitMd, /等待已超过 2 小时/);
  assert.match(longWaitMd, /- worker status: container_oom/);
  assert.match(longWaitMd, /- zero reason: missing_output_json/);
  assert.match(longWaitMd, /## Scoring details/);
  assert.match(longWaitMd, /Checker timed out/);
  assert.match(longWaitMd, /## Report/);
  assert.match(longWaitMd, /container OOM/);

  // Short wait or worker received must NOT include >2h hint; countsTowardQuota=true renders 占名额.
  const shortWaitMd = formatAttempt(normalizeAttempt({
    id: 213,
    quota_charged: 1,
    scoringQueue: { stage: 'queued', queuePosition: 2, waitingSeconds: 3600 },
  }));
  assert.match(shortWaitMd, /- quota: 占名额 \(counts toward quota\)/);
  assert.match(shortWaitMd, /position: #2 · wait: 1h/);
  assert.doesNotMatch(shortWaitMd, /queue wait note|>2h/);

  const receivedWaitMd = formatAttempt(normalizeAttempt({
    id: 214,
    scoringQueue: { stage: 'queued', queuePosition: 1, waitingSeconds: 9000, workerReceivedAt: '2026-12-10T09:00:00Z' },
  }));
  assert.match(receivedWaitMd, /Worker received the bundle: 2026-12-10 09:00:00Z/);
  assert.doesNotMatch(receivedWaitMd, /queue wait note|>2h/);

  const notScoredMd = formatAttempt(normalizeAttempt({
    id: 215,
    status: 'pending_review',
    score: 5,
    countsTowardQuota: false,
    scoringState: { state: 'not_scored', scoreIsFinal: false, displayScore: null },
  }));
  assert.match(notScoredMd, /score: not scored/);
  assert.match(notScoredMd, /- final score: not scored/);
  assert.doesNotMatch(notScoredMd, /pending \(not_scored\)|not final/);
});

test('[081] challengeLifecycleState classifies unstarted, closed, open, and past-deadline edge cases', () => {
  const now = Date.parse('2026-12-15T00:00:00Z');
  for (const status of ['upcoming', 'unstarted', 'not_started', 'not-started', 'UPCOMING', 'scheduled', 'pending_start']) {
    assert.equal(challengeLifecycleState({ status }, now), 'unstarted', status);
  }
  for (const status of ['closed', 'ended', 'archived', 'finished', 'expired', 'CLOSED']) {
    assert.equal(challengeLifecycleState({ status }, now), 'closed', status);
  }
  // Future startsAt / startAt -> unstarted; exact boundary -> open.
  assert.equal(challengeLifecycleState({ status: 'open', startsAt: '2026-12-15T00:00:01Z' }, now), 'unstarted');
  assert.equal(challengeLifecycleState({ startAt: '2026-12-20T08:00:00+08:00' }, now), 'unstarted');
  assert.equal(challengeLifecycleState({ starts_at: '2026-12-15 00:00:01' }, now), 'unstarted');
  assert.equal(challengeLifecycleState({ status: 'open', startsAt: '2026-12-15T00:00:00Z' }, now), 'open');

  // Past endsAt / endAt / deadline -> closed even when raw status is open; exact boundary -> open.
  assert.equal(challengeLifecycleState({ status: 'open', endsAt: '2026-12-14T23:59:59Z' }, now), 'closed');
  assert.equal(challengeLifecycleState({ status: 'open', endAt: '2026-12-14T23:59:59Z' }, now), 'closed');
  assert.equal(challengeLifecycleState({ status: 'open', deadline: '2026-12-14 23:59:59' }, now), 'closed');
  assert.equal(challengeLifecycleState({ status: 'open', endsAt: '2026-12-15T00:00:00Z' }, now), 'open');

  // Explicit lifecycle statuses take precedence over timestamps.
  assert.equal(challengeLifecycleState({ status: 'closed', startsAt: '2030-01-01T00:00:00Z' }, now), 'closed');
  assert.equal(challengeLifecycleState({ status: 'upcoming', endsAt: '2020-01-01T00:00:00Z' }, now), 'unstarted');

  // Ongoing, undated, invalid dates, and empty inputs default safely to open.
  assert.equal(challengeLifecycleState({ status: 'open', startsAt: '2026-12-01T00:00:00Z', endsAt: '2026-12-31T00:00:00Z' }, now), 'open');
  assert.equal(challengeLifecycleState({ status: 'open' }, now), 'open');
  assert.equal(challengeLifecycleState({ startsAt: '2026-02-30T12:00:00Z', endsAt: 'not-a-date' }, now), 'open');
  assert.equal(challengeLifecycleState({ startsAt: '2099-01-01T24:00:00Z', endsAt: '2020-01-01T24:00:00Z' }, now), 'open');
  assert.equal(challengeLifecycleState(null, now), 'open');
  assert.equal(challengeLifecycleState(undefined, now), 'open');
});

test('[081] listChallenges and getChallenge preserve valid startsAt, endsAt, and deadline while dropping invalid timestamps', async () => {
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async (url) => {
      if (url.pathname === '/api/challenges') {
        return jsonResponse({
          total: 3,
          items: [
            { id: 'upcoming-1', title: 'Upcoming', status: 'open', startAt: '2030-01-01T00:00:00Z', end_at: '2030-02-01T00:00:00Z' },
            { id: 'bad-dates', title: 'Bad', status: 'open', startsAt: '2026-02-30T00:00:00Z', deadline: 'invalid', endsAt: 1234 },
            { id: 'fallback-valid', title: 'Fallback', status: 'open', startsAt: 'bad', startAt: '2030-03-01T00:00:00Z', endsAt: 'invalid', endAt: '2020-01-01T00:00:00Z', deadline: 'bad', deadline_at: '2020-01-02T00:00:00Z' },
          ],
        });
      }
      return jsonResponse({
        id: 'closed-1',
        title: 'Closed',
        status: 'open',
        content: '# Body',
        starts_at: '2026-01-01T00:00:00Z',
        endsAt: '2026-06-01T12:00:00+08:00',
        deadline_at: '2026-06-01 04:00:00',
      });
    },
  });
  const list = await client.listChallenges();
  assert.equal(list.items[0].startsAt, '2030-01-01T00:00:00Z');
  assert.equal(list.items[0].endsAt, '2030-02-01T00:00:00Z');
  assert.equal(list.items[0].deadline, undefined);
  assert.equal(list.items[1].startsAt, undefined);
  assert.equal(list.items[1].endsAt, undefined);
  assert.equal(list.items[1].deadline, undefined);
  assert.equal(list.items[2].startsAt, '2030-03-01T00:00:00Z');
  assert.equal(list.items[2].endsAt, '2020-01-01T00:00:00Z');
  assert.equal(list.items[2].deadline, '2020-01-02T00:00:00Z');

  const detail = await client.getChallenge('closed-1');
  assert.equal(detail.startsAt, '2026-01-01T00:00:00Z');
  assert.equal(detail.endsAt, '2026-06-01T12:00:00+08:00');
  assert.equal(detail.deadline, '2026-06-01 04:00:00');
});

test('[G0] buildUserAgent formats RFC 9110 plugin User-Agent and createPlaygroundClient sends it on API and schedule reads', async () => {
  assert.equal(
    buildUserAgent('0.9.0-beta.3'),
    'dsh-playground/0.9.0-beta.3 (+https://github.com/tjyyy3/dsh-playground)',
  );
  assert.equal(
    buildUserAgent('1.2.3'),
    'dsh-playground/1.2.3 (+https://github.com/tjyyy3/dsh-playground)',
  );
  for (const bad of [null, undefined, '', 'not-semver', '1.0.0\r\nX-Evil: 1', 'alice@hostname', '1.0.0 (unclosed']) {
    assert.equal(
      buildUserAgent(bad),
      'dsh-playground/unknown (+https://github.com/tjyyy3/dsh-playground)',
    );
  }

  const manifestVersion = readManifestVersion();
  assert.ok(manifestVersion, 'package.json exposes a valid SemVer version');
  const expectedDefaultUa = buildUserAgent(manifestVersion);

  const seen = [];
  const client = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async (url, init) => {
      const headers = new Headers(init?.headers);
      seen.push({
        url: String(url),
        userAgent: headers.get('user-agent'),
        customHeaders: [...headers.keys()].filter((name) => name.startsWith('x-')),
      });
      const href = String(url);
      if (href.includes('/api/challenges')) {
        return jsonResponse({ total: 0, items: [] });
      }
      if (href.endsWith('/assets/index-test.js')) {
        return new Response('export const schedule = {};', { status: 200, headers: { 'content-type': 'application/javascript' } });
      }
      return new Response('<!doctype html><script type="module" src="/assets/index-test.js"></script>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    },
  });

  await client.listChallenges();
  await client.getCompetitionSchedules({ force: true }).catch(() => {});

  assert.ok(seen.some((entry) => entry.url.includes('/api/challenges')), 'captured REST API request');
  assert.ok(seen.some((entry) => !entry.url.includes('/api/') && !entry.url.endsWith('.js')), 'captured public schedule HTML request');
  assert.ok(seen.some((entry) => entry.url.endsWith('/assets/index-test.js')), 'captured public schedule JS bundle request');
  for (const entry of seen) {
    assert.equal(entry.userAgent, expectedDefaultUa, `expected User-Agent on ${entry.url}`);
    assert.deepEqual(entry.customHeaders, [], `no custom X-* headers on ${entry.url}`);
  }

  let versionedUa;
  const versionedClient = createPlaygroundClient({
    baseUrl: 'https://example.test',
    readVersion: () => '9.9.9-beta.1',
    fetchImpl: async (_url, init) => {
      versionedUa = new Headers(init?.headers).get('user-agent');
      return jsonResponse({ total: 0, items: [] });
    },
  });
  await versionedClient.listChallenges();
  assert.equal(versionedUa, 'dsh-playground/9.9.9-beta.1 (+https://github.com/tjyyy3/dsh-playground)');

  let fallbackUa;
  const fallbackClient = createPlaygroundClient({
    baseUrl: 'https://example.test',
    readVersion: () => 'invalid/user@host',
    fetchImpl: async (_url, init) => {
      fallbackUa = new Headers(init?.headers).get('user-agent');
      return jsonResponse({ total: 0, items: [] });
    },
  });
  await fallbackClient.listChallenges();
  assert.equal(fallbackUa, 'dsh-playground/unknown (+https://github.com/tjyyy3/dsh-playground)');
});

test('[B09] normalizeAttempt preserves milestone achieved flag and status while omitting absent fields', () => {
  const normalized = normalizeAttempt({
    id: 88,
    scoringDetails: {
      milestones: [
        { id: 'M1', level: 'L1', weight_pct: 40, achieved: true, reason: 'Passed tier 1' },
        { id: 'M2', level: 'L2', weightPct: 60, achieved: false, status: 'missed', reason: 'Out of tolerance' },
        { id: 'M3', level: 'L3', passed: true },
      ],
    },
  }, { includeScoringDetails: true });
  assert.deepEqual(normalized.scoringDetails.milestones, [
    { id: 'M1', level: 'L1', weightPct: 40, reason: 'Passed tier 1', achieved: true },
    { id: 'M2', level: 'L2', weightPct: 60, reason: 'Out of tolerance', achieved: false, status: 'missed' },
    { id: 'M3', level: 'L3', achieved: true },
  ]);
});

test('[A9] getCompetitionSchedules cancels chunked bundle stream on sole-caller abort and protects shared-flight callers', async () => {
  const html = '<!doctype html><script type="module" src="/assets/index-stream.js"></script>';
  const bundleBody = `
    const slots = Object.freeze([{key: "a", challengeId: "weekly-stream-1"}]);
    const bohr = Object.freeze([{slug: "1", labelZh: "第一期", startAt: "2026-10-21T16:00:00+08:00", endAt: "2026-12-31T16:00:00+08:00", layout: "challenges", slots}]
      .map(p => Object.freeze({ ...p, challengeIds: Object.freeze(p.slots.map(s => s.challengeId).filter(Boolean)) })));
    const sfP = [{key: "p1", name: {zh: "第一期"}, openAt: "2026-10-21", endAt: "2026-12-31"}];
    const sfQ = [{code: "Q1", period: "p1", direction: "optics", challengeId: "sf-1"}];
    const pkuT = [{key: "science", name: {zh: "科学挑战", en: "Science"}, desc: {zh: "科学", en: "Science"}}];
    const pkuU = [{id: "science-1", track: "science", name: {zh: "第一期", en: "Round 1"}, startAt: "2026-10-21T16:00:00+08:00", endAt: "2026-12-31T16:00:00+08:00", challenges: [{id: "pku-1"}]}];
  `;

  // 1. Sole caller aborting mid-stream cancels both fetch signal and response body stream.
  let bundleSignal;
  let streamCancelled = false;
  const streamStarted = Promise.withResolvers();
  const singleClient = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async (url, init) => {
      if (!String(url).endsWith('.js')) {
        return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      bundleSignal = init?.signal;
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(bundleBody.slice(0, 64)));
          streamStarted.resolve();
        },
        cancel() {
          streamCancelled = true;
        },
      }), { status: 200, headers: { 'content-type': 'application/javascript' } });
    },
  });
  const soleAbort = new AbortController();
  const soleRead = singleClient.getCompetitionSchedules({ revalidate: true, signal: soleAbort.signal });
  await streamStarted.promise;
  assert.equal(bundleSignal.aborted, false);
  soleAbort.abort(Object.assign(new Error('sole-cancelled'), { name: 'AbortError' }));
  await assert.rejects(soleRead, /sole-cancelled/);
  assert.equal(bundleSignal.aborted, true);
  assert.equal(streamCancelled, true);

  // 2. Shared flight: aborting 1 of 2 callers keeps the bundle stream alive for caller 2.
  let sharedSignal;
  let sharedCancelled = false;
  let sharedController;
  const sharedStarted = Promise.withResolvers();
  const sharedClient = createPlaygroundClient({
    baseUrl: 'https://example.test',
    fetchImpl: async (url, init) => {
      if (!String(url).endsWith('.js')) {
        return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      sharedSignal = init?.signal;
      return new Response(new ReadableStream({
        start(controller) {
          sharedController = controller;
          controller.enqueue(new TextEncoder().encode(bundleBody.slice(0, 64)));
          sharedStarted.resolve();
        },
        cancel() {
          sharedCancelled = true;
        },
      }), { status: 200, headers: { 'content-type': 'application/javascript' } });
    },
  });
  const abortA = new AbortController();
  const abortB = new AbortController();
  const readA = sharedClient.getCompetitionSchedules({ revalidate: true, signal: abortA.signal });
  const readB = sharedClient.getCompetitionSchedules({ revalidate: true, signal: abortB.signal });
  await sharedStarted.promise;

  abortA.abort(Object.assign(new Error('caller-a-cancelled'), { name: 'AbortError' }));
  await assert.rejects(readA, /caller-a-cancelled/);
  assert.equal(sharedSignal.aborted, false, 'shared fetch must stay active while caller B is waiting');
  assert.equal(sharedCancelled, false);

  sharedController.enqueue(new TextEncoder().encode(bundleBody.slice(64)));
  sharedController.close();
  const resB = await readB;
  assert.deepEqual(resB['bohr-product'].periods[0].challengeIds, ['weekly-stream-1']);
});

test('[A9] ordinary API request cancels independent chunked ReadableStream immediately on caller abort and timeout', async () => {
  for (const mode of ['cancelled', 'timeout']) {
    let streamCancelled = false;
    const chunkSent = Promise.withResolvers();
    const client = createPlaygroundClient({
      baseUrl: 'https://example.test/api',
      timeoutMs: mode === 'timeout' ? 30 : 10_000,
      // Intentionally ignore init.signal when creating the ReadableStream to simulate an independent stream.
      fetchImpl: async () => new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"items":['));
          chunkSent.resolve();
        },
        cancel() {
          streamCancelled = true;
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    });

    const caller = new AbortController();
    const pending = client.listChallenges({}, { signal: caller.signal });
    await chunkSent.promise;
    if (mode === 'cancelled') {
      caller.abort(Object.assign(new Error('caller-stopped'), { name: 'AbortError' }));
    }
    await assert.rejects(pending, (error) => error instanceof PlaygroundApiError && error.code === mode);
    assert.equal(streamCancelled, true, `independent stream must be cancelled on ${mode}`);
  }
});

test('[A9] pre-stream and mid-stream abort reject promptly even when reader.cancel() returns a never-settling promise', async () => {
  // 1. Pre-stream abort: signal aborts right before fetch resolves with a stream whose cancel() never settles.
  let preCancelCalled = false;
  const fetchGate = Promise.withResolvers();
  const preClient = createPlaygroundClient({
    baseUrl: 'https://example.test/api',
    fetchImpl: async () => {
      await fetchGate.promise;
      return new Response(new ReadableStream({
        pull() {},
        cancel() {
          preCancelCalled = true;
          return new Promise(() => {});
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  const preAbort = new AbortController();
  const prePending = preClient.listChallenges({}, { signal: preAbort.signal });
  preAbort.abort(Object.assign(new Error('pre-stream-cancelled'), { name: 'AbortError' }));
  fetchGate.resolve();
  const preRace = await Promise.race([
    prePending.then(() => 'resolved', (error) => ({ rejected: error })),
    new Promise((resolve) => setTimeout(() => resolve('hung'), 500)),
  ]);
  assert.notEqual(preRace, 'hung', 'pre-stream abort must not hang on pending reader.cancel()');
  assert.ok(preRace.rejected instanceof PlaygroundApiError && preRace.rejected.code === 'cancelled');
  assert.equal(preCancelCalled, true);

  // 2. Mid-stream abort: reader.cancel() never settles after reading the first chunk.
  let midCancelCalled = false;
  const chunkReady = Promise.withResolvers();
  const midClient = createPlaygroundClient({
    baseUrl: 'https://example.test/api',
    fetchImpl: async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"items":['));
        chunkReady.resolve();
      },
      cancel() {
        midCancelCalled = true;
        return new Promise(() => {});
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } }),
  });
  const midAbort = new AbortController();
  const midPending = midClient.listChallenges({}, { signal: midAbort.signal });
  await chunkReady.promise;
  midAbort.abort(Object.assign(new Error('mid-stream-cancelled'), { name: 'AbortError' }));
  const midRace = await Promise.race([
    midPending.then(() => 'resolved', (error) => ({ rejected: error })),
    new Promise((resolve) => setTimeout(() => resolve('hung'), 500)),
  ]);
  assert.notEqual(midRace, 'hung', 'mid-stream abort must not hang on pending reader.cancel()');
  assert.ok(midRace.rejected instanceof PlaygroundApiError && midRace.rejected.code === 'cancelled');
  assert.equal(midCancelCalled, true);
});

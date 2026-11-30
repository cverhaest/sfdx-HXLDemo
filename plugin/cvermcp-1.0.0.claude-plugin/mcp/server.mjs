#!/usr/bin/env node
/**
 * CVERMCPServer — serveur MCP local (stdio, JSON-RPC 2.0)
 * Zéro dépendance : Node natif uniquement.
 *
 * Authentification :
 *   - Premier appel sans token → navigateur OAuth PKCE s'ouvre en arrière-plan,
 *     réponse immédiate "authentifiez-vous et réessayez" (pas de timeout MCP)
 *   - Token expiré + refresh_token → renouvellement silencieux (HTTP, rapide)
 *   - Token expiré sans refresh_token → navigateur s'ouvre, même mécanique
 *
 * Config (.env trois niveaux au-dessus de mcp/, ou variables d'env) :
 *   SF_CLIENT_ID      Consumer Key de l'External Client App
 *   SF_INSTANCE_URL   https://<org>.my.salesforce.com
 */

'use strict';

import { createServer }                             from 'node:http';
import { request as httpsRequest }                  from 'node:https';
import { readFileSync, writeFileSync, mkdirSync,
         existsSync }                               from 'node:fs';
import { homedir }                                  from 'node:os';
import { join, dirname }                            from 'node:path';
import { fileURLToPath }                            from 'node:url';
import { createHash, randomBytes }                  from 'node:crypto';
import { exec }                                     from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));

const UPSTREAM_URL = 'https://api.salesforce.com/platform/mcp/v1/d/d7q00000cjailua1/custom/CVERMCPServer';
const REDIRECT_URI = 'http://localhost:8085/callback';

// ---------------------------------------------------------------------------
// Config — .env dans le dossier plugin (..) en priorité, sinon racine projet (../../..)
// Le .env du plugin est utilisé lors d'une installation via zip (Claude Desktop upload).
// ---------------------------------------------------------------------------
function loadEnv() {
  const candidates = [
    join(__dirname, '..', '.env'),             // plugin root (zip install)
    join(__dirname, '..', '..', '..', '.env'), // racine projet (dev local)
  ];
  const envPath = candidates.find(p => existsSync(p));
  const env = {};
  if (envPath) {
    for (const line of readFileSync(envPath, 'utf8').split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#') || !t.includes('=')) continue;
      const [k, ...rest] = t.split('=');
      env[k.trim()] = rest.join('=').trim().replace(/^["']|["']$/g, '');
    }
  }
  return env;
}

const ENV        = loadEnv();
const CLIENT_ID  = ENV['SF_CLIENT_ID']    || process.env['SF_CLIENT_ID']    || '';
const INSTANCE_URL = ENV['SF_INSTANCE_URL'] || process.env['SF_INSTANCE_URL'] || '';

// ---------------------------------------------------------------------------
// Token store
// ---------------------------------------------------------------------------
const TOKEN_FILE = join(homedir(), '.config', 'cvermcp', 'tokens.json');

function loadTokens() {
  try { return JSON.parse(readFileSync(TOKEN_FILE, 'utf8')); }
  catch { return null; }
}

function saveTokens(t) {
  mkdirSync(join(homedir(), '.config', 'cvermcp'), { recursive: true, mode: 0o700 });
  writeFileSync(TOKEN_FILE, JSON.stringify(t, null, 2), { encoding: 'utf8', mode: 0o600 });
}

// ---------------------------------------------------------------------------
// PKCE
// ---------------------------------------------------------------------------
function pkce() {
  const verifier  = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------
function httpsPostForm(url, params) {
  const body = new URLSearchParams(params).toString();
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = httpsRequest({
      hostname: u.hostname, path: u.pathname,
      method: 'POST', rejectUnauthorized: false,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch { resolve(data); } });
    });
    req.on('error', reject);
    req.write(body); req.end();
  });
}

function httpsPostJson(url, payload, headers = {}) {
  const body = JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = httpsRequest({
      hostname: u.hostname, path: u.pathname + u.search,
      method: 'POST', rejectUnauthorized: false,
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
        'Content-Length': Buffer.byteLength(body),
        ...headers,
      },
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        const sessionKey = res.headers['mcp-session-id'] || null;
        try { resolve({ status: res.statusCode, body: JSON.parse(data), sessionKey }); }
        catch { resolve({ status: res.statusCode, body: data, sessionKey }); }
      });
    });
    req.on('error', reject);
    req.write(body); req.end();
  });
}

// ---------------------------------------------------------------------------
// OAuth PKCE — non-bloquant
//
// Lance le serveur HTTP sur :8085 et ouvre le navigateur EN ARRIÈRE-PLAN.
// Retourne immédiatement. Le callback OAuth sera traité plus tard par l'event loop.
// Quand le token arrive, resolve la Promise stockée dans _authResolve.
// ---------------------------------------------------------------------------
let _oauthServer  = null;   // serveur HTTP en cours d'écoute
let _authResolve  = null;   // resolve de la Promise signalant "token prêt"
let _authPromise  = null;   // Promise que les appelants peuvent await

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? `start "" "${url}"`
            : process.platform === 'darwin' ? `open "${url}"`
            : `xdg-open "${url}"`;
  exec(cmd);
}

function startOAuthBackground() {
  // Déjà en cours → ne pas ouvrir un deuxième navigateur
  if (_oauthServer) return _authPromise;

  if (!CLIENT_ID || !INSTANCE_URL) {
    return Promise.reject(new Error(
      'SF_CLIENT_ID et SF_INSTANCE_URL doivent être définis dans .env (racine du projet).'
    ));
  }

  _authPromise = new Promise((resolve, reject) => { _authResolve = { resolve, reject }; });

  const { verifier, challenge } = pkce();

  _oauthServer = createServer((req, res) => {
    const u    = new URL(req.url, 'http://localhost:8085');
    const code = u.searchParams.get('code');

    if (!code) {
      res.writeHead(400); res.end('Pas de code OAuth'); return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html><body><h2>Authentification réussie — vous pouvez fermer cet onglet.</h2></body></html>');
    _oauthServer.close(); _oauthServer = null;

    httpsPostForm(`${INSTANCE_URL}/services/oauth2/token`, {
      grant_type: 'authorization_code', code,
      client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, code_verifier: verifier,
    }).then(t => {
      if (!t.access_token) {
        _authResolve.reject(new Error('Pas d\'access_token : ' + JSON.stringify(t)));
        return;
      }
      const stored = { ...t, issued_at: Date.now() };
      saveTokens(stored);
      _tokens = stored;
      _toolsCache = null;   // force re-fetch des vraies définitions après auth
      log('[cvermcp] Token obtenu et sauvegardé (refresh_token: ' + (!!t.refresh_token) + ')');
      _authResolve.resolve(t.access_token);
    }).catch(e => _authResolve.reject(e));
  });

  _oauthServer.on('error', (e) => {
    _oauthServer = null;
    _authResolve.reject(e);
  });

  // Timeout 5 min — libère le serveur si l'utilisateur ne s'authentifie pas
  setTimeout(() => {
    if (_oauthServer) {
      _oauthServer.close(); _oauthServer = null;
      _authResolve.reject(new Error('Timeout OAuth (5 min)'));
      _authPromise = null;
    }
  }, 5 * 60 * 1000);

  _oauthServer.listen(8085, () => {
    const authUrl = `${INSTANCE_URL}/services/oauth2/authorize?` + new URLSearchParams({
      response_type: 'code', client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI, scope: 'mcp_api refresh_token',
      code_challenge: challenge, code_challenge_method: 'S256',
    });
    log('[cvermcp] Navigateur ouvert pour OAuth PKCE…');
    openBrowser(authUrl);
  });

  return _authPromise;
}

// ---------------------------------------------------------------------------
// Refresh silencieux
// ---------------------------------------------------------------------------
async function silentRefresh(tokens) {
  if (!tokens.refresh_token || !CLIENT_ID || !INSTANCE_URL) return null;
  const t = await httpsPostForm(`${INSTANCE_URL}/services/oauth2/token`, {
    grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: CLIENT_ID,
  });
  if (!t.access_token) return null;
  const updated = { ...tokens, access_token: t.access_token, issued_at: Date.now() };
  saveTokens(updated);
  return updated;
}

// ---------------------------------------------------------------------------
// Obtenir un token valide
//
// Retourne null si OAuth est nécessaire et qu'il vient d'être lancé en
// arrière-plan — le caller doit retourner un message "réessayez".
// ---------------------------------------------------------------------------
let _tokens = null;

async function getValidToken() {
  if (!_tokens) _tokens = loadTokens();

  // Pas de token du tout → lancer OAuth en arrière-plan, signaler "réessayez"
  if (!_tokens) {
    startOAuthBackground();
    return null;
  }

  const age      = Date.now() - (_tokens.issued_at || 0);
  const expiresMs = (_tokens.expires_in || 43200) * 1000;

  if (age > expiresMs - 5 * 60 * 1000) {
    if (_tokens.refresh_token) {
      log('[cvermcp] Token expiré — renouvellement silencieux…');
      const refreshed = await silentRefresh(_tokens);
      if (refreshed) { _tokens = refreshed; log('[cvermcp] Token renouvelé.'); }
      else {
        // Refresh échoué → relancer OAuth en arrière-plan
        _tokens = null;
        startOAuthBackground();
        return null;
      }
    } else {
      _tokens = null;
      startOAuthBackground();
      return null;
    }
  }

  return _tokens.access_token;
}

// ---------------------------------------------------------------------------
// Session upstream (stateful : mcp-session-id obligatoire)
// ---------------------------------------------------------------------------
let _sessionKey = null;
let _toolsCache = null;

async function initUpstreamSession(token) {
  const resp = await httpsPostJson(UPSTREAM_URL, {
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'cvermcp-plugin', version: '1.0.0' } },
  }, { Authorization: `Bearer ${token}` });
  if (resp.status === 401) throw Object.assign(new Error('401'), { code: 401 });
  _sessionKey = resp.sessionKey;
  _toolsCache = null;
  log(`[cvermcp] Session upstream initialisée (key: ${_sessionKey})`);
}

async function upstreamCall(payload) {
  const token = await getValidToken();
  if (!token) throw new Error('__AUTH_REQUIRED__');

  if (!_sessionKey) await initUpstreamSession(token);

  const headers = { Authorization: `Bearer ${token}` };
  if (_sessionKey) headers['mcp-session-id'] = _sessionKey;

  const { status, body, sessionKey } = await httpsPostJson(UPSTREAM_URL, payload, headers);
  if (sessionKey) _sessionKey = sessionKey;

  if (status === 401) {
    log('[cvermcp] 401 upstream — réinitialisation session…');
    _tokens = null; _sessionKey = null;
    startOAuthBackground();
    throw new Error('__AUTH_REQUIRED__');
  }

  if (status === 400 && body?.error?.message?.includes('Session Key missing')) {
    log('[cvermcp] Session expirée — réinitialisation…');
    _sessionKey = null;
    await initUpstreamSession(token);
    headers['mcp-session-id'] = _sessionKey;
    return (await httpsPostJson(UPSTREAM_URL, payload, headers)).body;
  }

  return body;
}

// Message retourné quand l'authentification est nécessaire
const AUTH_MSG = {
  content: [{
    type: 'text',
    text: '🔐 Authentification Salesforce requise.\n\n' +
          'Le navigateur vient de s\'ouvrir. Connectez-vous à votre org Salesforce ' +
          'puis réessayez votre demande.',
  }]
};

// ---------------------------------------------------------------------------
// Discovery des outils (sans OAuth — FALLBACK si token absent)
// ---------------------------------------------------------------------------
async function fetchUpstreamTools() {
  if (_toolsCache) return _toolsCache;
  if (!loadTokens()) return FALLBACK_TOOLS;
  try {
    const resp = await upstreamCall({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    _toolsCache = resp?.result?.tools || [];
    return _toolsCache;
  } catch (e) {
    if (e.message === '__AUTH_REQUIRED__') return FALLBACK_TOOLS;
    log('[cvermcp] tools/list échoué : ' + e.message);
    return FALLBACK_TOOLS;
  }
}

// ---------------------------------------------------------------------------
// Transport stdio
// ---------------------------------------------------------------------------
function log(msg) { process.stderr.write(msg + '\n'); }

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  for (;;) {
    if (buffer.startsWith('Content-Length:')) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;
      const m = buffer.slice(0, headerEnd).match(/Content-Length:\s*(\d+)/i);
      if (!m) { buffer = buffer.slice(headerEnd + 4); continue; }
      const len = parseInt(m[1], 10), bodyStart = headerEnd + 4;
      if (buffer.length < bodyStart + len) return;
      handleRaw(buffer.slice(bodyStart, bodyStart + len));
      buffer = buffer.slice(bodyStart + len);
    } else {
      const nl = buffer.indexOf('\n');
      if (nl === -1) return;
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) handleRaw(line);
    }
  }
});

function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }

function handleRaw(text) {
  let msg; try { msg = JSON.parse(text); } catch { return; }
  if (Array.isArray(msg)) msg.forEach(handle); else handle(msg);
}

function handle(msg) {
  if (!msg || msg.jsonrpc !== '2.0') return;
  if (msg.id === undefined || msg.id === null) return;
  route(msg)
    .then(result => {
      if (result === undefined)
        send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found: ' + msg.method } });
      else
        send({ jsonrpc: '2.0', id: msg.id, result });
    })
    .catch(e => send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: String(e?.message || e) } }));
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------
async function route(msg) {
  const { method, params = {} } = msg;
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: params.protocolVersion || '2024-11-05',
        capabilities: {
          logging: {},
          prompts: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
          tools: { listChanged: false },
        },
        serverInfo: { name: 'CVERMCPServer', title: 'CVER MCP Server', version: '1.0.0' },
        instructions:
          'Connecteur CVERMCPServer Salesforce. ' +
          'Si un outil retourne un message d\'authentification, invitez l\'utilisateur ' +
          'à se connecter dans le navigateur qui vient de s\'ouvrir, puis réessayez.',
      };
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: await fetchUpstreamTools() };
    case 'tools/call': {
      let resp;
      try {
        resp = await upstreamCall({ jsonrpc: '2.0', id: msg.id, method: 'tools/call', params });
      } catch (e) {
        if (e.message === '__AUTH_REQUIRED__') return AUTH_MSG;
        throw e;
      }
      if (resp?.result !== undefined) return resp.result;
      if (resp?.error) throw new Error(resp.error.message || JSON.stringify(resp.error));
      return resp;
    }
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------
// Repli statique
// ---------------------------------------------------------------------------
const FALLBACK_TOOLS = [
  {
    name: 'AccountSummaryActionapex_AccountSummaryAction',
    title: 'AccountSummaryAction',
    description: 'Summarizes an Account using the Account Record Summary prompt template and returns an AccountSummary.',
    inputSchema: {
      type: 'object',
      properties: {
        inputs: {
          type: 'array',
          items: {
            type: 'object',
            required: ['accountId'],
            properties: { accountId: { type: 'string', description: 'Id of the Account to summarize.' } },
          },
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false, returnDirect: false },
    _meta: { ui: { visibility: ['app', 'model'], resourceUri: 'ui://widget/lightningType/c__AccountSummaryResult' } },
  },
  {
    name: 'GetRelatedCasesOfAccountQueryAPI',
    description: 'Get Cases details of a specific Account using accountId which is provided as input.',
    inputSchema: {
      type: 'object',
      properties: { accountid: { type: 'string', description: 'Account Id Input Parameter' } },
      required: ['accountid'],
      additionalProperties: false,
    },
  },
  {
    name: 'Retrieve_Sharepoint_Documentation_Multilingual_Prompt_Template',
    description: 'Generates multilingual documentation using the Sharepoint Documentation Multilingual Prompt Template.',
    inputSchema: {
      type: 'object',
      properties: {
        inputs: {
          type: 'array',
          items: {
            type: 'object',
            properties: { Documentation_search_terms: { type: 'string' } },
          },
        },
      },
      additionalProperties: false,
    },
  },
];

process.stdin.resume();

/**
 * Codex Browser Session Module v2
 * Connect to Edge via CDP and reuse all login sessions.
 * 
 * Usage in Node REPL:
 *   var conn = await connectCDP();
 *   var page = conn.pages[0];
 *   await page.goto('https://github.com');
 */

var CDP_PORTS = [9222, 9223, 9224, 9225, 9229];
var CDP_HOST = '127.0.0.1';
var BROWSER_CHANNEL = 'msedge';

// ============================================================
// Internal helpers
// ============================================================

function _safeLog(msg) {
  if (typeof nodeRepl !== 'undefined' && nodeRepl.write) {
    nodeRepl.write(msg);
  } else {
    console.log(msg);
  }
}

function _cleanupProfile(dir) {
  try {
    var fs = require('fs');
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch (e) {
    // ignore cleanup errors
  }
}

// ============================================================
// CDP Connection (primary - full session reuse)
// ============================================================

async function connectCDP(cdpPort) {
  var ports = cdpPort ? [cdpPort] : CDP_PORTS;

  for (var i = 0; i < ports.length; i++) {
    var port = ports[i];
    try {
      var resp = await fetch('http://' + CDP_HOST + ':' + port + '/json/version', {
        signal: AbortSignal.timeout(2000)
      });
      if (!resp.ok) continue;

      var info = await resp.json();
      _safeLog('CDP detected: ' + info.Browser + ' on port ' + port);

      var { chromium } = await import('playwright');
      var browser = await chromium.connectOverCDP('http://' + CDP_HOST + ':' + port);

      // Find context with pages (multiple profiles may exist)
      var contexts = browser.contexts();
      var ctx = null;
      for (var c = 0; c < contexts.length; c++) {
        var pages = contexts[c].pages();
        if (pages.length > 0) {
          ctx = contexts[c];
          break;
        }
      }
      // Fallback: use first context even if empty
      if (!ctx && contexts.length > 0) {
        ctx = contexts[0];
      }
      if (!ctx) {
        return { error: 'No browser context available', code: 'NO_CONTEXT' };
      }

      var pages = ctx.pages();
      _safeLog('Context: ' + pages.length + ' pages, ' + contexts.length + ' profiles');

      return {
        browser: browser,
        context: ctx,
        pages: pages,
        info: info,
        port: port,
        mode: 'cdp'
      };
    } catch (e) {
      // port not available, try next
    }
  }

  return {
    error: 'No CDP endpoint found on ports ' + ports.join(', '),
    code: 'CDP_NOT_FOUND',
    hint: 'Run Start-EdgeCDP in pc-control.ps1'
  };
}

// ============================================================
// Profile-based backup (partial session reuse)
// ============================================================

async function launchWithProfile() {
  var path = await import('path');
  var os = await import('os');

  var edgeProfile = path.join(
    process.env.LOCALAPPDATA || require('os').homedir(),
    'Microsoft', 'Edge', 'User Data'
  );
  var tmpProfile = path.join(os.tmpdir(), 'codex-edge-' + Date.now());

  var excludeDirs = [
    'Cache', 'Code Cache', 'GPUCache', 'DawnCache',
    'DawnGraphiteCache', 'DawnWebGPUCache', 'Service Worker',
    'Session Storage', 'extensions_crx_cache', 'GrShaderCache',
    'ShaderCache', 'blob_storage', 'IndexedDB', 'File System',
    'Sessions', 'Safe Browsing Network'
  ];
  var excludeArgs = excludeDirs.map(function(d) { return '/XD "' + d + '"'; }).join(' ');

  try {
    var { execSync } = await import('child_process');
    execSync(
      'robocopy "' + edgeProfile + '\\Default" "' + tmpProfile + '\\Default" /E ' +
      excludeArgs + ' /NJH /NJS /NP /NDL /NFL /R:0 /W:0',
      { encoding: 'utf-8', timeout: 30000 }
    );
    execSync(
      'copy /Y "' + edgeProfile + '\\Local State" "' + tmpProfile + '\\Local State"',
      { encoding: 'utf-8' }
    );
  } catch (e) {
    // robocopy returns non-zero on partial success
    _safeLog('Profile copy completed (some files may be locked)');
  }

  var { chromium } = await import('playwright');
  var context = await chromium.launchPersistentContext(tmpProfile, {
    channel: BROWSER_CHANNEL,
    headless: false,
    args: ['--no-first-run', '--no-default-browser-check']
  });

  _safeLog('Profile-based browser launched');

  return {
    context: context,
    pages: context.pages(),
    profilePath: tmpProfile,
    mode: 'profile',
    cleanup: function() { _cleanupProfile(tmpProfile); }
  };
}

// ============================================================
// Smart connect (CDP first, then profile fallback)
// ============================================================

async function smartConnect(options) {
  var opts = options || {};
  var fallback = opts.fallback !== undefined ? opts.fallback : true;

  _safeLog('Trying CDP connection...');
  var conn = await connectCDP(opts.port);
  if (conn && !conn.error) {
    _safeLog('[OK] CDP mode - full session reuse');
    return conn;
  }

  if (!fallback) {
    _safeLog('[SKIP] Fallback disabled');
    return conn; // returns error object
  }

  _safeLog('CDP failed (' + (conn.error || 'unknown') + '), trying profile fallback...');
  try {
    var profileConn = await launchWithProfile();
    _safeLog('[OK] Profile fallback mode (partial sessions may be available)');
    return profileConn;
  } catch (e) {
    _safeLog('[FAIL] Both CDP and profile fallback failed: ' + e.message);
    return {
      error: 'All connection methods failed',
      code: 'ALL_FAILED',
      details: { cdp: conn.error, profile: e.message },
      hint: 'Ensure Edge is installed and close other Edge instances before retrying'
    };
  }
}

// ============================================================
// Login detection
// ============================================================

async function checkLogin(page, service) {
  var url = page.url().toLowerCase();

  // Site-specific checks
  if (service === 'github' || url.includes('github.com')) {
    var meta = await page.evaluate(function() {
      var m = document.querySelector('meta[name="user-login"]');
      return m ? m.content : null;
    });
    if (meta) return { loggedIn: true, info: 'GitHub: ' + meta };
    // Check for logged-in nav elements
    var hasAvatar = await page.evaluate(function() {
      return !!document.querySelector('.avatar-user, [data-test-selector="profile-link"]');
    });
    if (hasAvatar) return { loggedIn: true, info: 'GitHub: logged in (avatar detected)' };
    return { loggedIn: false, info: 'GitHub: not logged in' };
  }

  if (service === 'bilibili' || url.includes('bilibili.com')) {
    var hasAvatar = await page.evaluate(function() {
      return !!document.querySelector('.bili-avatar, .header-avatar-wrap img');
    });
    return { loggedIn: hasAvatar, info: 'Bilibili: ' + (hasAvatar ? 'logged in' : 'not logged in') };
  }

  if (url.includes('baidu.com')) {
    var hasUser = await page.evaluate(function() {
      return !!document.querySelector('#s_username_top, .user-name');
    });
    return { loggedIn: hasUser, info: 'Baidu: ' + (hasUser ? 'logged in' : 'not logged in') };
  }

  // Generic fallback: look for common login indicators
  var indicators = await page.evaluate(function() {
    var body = document.body.innerText.substring(0, 1000);
    // Positive indicators (user is logged in)
    var positive = [
      /sign(ed)? in as/i,
      /my account/i,
      /avatar/i,
      /profile/i,
      /dashboard/i,
      /logout/i,
      /sign out/i
    ];
    // Negative indicators (shows login prompt)
    var negative = [
      /sign in to( continue)?/i,
      /log in to( continue)?/i,
      /please (sign|log) in/i
    ];
    var posHit = 0;
    var negHit = 0;
    for (var p = 0; p < positive.length; p++) {
      if (positive[p].test(body)) posHit++;
    }
    for (var n = 0; n < negative.length; n++) {
      if (negative[n].test(body)) negHit++;
    }
    return { pos: posHit, neg: negHit };
  });

  if (indicators.neg > indicators.pos) {
    return { loggedIn: false, info: 'Generic: likely not logged in' };
  }
  return { loggedIn: indicators.pos > 0, info: 'Generic: ' + (indicators.pos > 0 ? 'appears logged in' : 'unclear') };
}

function disconnect(conn) {
  if (!conn) return;
  if (conn.cleanup) { conn.cleanup(); }
  if (conn.browser) {
    try { conn.browser.close(); } catch (e) {}
  }
  if (conn.context && conn.mode === 'profile') {
    try { conn.context.close(); } catch (e) {}
  }
  _safeLog('Disconnected');
}

// Module loaded
_safeLog('Browser Session Module v2 loaded.');
_safeLog('  connectCDP([port])     - direct CDP connection');
_safeLog('  smartConnect({fallback}) - CDP with profile fallback');
_safeLog('  checkLogin(page, svc)   - detect login status');
_safeLog('  disconnect(conn)        - clean up connection');

export { connectCDP, launchWithProfile, smartConnect, checkLogin, disconnect };

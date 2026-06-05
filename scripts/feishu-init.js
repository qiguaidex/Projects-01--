/**
 * Feishu Setup & Loader v3
 * ========================
 * One-stop loader for the Feishu control system.
 *
 * Store credentials in: %USERPROFILE%\.codex\feishu-config.json
 * Supports both tenant tokens and user tokens (OAuth).
 */

var _feishuApiModule = null;
var _feishuCmdModule = null;

var fs = await import('fs/promises');
var path = await import('path');
var os = await import('os');

async function loadFeishuConfig() {
  var configPath = path.join(os.homedir(), '.codex', 'feishu-config.json');
  try {
    var raw = await fs.readFile(configPath, 'utf-8');
    return JSON.parse(raw);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    if (e instanceof SyntaxError) {
      nodeRepl.write('[ERR] Feishu config JSON is malformed: ' + e.message);
    } else {
      nodeRepl.write('[ERR] Cannot read Feishu config: ' + e.message);
    }
    return null;
  }
}

async function saveFeishuConfig(config) {
  var dir = path.join(os.homedir(), '.codex');
  await fs.mkdir(dir, { recursive: true });
  var configPath = path.join(dir, 'feishu-config.json');
  await fs.writeFile(configPath, JSON.stringify(config, null, 2), 'utf-8');
  return configPath;
}

async function initFeishu(credentials) {
  var config = credentials || await loadFeishuConfig();

  if (!config || !config.appId || !config.appSecret) {
    nodeRepl.write('Feishu credentials not configured.\n');
    nodeRepl.write('To set up:');
    nodeRepl.write('  1. Visit https://open.feishu.cn/app');
    nodeRepl.write('  2. Create app -> Copy App ID + App Secret');
    nodeRepl.write('  3. Enable permissions: docx, bitable, drive, sheets');
    nodeRepl.write('  4. Publish the app');
    nodeRepl.write('  5. Run: await setupFeishu("cli_xxx", "secret_xxx")');
    nodeRepl.write('  6. Then: await initFeishu()');
    return null;
  }

  // Import from skill directory (relative to this file's location)
  if (!_feishuApiModule) {
    _feishuApiModule = await import('./feishu-api.js');
  }
  if (!_feishuCmdModule) {
    _feishuCmdModule = await import('./feishu-commands.js');
  }

  var client = new _feishuApiModule.FeishuClient({
    appId: config.appId,
    appSecret: config.appSecret,
    userAccessToken: config.userAccessToken,
    userRefreshToken: config.userRefreshToken,
    refreshExpiry: config.refreshExpiresAt
  });

  try {
    await client.auth();
    nodeRepl.write('Feishu API connected. Token obtained.');
  } catch (e) {
    nodeRepl.write('Feishu auth failed: ' + e.message);
    nodeRepl.write('Check your App ID and App Secret.');
    return null;
  }

  var dispatcher = new _feishuCmdModule.FeishuDispatcher(client);

  globalThis.feishu = client;
  globalThis.feishuDispatcher = dispatcher;
  globalThis.feishuConfig = config;

  nodeRepl.write('Feishu initialized.');
  nodeRepl.write('Try: feishuDispatcher.execute("列出我的文档")');

  return { client: client, dispatcher: dispatcher, config: config };
}

async function setupFeishu(appId, appSecret) {
  var config = { appId: appId, appSecret: appSecret };
  var configPath = await saveFeishuConfig(config);
  nodeRepl.write('Config saved to: ' + configPath);
  nodeRepl.write('Now run: await initFeishu();');
  return configPath;
}

nodeRepl.write('Feishu setup module v3 loaded.');
nodeRepl.write('  setupFeishu(appId, appSecret)  - save credentials');
nodeRepl.write('  initFeishu()                    - initialize client');

globalThis.initFeishu = initFeishu;
globalThis.setupFeishu = setupFeishu;
globalThis.loadFeishuConfig = loadFeishuConfig;

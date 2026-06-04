/**
 * Feishu Setup & Loader v2
 * ========================
 * One-stop loader for the Feishu control system.
 *
 * Store credentials in: %USERPROFILE%\.codex\feishu-config.json
 * { "appId": "cli_xxxxxxxxxxxx", "appSecret": "xxxxxxxxxxxxxxxxxxxxxxxxxx" }
 *
 * To get credentials:
 * 1. Visit https://open.feishu.cn/app
 * 2. Create or select an app
 * 3. Go to "Credentials & Basic Info"
 * 4. Copy App ID and App Secret
 * 5. Go to "Permissions", enable: docx, bitable, drive, sheets
 * 6. Publish the app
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
    if (e.code === 'ENOENT') {
      return null; // File does not exist, normal
    }
    if (e instanceof SyntaxError) {
      nodeRepl.write('[ERR] Feishu config JSON is malformed: ' + e.message);
      nodeRepl.write('  File: ' + configPath);
      nodeRepl.write('  Fix the JSON or delete the file and run setupFeishu() again.');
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

  // Cache module imports
  if (!_feishuApiModule) {
    _feishuApiModule = await import('./scripts/feishu-api.js');
  }
  if (!_feishuCmdModule) {
    _feishuCmdModule = await import('./scripts/feishu-commands.js');
  }

  var client = new _feishuApiModule.FeishuClient({
    appId: config.appId,
    appSecret: config.appSecret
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
  nodeRepl.write('     feishuDispatcher.execute("帮助")');

  return { client: client, dispatcher: dispatcher, config: config };
}

async function setupFeishu(appId, appSecret) {
  var config = { appId: appId, appSecret: appSecret };
  var configPath = await saveFeishuConfig(config);
  nodeRepl.write('Config saved to: ' + configPath);
  nodeRepl.write('Now run: await initFeishu();');
  return configPath;
}

// Expose to REPL
nodeRepl.write('Feishu setup module v2 loaded (with visualization).');
nodeRepl.write('  setupFeishu(appId, appSecret)  - save credentials');
nodeRepl.write('  initFeishu()                    - initialize client');

globalThis.initFeishu = initFeishu;
globalThis.setupFeishu = setupFeishu;
globalThis.loadFeishuConfig = loadFeishuConfig;

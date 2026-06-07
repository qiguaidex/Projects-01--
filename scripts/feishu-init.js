/**
 * Feishu Setup & Loader v5
 * ========================
 * 自动初始化飞书客户端，包括 API / OAuth / IM / 命令调度。
 *
 * 配置文件: %USERPROFILE%\.codex\feishu-config.json
 * 
 * 使用方式:
 *   await initFeishu()    — 一键初始化全部
 *   await setupFeishu(appId, appSecret) — 首次设置凭证
 */

var _apiModule = null;
var _cmdModule = null;
var _imModule = null;
var _oauthModule = null;
var _initialized = false;

var fs = await import('fs/promises');
var path = await import('path');
var os = await import('os');

// ==========================================
// Config helpers
// ==========================================

async function loadFeishuConfig() {
  var configPath = path.join(os.homedir(), '.codex', 'feishu-config.json');
  try {
    var raw = await fs.readFile(configPath, 'utf-8');
    return JSON.parse(raw);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    if (e instanceof SyntaxError) {
      nodeRepl.write('[ERR] Feishu config JSON 格式错误: ' + e.message);
    } else {
      nodeRepl.write('[ERR] 无法读取 Feishu config: ' + e.message);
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

async function updateConfig(updates) {
  var config = await loadFeishuConfig();
  if (!config) throw new Error('Config not found. Run setupFeishu() first.');
  Object.assign(config, updates);
  await saveFeishuConfig(config);
  return config;
}

// ==========================================
// Main initializer
// ==========================================

async function initFeishu(credentials) {
  // 1. Load config
  var config = credentials || await loadFeishuConfig();

  if (!config || !config.appId || !config.appSecret) {
    nodeRepl.write('飞书凭证未配置。\n');
    nodeRepl.write('设置步骤:');
    nodeRepl.write('  1. 打开 https://open.feishu.cn/app');
    nodeRepl.write('  2. 创建应用 → 复制 App ID 和 App Secret');
    nodeRepl.write('  3. 添加权限: im:message, im:chat, docx, bitable, drive');
    nodeRepl.write('  4. 发布应用');
    nodeRepl.write('  5. 运行: await setupFeishu("cli_xxx", "secret_xxx")');
    nodeRepl.write('  6. 然后: await initFeishu()');
    return null;
  }

  // 2. Import modules (cached)
  if (!_apiModule)   _apiModule   = await import('./feishu-api.js');
  if (!_cmdModule)   _cmdModule   = await import('./feishu-commands.js');
  if (!_imModule)    _imModule    = await import('./feishu-im.js');
  if (!_oauthModule) _oauthModule = await import('./feishu-oauth.js');

  // 3. API client (tenant token)
  var client = new _apiModule.FeishuClient({
    appId: config.appId,
    appSecret: config.appSecret
  });

  try {
    await client.auth();
    nodeRepl.write('[飞书] 租户 Token 已获取');
  } catch (e) {
    nodeRepl.write('[飞书] 认证失败: ' + e.message);
    return null;
  }

  // 4. Command dispatcher
  var dispatcher = new _cmdModule.FeishuDispatcher(client);

  // 5. OAuth client
  var oauthClient = new _oauthModule.FeishuOAuthClient({
    appId: config.appId,
    appSecret: config.appSecret
  });

  // 6. IM client (if user token exists)
  var imClient = null;
  if (config.userAccessToken) {
    imClient = new _imModule.FeishuIMClient({
      appId: config.appId,
      appSecret: config.appSecret,
      userAccessToken: config.userAccessToken,
      userRefreshToken: config.userRefreshToken,
      chatId: config.imChatId || null
    });
    imClient._tokenExpiresAt = config.tokenExpiresAt || 0;

    // Verify & set chat
    if (imClient.chatId) {
      try {
        var chatResult = await imClient.verifyChat();
        if (chatResult.valid) {
          nodeRepl.write('[飞书 IM] 群聊: ' + chatResult.name);
        }
      } catch (e) {
        nodeRepl.write('[飞书 IM] 群聊验证失败: ' + e.message);
      }
    }
  }

  // 7. Bind to globalThis
  globalThis.feishu           = client;
  globalThis.feishuDispatcher = dispatcher;
  globalThis.feishuConfig     = config;
  globalThis.oauthClient      = oauthClient;
  globalThis.feishuIM         = imClient;
  globalThis.initFeishu       = initFeishu;
  globalThis.setupFeishu      = setupFeishu;
  globalThis.loadFeishuConfig = loadFeishuConfig;

  _initialized = true;

  // 8. Status report
  nodeRepl.write('');
  nodeRepl.write('========================================');
  nodeRepl.write('飞书初始化完成');
  nodeRepl.write('========================================');
  nodeRepl.write('文档操作: feishuDispatcher.execute("列出我的文档")');
  
  if (imClient) {
    if (imClient.chatId) {
      nodeRepl.write('智能体对话: feishuDispatcher.execute("问智能体 你好")');
      nodeRepl.write('           feishuIM.chat("问题")');
    } else {
      nodeRepl.write('群聊未配置。请手动设置 chatId 后即可使用智能体对话。');
    }
  } else {
    nodeRepl.write('OAuth 未完成: await oauthClient.authorizeAndSave()');
    nodeRepl.write('授权后重新: await initFeishu()');
  }
  nodeRepl.write('========================================');

  return { client, dispatcher, oauthClient, imClient, config };
}

// ==========================================
// Setup helper
// ==========================================

async function setupFeishu(appId, appSecret) {
  var config = { appId, appSecret };
  var configPath = await saveFeishuConfig(config);
  nodeRepl.write('凭证已保存: ' + configPath);
  nodeRepl.write('下一步: await initFeishu()');
  return configPath;
}

// ==========================================
// Quick OAuth + re-init
// ==========================================

async function oauthAndInit() {
  if (!globalThis.oauthClient) {
    nodeRepl.write('请先运行 await initFeishu()');
    return null;
  }
  var result = await globalThis.oauthClient.authorizeAndSave();
  if (result) {
    nodeRepl.write('OAuth 完成，重新初始化...');
    return await initFeishu();
  }
  return null;
}

// ==========================================
// Auto-check: if config exists, try init
// ==========================================

var existingConfig = await loadFeishuConfig();
if (existingConfig && existingConfig.appId && existingConfig.appSecret) {
  nodeRepl.write('[auto] 检测到飞书配置，自动初始化...');
  try {
    await initFeishu(existingConfig);
  } catch (e) {
    nodeRepl.write('[auto] 自动初始化失败: ' + e.message);
    nodeRepl.write('[auto] 手动运行 await initFeishu() 重试');
  }
} else {
  nodeRepl.write('飞书未配置。');
  nodeRepl.write('  await setupFeishu("appId", "appSecret") — 设置凭证');
  nodeRepl.write('  await initFeishu() — 初始化客户端');
}

globalThis.oauthAndInit = oauthAndInit;
globalThis.updateFeishuConfig = updateConfig;

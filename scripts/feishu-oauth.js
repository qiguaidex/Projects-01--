/**
 * Feishu OAuth 2.0 用户授权模块
 * ===============================
 * 获取 user_access_token，使消息以用户身份发送（而非机器人），
 * 这样 Coze 智能体才会正常回复。
 *
 * 正确 scope: im:message（不是 im:message:read，后者不存在会报 20043）
 */

var FeishuOAuthClient = class {
  constructor(opts = {}) {
    this.appId       = opts.appId;
    this.appSecret   = opts.appSecret;
    this.baseUrl     = 'https://open.feishu.cn/open-apis';
    this.redirectUri = opts.redirectUri || 'http://127.0.0.1:17890/callback';
    this.port        = opts.port || 17890;
    this.scope       = opts.scope || 'im:message';
    // 运行时状态
    this._pendingResolve = null;
    this._pendingReject  = null;
    this._server         = null;
  }

  /**
   * 获取 app_access_token（用于交换 user token）
   */
  async _getAppAccessToken() {
    var resp = await fetch(this.baseUrl + '/auth/v3/app_access_token/internal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_id: this.appId, app_secret: this.appSecret })
    });
    var data = await resp.json();
    if (data.code !== 0) {
      throw new Error('获取 app_access_token 失败: ' + data.msg + ' (code ' + data.code + ')');
    }
    return data.app_access_token;
  }

  /**
   * 用授权码换取 user_access_token
   */
  async _exchangeCode(code) {
    var appToken = await this._getAppAccessToken();
    var resp = await fetch(this.baseUrl + '/authen/v1/oidc/access_token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + appToken
      },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code: code
      })
    });
    var data = await resp.json();
    if (data.code !== 0) {
      throw new Error('交换 token 失败: ' + data.msg + ' (code ' + data.code + ')');
    }
    return {
      accessToken:  data.data.access_token,
      refreshToken: data.data.refresh_token,
      expiresIn:    data.data.expires_in,
      openId:       data.data.open_id,
      name:         data.data.name
    };
  }

  /**
   * 刷新 user_access_token
   */
  async refreshToken(refreshToken) {
    var appToken = await this._getAppAccessToken();
    var resp = await fetch(this.baseUrl + '/authen/v1/oidc/refresh_access_token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + appToken
      },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        refresh_token: refreshToken
      })
    });
    var data = await resp.json();
    if (data.code !== 0) {
      throw new Error('刷新 token 失败: ' + data.msg + ' (code ' + data.code + ')');
    }
    return {
      accessToken:  data.data.access_token,
      refreshToken: data.data.refresh_token,
      expiresIn:    data.data.expires_in
    };
  }

  /**
   * 启动本地 HTTP 服务器，打开浏览器让用户授权
   * 返回 { accessToken, refreshToken, expiresIn, openId, name }
   */
  async authorize() {
    var self = this;
    var http = await import('http');

    return new Promise(function(resolve, reject) {
      self._pendingResolve = resolve;
      self._pendingReject  = reject;

      self._server = http.createServer(async function(req, res) {
        var url = new URL(req.url, 'http://127.0.0.1:' + self.port);

        if (url.pathname === '/callback') {
          var code  = url.searchParams.get('code');
          var state = url.searchParams.get('state');
          var error = url.searchParams.get('error');

          if (error) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<html><body><h2>授权失败</h2><p>错误: ' + error + '</p><p>可以关闭此页面。</p></body></html>');
            self._cleanup();
            reject(new Error('用户拒绝授权: ' + error));
            return;
          }

          if (!code) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<html><body><h2>缺少授权码</h2><p>未收到授权码，请重试。</p></body></html>');
            self._cleanup();
            reject(new Error('回调中缺少授权码'));
            return;
          }

          try {
            var tokens = await self._exchangeCode(code);
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<html><body style="font-family:sans-serif;padding:40px;text-align:center">' +
                    '<h2 style="color:#00b96b">授权成功！</h2>' +
                    '<p>用户: ' + (tokens.name || '未知') + '</p>' +
                    '<p>Token 已保存，可以关闭此页面。</p></body></html>');
            self._cleanup();
            resolve(tokens);
          } catch (e) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<html><body><h2>Token 交换失败</h2><p>' + e.message + '</p></body></html>');
            self._cleanup();
            reject(e);
          }
        } else {
          res.writeHead(404);
          res.end('Not Found');
        }
      });

      self._server.on('error', function(e) {
        self._cleanup();
        reject(new Error('启动本地服务器失败 (端口 ' + self.port + '): ' + e.message));
      });

      self._server.listen(self.port, '127.0.0.1', function() {
        var state = 'feishu_oauth_' + Date.now();
        var authUrl = 'https://open.feishu.cn/open-apis/authen/v1/authorize' +
          '?app_id=' + encodeURIComponent(self.appId) +
          '&redirect_uri=' + encodeURIComponent(self.redirectUri) +
          '&scope=' + encodeURIComponent(self.scope) +
          '&state=' + encodeURIComponent(state);

        nodeRepl.write('');
        nodeRepl.write('========================================');
        nodeRepl.write('飞书 OAuth 授权');
        nodeRepl.write('========================================');
        nodeRepl.write('');
        nodeRepl.write('请在打开的浏览器页面中登录飞书并点击"授权"。');
        nodeRepl.write('');
        nodeRepl.write('如果浏览器没有自动打开，请手动访问：');
        nodeRepl.write(authUrl);
        nodeRepl.write('');
        nodeRepl.write('等待回调中... (端口 ' + self.port + ')');
        nodeRepl.write('');

        // 尝试通过 Playwright 打开浏览器
        self._openBrowser(authUrl).catch(function() {
          // 手动打开也没关系
        });
      });
    });
  }

  async _openBrowser(url) {
    try {
      var pw = await import('playwright');
      var browser = await pw.chromium.launch({ headless: false });
      var page = await browser.newPage();
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
      nodeRepl.write('浏览器已打开授权页面。');
    } catch (e) {
      nodeRepl.write('无法自动打开浏览器: ' + e.message);
      nodeRepl.write('请手动复制上面的 URL 到浏览器中打开。');
    }
  }

  _cleanup() {
    if (this._server) {
      try { this._server.close(); } catch (e) {}
      this._server = null;
    }
    this._pendingResolve = null;
    this._pendingReject  = null;
  }

  /**
   * 保存 token 到配置文件
   */
  async saveTokens(tokens, configPath) {
    var fs   = await import('fs/promises');
    var path = await import('path');
    var os   = await import('os');

    if (!configPath) {
      var dir = path.join(os.homedir(), '.codex');
      configPath = path.join(dir, 'feishu-config.json');
    }

    var config = {};
    try {
      var raw = await fs.readFile(configPath, 'utf-8');
      config = JSON.parse(raw);
    } catch (e) {
      // 不存在就新建
    }

    config.userAccessToken  = tokens.accessToken;
    config.userRefreshToken = tokens.refreshToken;
    config.userOpenId       = tokens.openId;
    config.userName         = tokens.name;
    config.tokenExpiresAt   = Date.now() + tokens.expiresIn * 1000;

    await fs.writeFile(configPath, JSON.stringify(config, null, 2), 'utf-8');
    nodeRepl.write('Token 已保存到: ' + configPath);
    return config;
  }

  /**
   * 一键授权 + 保存
   */
  async authorizeAndSave() {
    var tokens = await this.authorize();
    var config = await this.saveTokens(tokens);
    return { tokens: tokens, config: config };
  }
};

export { FeishuOAuthClient };

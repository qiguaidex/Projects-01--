/**
 * Feishu IM v2 - P2P + Group + Multi-bot
 */

var FeishuIMClient = class {
  constructor(opts = {}) {
    this.baseUrl     = 'https://open.feishu.cn/open-apis';
    this.appId       = opts.appId;
    this.appSecret   = opts.appSecret;
    this.tenantToken = opts.tenantToken || null;
    this.userToken   = opts.userAccessToken || null;
    this.refreshToken = opts.userRefreshToken || null;

    this.agentAppId  = opts.agentAppId  || 'cli_aa85137b04389bdf';
    this.agentOpenId = opts.agentOpenId || 'ou_55a944477c99201d7fd50f2d232138b8';
    this.agentName   = opts.agentName   || '产品视频生成助手';
    this.mode        = opts.mode        || 'group';

    this.chatId   = opts.chatId   || null;
    this.chatName = opts.chatName || 'codex';

    this._lastMsgId = null;
    this._sentMsgId = null;
    this._p2pChatId = null;
  }

  // ======== Token ========

  async _ensureUserToken() {
    if (this.userToken && this._tokenExpiresAt && Date.now() < this._tokenExpiresAt - 60000) return this.userToken;
    if (this.refreshToken) {
      try {
        var appToken = await this._getAppAccessToken();
        var resp = await fetch(this.baseUrl + '/authen/v1/oidc/refresh_access_token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + appToken },
          body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: this.refreshToken })
        });
        var data = await resp.json();
        if (data.code === 0) {
          this.userToken = data.data.access_token;
          this.refreshToken = data.data.refresh_token;
          this._tokenExpiresAt = Date.now() + data.data.expires_in * 1000;
          this._saveTokenUpdate();
          return this.userToken;
        }
      } catch (e) {}
    }
    if (!this.userToken) throw new Error('缺少 user_token，请先 OAuth 授权');
    return this.userToken;
  }

  async _saveTokenUpdate() {
    try {
      var fs = await import('fs/promises');
      var path = await import('path');
      var os = await import('os');
      var cp = path.join(os.homedir(), '.codex', 'feishu-config.json');
      var c = JSON.parse(await fs.readFile(cp, 'utf-8'));
      c.userAccessToken = this.userToken;
      c.userRefreshToken = this.refreshToken;
      c.tokenExpiresAt = this._tokenExpiresAt;
      await fs.writeFile(cp, JSON.stringify(c, null, 2), 'utf-8');
    } catch (e) {}
  }

  async _getAppAccessToken() {
    var r = await fetch(this.baseUrl + '/auth/v3/app_access_token/internal', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_id: this.appId, app_secret: this.appSecret })
    });
    var d = await r.json();
    if (d.code !== 0) throw new Error('app token: ' + d.msg);
    return d.app_access_token;
  }

  async _getTenantToken() {
    if (this.tenantToken) return this.tenantToken;
    var r = await fetch(this.baseUrl + '/auth/v3/tenant_access_token/internal', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_id: this.appId, app_secret: this.appSecret })
    });
    var d = await r.json();
    if (d.code !== 0) throw new Error('tenant token: ' + d.msg);
    this.tenantToken = d.tenant_access_token;
    return this.tenantToken;
  }

  // ======== Send ========

  async sendMessage(text, opts) {
    opts = opts || {};
    var userToken = await this._ensureUserToken();
    var shouldMention = opts.mention !== false;
    var contentText = text;

    if (shouldMention && this.agentName) {
      // 优先用 open_id（完整 @ 能力），否则用 app_id（也能触发机器人事件）
      var uid = this.agentOpenId || this.agentAppId;
      contentText = '<at user_id="' + uid + '">' + this.agentName + '</at> ' + text;
    }

    var content = JSON.stringify({ text: contentText });

    // P2P mode
    if (this.mode === 'p2p') {
      if (!this._p2pChatId) {
        var r = await fetch(this.baseUrl + '/im/v1/messages?receive_id_type=open_id', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + userToken, 'Content-Type': 'application/json' },
          body: JSON.stringify({ receive_id: this.agentOpenId, msg_type: 'text', content: content })
        });
        var d = await r.json();
        if (d.code !== 0) throw new Error('P2P 发送失败: ' + d.msg);
        this._p2pChatId = d.data.chat_id;
        this._sentMsgId = d.data.message_id;
        this._sentTimeMs = parseInt(d.data.create_time) - 2000;
        return { messageId: d.data.message_id, chatId: d.data.chat_id };
      }
      var r2 = await fetch(this.baseUrl + '/im/v1/messages?receive_id_type=chat_id', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + userToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ receive_id: this._p2pChatId, msg_type: 'text', content: content })
      });
      var d2 = await r2.json();
      if (d2.code !== 0) throw new Error('P2P 发送失败: ' + d2.msg);
      this._sentMsgId = d2.data.message_id;
      this._sentTimeMs = parseInt(d2.data.create_time) - 2000;
      nodeRepl.write('[IM] P2P → ' + this.agentName);
      return { messageId: d2.data.message_id, chatId: this._p2pChatId };
    }

    // Group mode
    if (!this.chatId) throw new Error('群聊 ID 未设置');
    var r3 = await fetch(this.baseUrl + '/im/v1/messages?receive_id_type=chat_id', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + userToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ receive_id: this.chatId, msg_type: 'text', content: content })
    });
    var d3 = await r3.json();
    if (d3.code !== 0) throw new Error('发送消息失败: ' + d3.msg);
    this._sentMsgId = d3.data.message_id;
    this._sentTimeMs = parseInt(d3.data.create_time) - 2000;
    nodeRepl.write('[IM] → ' + this.chatName + ': ' + text.substring(0, 60));
    return { messageId: d3.data.message_id, chatId: d3.data.chat_id };
  }

  // ======== Read ========

  async listMessages(opts) {
    opts = opts || {};
    var token = this.mode === 'p2p' ? await this._ensureUserToken() : await this._getTenantToken();
    var q = new URLSearchParams({
      container_id_type: 'chat',
      container_id: this._p2pChatId || this.chatId,
      sort_type: 'ByCreateTimeDesc',
      page_size: opts.pageSize || 10
    });
    if (opts.pageToken) q.set('page_token', opts.pageToken);
    var r = await fetch(this.baseUrl + '/im/v1/messages?' + q.toString(), {
      headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' }
    });
    var d = await r.json();
    if (d.code !== 0) throw new Error('listMessages: ' + d.msg);
    return d.data;
  }

  async waitForReply(timeoutMs, pollIntervalMs) {
    timeoutMs = timeoutMs || 60000;
    pollIntervalMs = pollIntervalMs || 1500;
    var startTime = Date.now();
    var self = this;
    var lastKnownId = this._sentMsgId;
    var attemptCount = 0;
    var loadingRetries = 0;

    return new Promise(function(resolve) {
      async function poll() {
        attemptCount++;
        if (Date.now() - startTime > timeoutMs) {
          return resolve({ text: null, msgType: null, timeout: true });
        }
        try {
          var result = await self.listMessages({ pageSize: 10 });
          var messages = result.items || [];
          for (var i = 0; i < messages.length; i++) {
            var msg = messages[i];
            var sender = msg.sender || {};
            if (sender.id !== self.agentAppId) continue;
            var msgTime = parseInt(msg.create_time);
            if (self._sentTimeMs && msgTime < self._sentTimeMs) continue;
            if (lastKnownId && msg.message_id === lastKnownId) continue;
            var parsed = self._parseMessageContent(msg);
            if (!parsed.text) continue;
            if (parsed.text.length < 20 || /正在加载/.test(parsed.text)) {
              loadingRetries++;
              if (loadingRetries > 15) {
                nodeRepl.write('[IM] 流式超时，使用已有内容');
              } else {
                setTimeout(poll, 2000);
                return;
              }
            }
            nodeRepl.write('[IM] ← ' + self.agentName + ' (' + attemptCount + ' polls)');
            return resolve({ text: parsed.text, msgType: msg.msg_type, rawMessage: msg, messageId: msg.message_id });
          }
          setTimeout(poll, pollIntervalMs);
        } catch (e) {
          setTimeout(poll, pollIntervalMs);
        }
      }
      poll();
    });
  }

  _parseMessageContent(msg) {
    try {
      if (msg.msg_type === 'text') {
        var text = (JSON.parse(msg.body.content).text || '').replace(/<at[^>]*>[^<]*<\/at>/g, '').trim();
        return { text: text, blocks: [{ type: 'text', content: text }] };
      }
      if (msg.msg_type === 'interactive') {
        var card = JSON.parse(msg.body.content);
        var lines = [];
        function extract(elems) {
          if (!elems) return;
          if (!Array.isArray(elems)) {
            if (elems.text && elems.text.content) lines.push(elems.text.content);
            else if (elems.tag === 'text' && elems.text) lines.push(elems.text);
            else if (elems.tag === 'markdown' && elems.content) lines.push(elems.content);
            return;
          }
          for (var k = 0; k < elems.length; k++) {
            var el = elems[k];
            if (Array.isArray(el)) { extract(el); }
            else {
              if (el.text && el.text.content) lines.push(el.text.content);
              else if (el.tag === 'text' && el.text) lines.push(el.text);
              else if (el.tag === 'markdown' && el.content) lines.push(el.content);
            }
          }
        }
        if (card.elements) extract(card.elements);
        lines = lines.filter(function(l) {
          return !/请升级至最新版本客户端/.test(l) && !/请升级到最新版本/.test(l) && !/^正在加载/.test(l);
        });
        var cardText = lines.join('\n').replace(/\*\*/g, '').replace(/__/g, '');
        return { text: cardText, blocks: lines.map(function(l) { return { type: 'text', content: l }; }) };
      }
      return { text: '[' + msg.msg_type + ']', blocks: [] };
    } catch (e) {
      return { text: '[解析失败]', blocks: [] };
    }
  }

  // ======== Chat ========

  async chat(question, opts) {
    opts = opts || {};
    var timeout = opts.timeout || 60000;
    try {
      var sent = await this.sendMessage(question, { mention: opts.mention !== false });
      this._sentMsgId = sent.messageId;
      var reply = await this.waitForReply(timeout);
      if (reply.timeout) {
        return { success: false, question: question, answer: null, error: '超时 (' + (timeout/1000) + 's)' };
      }
      return { success: true, question: question, answer: reply.text, msgType: reply.msgType, messageId: reply.messageId };
    } catch (e) {
      return { success: false, question: question, answer: null, error: e.message };
    }
  }

  // ======== Chat management ========

  async verifyChat() {
    try {
      if (this.mode === 'p2p') {
        nodeRepl.write('[IM] P2P ' + this.agentName);
        return { valid: true, name: this.agentName, chatId: 'p2p' };
      }
      var token = await this._getTenantToken();
      var r = await fetch(this.baseUrl + '/im/v1/chats/' + this.chatId, {
        headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' }
      });
      var d = await r.json();
      if (d.code === 0) {
        this.chatName = (d.data.chat && d.data.chat.name) || this.chatName;
        nodeRepl.write('[IM] 群聊: ' + this.chatName + ' (' + this.chatId + ')');
        return { valid: true, name: this.chatName, chatId: this.chatId };
      }
      throw new Error(d.msg);
    } catch (e) {
      nodeRepl.write('[IM] 验证失败: ' + e.message);
      return { valid: false, error: e.message };
    }
  }

  switchToP2P(openId, name) {
    this.mode = 'p2p';
    if (openId) this.agentOpenId = openId;
    if (name) this.agentName = name;
    this._p2pChatId = null;
    nodeRepl.write('[IM] P2P → ' + this.agentName);
  }

  switchToGroup(chatId, chatName) {
    this.mode = 'group';
    if (chatId) this.chatId = chatId;
    if (chatName) this.chatName = chatName;
    nodeRepl.write('[IM] Group → ' + (this.chatName || this.chatId));
  }

  // ======== Multi-bot ========

  static get BOTS() { return {
    '产品视频生成助手':   { appId: 'cli_aa85137b04389bdf', openId: 'ou_55a944477c99201d7fd50f2d232138b8', internalUserId: '7642519949759581145' },
    '数字人口播助手':     { appId: 'cli_aa8726a32b211ccd', internalUserId: '7641934286949502138' },
    '动物摆摊视频生成':   { appId: 'cli_aa840d7943f89cb5', internalUserId: '7642240665904172243' },
    '城市美食地图助手':   { appId: 'cli_aa85162266b9dbd0', internalUserId: '7642514285356141499' },
    '小红书图文笔记':     { appId: 'cli_aa90c628b88a1bd3', internalUserId: '7645557687391898594' },
    'DY账号信息分析':     { appId: 'cli_aa966ed93e38dbc2', internalUserId: '7646218011061373900' }
  };

  // ======== 浏览器 @mention 方法 ========

  async browserSend(botName, text) {
    if (!globalThis._page) throw new Error('浏览器未启动，请先说「登录飞书」');
    var bot = FeishuIMClient.BOTS[botName];
    if (!bot || !bot.internalUserId) throw new Error('未找到机器人: ' + botName + '。可用: ' + Object.keys(FeishuIMClient.BOTS).join(', '));
    var page = globalThis._page;

    // 重试最多 3 次
    for (var attempt = 0; attempt < 3; attempt++) {
      try {
        var inputEl = await page.$('[contenteditable="true"]');
        if (!inputEl) throw new Error('未找到输入框');
        await inputEl.click();
        await page.waitForTimeout(300);
        await page.keyboard.press('Control+a');
        await page.keyboard.press('Backspace');
        await page.waitForTimeout(300);
        await page.keyboard.type('@' + botName);
        await page.waitForTimeout(1500);

        // 尝试点击补全建议
        var suggestion = await page.$('.mention-suggestion.active');
        if (!suggestion) {
          // 再等一下
          await page.waitForTimeout(1000);
          suggestion = await page.$('.mention-suggestion.active');
        }
        if (!suggestion) throw new Error('补全建议未出现');

        await suggestion.click();
        await page.waitForTimeout(500);

        if (text) {
          await page.keyboard.type(' ' + text);
          await page.waitForTimeout(200);
        }

        // 记录发送前最新消息的数量
        this._sentTimeMs = Date.now();

        await page.keyboard.press('Enter');
        await page.waitForTimeout(1500);

        // 验证 @mention 是否解析成功
        var selfMsgs = await page.$$('.message-self');
        var lastSelf = selfMsgs[selfMsgs.length - 1];
        if (lastSelf) {
          var userId = await lastSelf.$eval('[class*="mention"]', el => el.getAttribute('data-lark-user-id')).catch(() => null);
          if (!userId) {
            if (attempt < 2) { nodeRepl.write('[Browser] @' + botName + ' 未解析，重试 ' + (attempt + 2) + '/3'); continue; }
            throw new Error('@' + botName + ' 三次尝试均未正确解析');
          }
          nodeRepl.write('[Browser] @' + botName + ' 已发送');
        }
        return { success: true, botName: botName, sentAt: this._sentTimeMs };
      } catch (e) {
        if (attempt >= 2) throw new Error('@' + botName + ' 发送失败（重试3次）: ' + e.message);
        nodeRepl.write('[Browser] 重试 ' + (attempt + 2) + '/3: ' + e.message);
        await page.waitForTimeout(500);
      }
    }
    throw new Error('@' + botName + ' 发送失败');
  }

  async browserWaitReply(botName, timeoutMs) {
    timeoutMs = timeoutMs || 60000;
    if (!globalThis._page) throw new Error('浏览器未启动');
    var page = globalThis._page;
    var startTime = Date.now();
    var sentTime = this._sentTimeMs || 0;
    var loadingRetries = 0;
    var lastText = '';
    nodeRepl.write('[Browser] 等待 ' + botName + ' 回复...');

    return new Promise(function(resolve) {
      async function check() {
        if (Date.now() - startTime > timeoutMs) {
          return resolve({ text: lastText || null, timeout: true });
        }
        try {
          var msgs = await page.$$('.message-item');
          // 从后往前找 bot 回复
          for (var i = msgs.length - 1; i >= 0; i--) {
            var msg = msgs[i];
            var cls = await msg.evaluate(el => el.className);
            // 跳过自己发的消息
            if (cls.includes('message-self')) continue;

            var text = await msg.evaluate(el => el.textContent?.trim() || '');
            if (!text || text.length < 5) continue;

            // 必须包含 bot 名
            if (!text.includes(botName)) continue;

            // 排除系统消息
            if (/安全登录|账号安全|云文档|Maptable|开发者小助手|管理员小助手/.test(text)) continue;

            // 尝试从消息文本中提取时间戳，只取发送时间后的消息
            var timeMatch = text.match(/(\d{2}:\d{2})/);
            if (timeMatch && sentTime > 0) {
              // 用日期拼时间做粗略比较（同一天内）
              var msgTimeStr = timeMatch[1];
              var now = new Date();
              var msgDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(),
                parseInt(msgTimeStr.split(':')[0]), parseInt(msgTimeStr.split(':')[1]));
              if (msgDate.getTime() < sentTime - 60000) continue; // 比发送时间早 1 分钟以上，跳过
            }

            // 提取纯文本：去掉时间戳、bot 名、标签
            var cleanText = text
              .replace(/^.*?\d{2}:\d{2}/, '')
              .replace(botName, '')
              .replace(/机器人|智能体|展开\d*\s*条回复/g, '')
              .replace(/回复\s*.*?:/g, '')
              .trim();

            // 跳过太短或"正在加载"的
            if (cleanText.length < 10 || /正在加载/.test(cleanText)) {
              lastText = cleanText;
              loadingRetries++;
              if (loadingRetries > 15) {
                return resolve({ text: cleanText, timeout: false, partial: true });
              }
              setTimeout(check, 2000);
              return;
            }

            nodeRepl.write('[Browser] ' + botName + ' 已回复 (' + cleanText.length + ' 字)');
            return resolve({ text: cleanText, timeout: false });
          }
          setTimeout(check, 1500);
        } catch (e) {
          nodeRepl.write('[Browser] 轮询异常: ' + e.message);
          setTimeout(check, 1500);
        }
      }
      check();
    });
  }

  async browserChat(botName, question, opts) {
    opts = opts || {};
    var timeout = opts.timeout || 60000;
    try {
      await this.browserSend(botName, question);
      var reply = await this.browserWaitReply(botName, timeout);
      if (reply.timeout) return { success: false, question: question, answer: null, error: '超时' };
      return { success: true, question: question, answer: reply.text };
    } catch (e) {
      return { success: false, question: question, answer: null, error: e.message };
    }
  }} 

  setAgent(nameOrAppId) {
    var bots = FeishuIMClient.BOTS;
    var match = null;
    if (bots[nameOrAppId]) { match = bots[nameOrAppId]; match._name = nameOrAppId; }
    else {
      for (var k in bots) {
        if (bots[k].appId === nameOrAppId || k.includes(nameOrAppId) || nameOrAppId.includes(k)) {
          match = bots[k]; match._name = k; break;
        }
      }
    }
    if (!match) {
      nodeRepl.write('[IM] 未找到: ' + nameOrAppId);
      nodeRepl.write('[IM] 可用: ' + Object.keys(bots).join(', '));
      return false;
    }
    this.agentAppId = match.appId;
    this.agentName = match._name;
    this.agentOpenId = match.openId || null;
    if (this.mode === 'p2p' && !this.agentOpenId) {
      nodeRepl.write('[IM] 无 open_id，切到群聊模式');
      this.mode = 'group';
    }
    nodeRepl.write('[IM] 当前: ' + this.agentName);
    return true;
  }

  listAgents() {
    var bots = FeishuIMClient.BOTS;
    nodeRepl.write('=== 可用智能体 (' + Object.keys(bots).length + ' 个) ===');
    var idx = 1;
    for (var name in bots) {
      var b = bots[name];
      var cur = this.agentAppId === b.appId ? ' ←' : '';
      var mode = b.openId ? '[P2P/群聊]' : '[仅群聊]';
      nodeRepl.write('  ' + idx + '. ' + name + ' ' + mode + cur);
      idx++;
    }
    return bots;
  }
};

export { FeishuIMClient };

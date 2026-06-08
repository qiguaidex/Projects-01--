/**
 * Feishu Command Dispatcher v4
 * ============================
 * Translates natural-language commands into Feishu API operations.
 * v4: Added Coze agent interaction ("问智能体" etc.)
 */

var FeishuDispatcher = class {
  constructor(feishuClient) {
    this.api = feishuClient;
    this._cache = {};
  }

  async execute(command) {
    var cmd = command.trim();
    var m;

    // -- 问智能体 / 调用 Coze / @智能体 (支持提取 bot 名字) --
    m = cmd.match(/(问智能体|问Coze|问coze|调用智能体|调用Coze|调用coze|@智能体|@Coze|小助手)\s*[：:]?\s*(.+)/i);
    if (m) {
      return this._handleAskAgent(null, m[2].trim());
    }
    m = cmd.match(/^(问|叫|帮我问|找|问问|咨询)\s*(.+)/i);
    if (m) {
      return this._handleAskAgent(null, m[2].trim());
    }
    m = cmd.match(/^(.+)\s*@\s*(.+)$/i);
    if (m) {
      return this._handleAskAgent(m[2].trim(), m[1].trim());
    }

    // -- Replicate article (Playwright screenshot ONLY, interleaved blocks) --
    m = cmd.match(/(复制文章|转载文章|搬运文章|复刻文章)\s*[：:]?\s*(.+)/i);
    if (m) {
      var rest = m[2].trim();
      var opts = { optimize: true };
      if (/不优化|无优化|原样/.test(rest)) { opts.optimize = false; rest = rest.replace(/不优化|无优化|原样/g, '').trim(); }
      if (/深度优化|全优化/.test(rest)) { opts.deepOptimize = true; rest = rest.replace(/深度优化|全优化/g, '').trim(); }
      return this._handleReplicateArticle(rest, opts);
    }

    // -- Insert image into document (Playwright screenshot ONLY) --
    m = cmd.match(/(插入图片|上传图片|添加图片)\s*(到)?\s*文档\s*[：:]?\s*(.+)/i);
    if (m) {
      return this._handleInsertImage(cmd, m[2].trim());
    }

    // -- List bitables --
    m = cmd.match(/(多维表格|bitable|表格)\s*(列表|清单|所有)/i);
    if (m) {
      return this._handleListBitables();
    }

    // -- Document listing --
    m = cmd.match(/列出|显示|查看.*(文档|文件|doc)/i);
    if (m) {
      return this._handleListFiles(cmd);
    }

    // -- Search files --
    m = cmd.match(/搜索|查找|找.*(文档|文件)\s*[：:]*\s*(.+)/i);
    if (m) {
      return this._handleSearchFiles(m[2].trim());
    }
    if (cmd.startsWith('搜索') || cmd.startsWith('查找') || cmd.startsWith('找')) {
      var kw = cmd.replace(/^搜索|^查找|^找/, '').replace(/文档|文件/g, '').trim();
      if (kw) return this._handleSearchFiles(kw);
    }

    // -- Create document --
    m = cmd.match(/创建|新建|写.*(文档|doc).*[：:]*\s*(.+)/i);
    if (m) {
      return this._handleCreateDoc(m[2].trim());
    }

    // -- Read document content --
    m = cmd.match(/读取|查看|打开.*(文档|doc)\s*(内容)?\s*[：:]*\s*(.+)/i);
    if (m) {
      return this._handleReadDoc(m[3].trim());
    }

    // -- Bitable: analyze --
    m = cmd.match(/分析|统计.*(多维表格|bitable|表格|数据)\s*[：:]*\s*(.+)/i);
    if (m) {
      return this._handleAnalyzeBitable(cmd, m[2].trim());
    }

    // -- Bitable: read data --
    m = cmd.match(/读取|获取|拉取|查看.*(多维表格|bitable|表格)\s*(数据|内容|记录)?\s*[：:]*\s*(.+)/i);
    if (m) {
      return this._handleReadBitable(cmd, m[3].trim());
    }

    // -- Bitable: list tables --
    m = cmd.match(/(多维表格|bitable|表格)\s*(.+?)\s*(的)?(表|字段)/i);
    if (m) {
      return this._handleListBitableTables(m[2].trim());
    }

    // -- Bitable: add record --
    m = cmd.match(/添加|新增|写入.*(记录|行|数据).*到\s*(.+)/i);
    if (m) {
      return this._handleAddRecord(cmd, m[2].trim());
    }

    // -- List templates --
    if (cmd.match(/可视化.*模板|图表.*类型|有哪些.*图表/i)) {
      return this._handleListTemplates();
    }

    // -- Visualize bitable --
    m = cmd.match(/可视化\s*(多维表格|bitable)\s*[：:]*\s*(.+)/i);
    if (m) {
      return this._handleVisualizeBitable(m[2].trim());
    }
    m = cmd.match(/^可视化\s+([a-zA-Z0-9_-]+)\s+([a-zA-Z0-9_-]+)\s*$/i);
    if (m) {
      return this._handleVisualizeBitable(m[1] + ' ' + m[2]);
    }

    // -- Visualize document --
    m = cmd.match(/可视化|生成.*(图表|报告|可视化|分析报告)|制作.*(图表|报表).*(文档|doc|文件)[：:]*\s*(.+)/i);
    if (m) {
      return this._handleVisualizeDoc(m[4] ? m[4].trim() : cmd);
    }
    m = cmd.match(/^可视化\s+(.+)/i);
    if (m) {
      return this._handleVisualizeDoc(m[1].trim());
    }

    // -- Help --
    if (cmd.match(/帮助|help|能做什么|功能/i)) {
      return this._handleHelp();
    }

    return {
      action: 'unknown',
      message: '无法理解指令。可用指令：\n' +
               '  问智能体 <问题> | 调用Coze <问题>\n' +
               '  列出我的文档 | 搜索文档 <词> | 创建文档 <标题> | 读取文档 <ID>\n' +
               '  多维表格列表 | 读取表格数据 <AT> <TID> | 分析表格数据 <AT> <TID>\n' +
               '  复制文章 <URL> | 插入图片到文档 <docId> <图片URL>（仅截图）',
      result: null
    };
  }

  // ==========================================
  // Agent Interaction
  // ==========================================

  async _handleAskAgent(botName, question) {
    var im = globalThis.feishuIM;
    if (!im) {
      return {
        action: 'askAgent',
        message: 'IM 客户端未初始化。请先说「初始化飞书」。',
        result: null
      };
    }

    // 从问题文本中提取 bot 名字（如果没显式传入）
    if (!botName && question) {
      var botList = im.constructor.BOTS;
      for (var name in botList) {
        if (question.startsWith(name)) {
          botName = name;
          question = question.substring(name.length).trim();
          break;
        }
      }
    }
    // 没匹配到 bot 名，用默认
    if (!botName) {
      botName = im.agentName || '产品视频生成助手';
    }

    // 优先用浏览器方式（用户身份 @mention）
    try {
      var hasBrowser = !!(globalThis._page);
      if (hasBrowser) {
        var result = await im.browserChat(botName, question, { timeout: 90000 });
        if (result.success) {
          return {
            action: 'askAgent',
            message: '「' + botName + '」回复:\n' + result.answer,
            result: result
          };
        }
        return {
          action: 'askAgent',
          message: '「' + botName + '」未回复: ' + (result.error || '超时'),
          result: result
        };
      }
    } catch (e) {}

    // 回退到 Open API（桥接机器人，仅支持有 openId 的 bot）
    im.setAgent(botName);
    if (!im.agentOpenId) {
      return {
        action: 'askAgent',
        message: '浏览器未启动（请先说「登录飞书」），且 ' + botName + ' 无 openId，无法通过 API 发送。',
        result: null
      };
    }
    try {
      var result = await im.chat(question, { timeout: 90000 });
      if (result.success) {
        return { action: 'askAgent', message: '「' + botName + '」回复:\n' + result.answer, result: result };
      }
      return { action: 'askAgent', message: '「' + botName + '」未回复: ' + (result.error || '超时'), result: result };
    } catch (e) {
      return { action: 'askAgent', message: '调用失败: ' + e.message, result: null };
    }
  }

  // ==========================================
  // Article Replication (Playwright screenshot ONLY + interleaved blocks)
  // ==========================================

  _detectSite(url) {
    if (/csdn\.net/i.test(url)) return 'CSDN';
    if (/juejin\.cn/i.test(url)) return 'JUJIN';
    if (/cnblogs\.com/i.test(url)) return 'BLOGCN';
    if (/zhihu\.com/i.test(url)) return 'ZHIHU';
    if (/mp\.weixin\.qq\.com/i.test(url)) return 'WECHAT';
    return 'GENERIC';
  }

  _getSiteSelectors(site) {
    var map = {
      CSDN:   { article: 'article, #content_views, .article-content', code: 'pre, code', titleRegex: / - CSDN.*/ },
      JUJIN:  { article: 'article, .markdown-body, main',            code: 'pre',          titleRegex: / - 掘金.*| - juejin.*/i },
      BLOGCN: { article: '#cnblogs_post_body, .postBody',            code: 'pre, .cnblogs_code', titleRegex: / - .*/ },
      ZHIHU:  { article: '.Post-RichText, .RichContent-inner',       code: 'pre',          titleRegex: / - 知乎.*/ },
      WECHAT: { article: '#js_content, .rich_media_content',         code: 'pre',          titleRegex: /$/ },
      GENERIC:{ article: 'article, main, .content, .post',           code: 'pre, code',    titleRegex: / \| .*| - .*/ }
    };
    return map[site] || map.GENERIC;
  }

  _cleanCode(code, site) {
    var c = code;
    if (site === 'JUJIN') c = c.replace(/体验AI代码助手\s*代码解读复制代码/g, '');
    if (site === 'CSDN')  c = c.replace(/登录后复制/g, '');
    c = c.replace(/\s*Copy\s*code\s*/gi, '');
    c = c.replace(/\s*复制代码\s*/g, '');
    return c.trim();
  }

  _cleanNoise(text, site) {
    var c = text;
    c = c.replace(/\u5173\u6ce8\s*\u4e3e\u62a5[\s\S]*?(?=\n\n|$)/g, '');
    c = c.replace(/^\s*\d+\s*$/gm, '');
    c = c.replace(/^\s*\u9605\u8bfb\s*\d+\s*(\u5206\u949f)?\s*$/gim, '');
    c = c.replace(/^\s*\d{1,3}(,\d{3})*\s*\u9605\u8bfb\s*$/gim, '');
    c = c.replace(/^\s*\u5173\u6ce8\s*$/gim, '');
    c = c.replace(/^\s*\u4e3e\u62a5\s*$/gim, '');
    c = c.replace(/\u4e00\u952e\u4e09\u8fde|\u70b9\u8d5e\s*\u6536\u85cf/g, '');
    c = c.replace(/^\n{3,}/gm, '\n\n');
    return c.trim();
  }

  _normalizeWhitespace(text) {
    return text
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/^\s+|\s+$/g, '')
      .replace(/([\u3002\uff01\uff1f])\s*\n/g, '$1\n\n')
      .trim();
  }

  _optimizeContent(text) {
    var c = text;
    c = c.replace(/([\u4e00-\u9fff])([A-Za-z0-9])/g, '$1 $2');
    c = c.replace(/([A-Za-z0-9])([\u4e00-\u9fff])/g, '$1 $2');
    c = c.replace(/\uff01{2,}/g, '\uff01');
    c = c.replace(/\uff1f{2,}/g, '\uff1f');
    c = c.replace(/\.{4,}/g, '\u2026\u2026');
    c = c.replace(/\u3002{2,}/g, '\u2026\u2026');
    c = c.replace(/\.{3}/g, '\u2026');
    return c;
  }

  _detectCodeLang(code) {
    var fl = code.split('\n')[0].trim().toLowerCase();
    if (/^(npm|yarn|pnpm|node|git|ls|cd|mkdir|rm|cp|mv|chmod|curl|brew)\b/.test(fl)) return 1;
    if (/^(import |from |export |const |let |var |function |class |async |await )/.test(fl)) return 2;
    if (/^(def |class |import |from |print|if __name__)/.test(fl)) return 3;
    if (/^(SELECT|INSERT|UPDATE|DELETE|CREATE)\b/i.test(fl)) return 4;
    if (/^[\{\[]/.test(fl)) return 5;
    if (/^[<#]/.test(fl)) return 7;
    return 1;
  }

  _normalizeHeadings(blocks) {
    var prev = 0;
    for (var i = 0; i < blocks.length; i++) {
      if (blocks[i].type === 'heading') {
        if (blocks[i].level > prev + 1 && prev > 0) blocks[i].level = prev + 1;
        prev = blocks[i].level;
      }
    }
    return blocks;
  }

  _deduplicateBlocks(blocks) {
    var r = [];
    for (var i = 0; i < blocks.length; i++) {
      if (i > 0 && blocks[i].type === blocks[i-1].type && blocks[i].content === blocks[i-1].content) continue;
      r.push(blocks[i]);
    }
    return r;
  }

  async _handleReplicateArticle(url, opts) {
    if (!url || !url.startsWith('http')) {
      return { action: 'replicateArticle', message: '请提供有效的文章URL', result: null };
    }

    opts = opts || { optimize: true };
    var site = this._detectSite(url);
    var selectors = this._getSiteSelectors(site);
    var browser = null;

    try {
      var pwMod = await import('playwright');
      browser = await pwMod.chromium.launch({ headless: true });
      var page = await browser.newPage();
      await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });

      var title = await page.title();
      title = title.replace(selectors.titleRegex, '').trim();

      var imageUrls = await page.evaluate(function(articleSel) {
        var c = document.querySelector(articleSel);
        if (!c) return [];
        return Array.from(c.querySelectorAll('img'))
          .map(function(img) { return img.src || img.getAttribute('data-src') || ''; })
          .filter(function(s) { return s.startsWith('http') && !/avatar|icon|logo/i.test(s); });
      }, selectors.article);

      var extractResult = await page.evaluate(function(articleSel) {
        var c = document.querySelector(articleSel);
        if (!c) return '';
        var imgIdx = 0;
        var result = [];
        function process(node) {
          for (var child = node.firstChild; child; child = child.nextSibling) {
            if (child.nodeType === 3) { result.push(child.textContent); continue; }
            if (/^(SCRIPT|STYLE|NOSCRIPT|BUTTON|SVG|PATH)$/.test(child.tagName)) continue;
            if (child.tagName === 'IMG') { result.push('\n[IMG:' + imgIdx++ + ']\n'); continue; }
            if (child.tagName === 'PRE' || child.tagName === 'CODE') {
              result.push('\n[CODE]\n' + child.textContent + '\n[/CODE]\n');
              continue;
            }
            if (/^H[1-6]$/.test(child.tagName)) {
              var lv = parseInt(child.tagName.charAt(1));
              result.push('\n[H' + lv + ']' + child.textContent.trim() + '\n');
              continue;
            }
            process(child);
          }
        }
        process(c);
        return result.join('');
      }, selectors.article);

      await browser.close();
      browser = null;

      if (opts.optimize) {
        extractResult = this._cleanNoise(extractResult, site);
        extractResult = this._normalizeWhitespace(extractResult);
      }

      var self = this;
      extractResult = extractResult.replace(/\[CODE\]([\s\S]*?)\[\/CODE\]/g, function(m, code) {
        var cleaned = self._cleanCode(code, site);
        return cleaned ? '[CODE]\n' + cleaned + '\n[/CODE]' : '';
      });

      var blocks = [];
      var regex = /\[IMG:(\d+)\]|\[CODE\]([\s\S]*?)\[\/CODE\]|\[H(\d)\]([^\n]+)/g;
      var lastIdx = 0;
      var match;

      while ((match = regex.exec(extractResult)) !== null) {
        if (match.index > lastIdx) {
          var before = extractResult.substring(lastIdx, match.index).trim();
          if (before) {
            var lines = before.split('\n').filter(function(l) { return l.trim(); });
            for (var i = 0; i < lines.length; i++) {
              blocks.push({ type: 'text', content: lines[i].trim() });
            }
          }
        }
        if (match[1] !== undefined) { blocks.push({ type: 'image', idx: parseInt(match[1]) }); }
        else if (match[2] !== undefined) {
          var code = match[2].trim().replace(/^[a-z]+\s+/, '');
          if (code) blocks.push({ type: 'code', content: code });
        }
        else if (match[3] !== undefined) {
          var hl = parseInt(match[3]);
          var hc = match[4].trim();
          if (hc) blocks.push({ type: 'heading', level: hl, content: hc });
        }
        lastIdx = match.index + match[0].length;
      }
      var remaining = extractResult.substring(lastIdx).trim();
      if (remaining) {
        var remLines = remaining.split('\n').filter(function(l) { return l.trim(); });
        for (var r = 0; r < remLines.length; r++) {
          blocks.push({ type: 'text', content: remLines[r].trim() });
        }
      }

      if (opts.optimize) {
        blocks = this._normalizeHeadings(blocks);
        blocks = this._deduplicateBlocks(blocks);
      }

      var doc = await this.api.createDocWithPermission(title || '复制文章');
      var docId = doc.document.document_id;

      var headingProps = { 1: 'heading1', 2: 'heading2', 3: 'heading3', 4: 'heading4', 5: 'heading5', 6: 'heading6' };
      var imagePlaceholders = [];
      var MAX_BATCH = 50;
      var batch = [];

      for (var b = 0; b < blocks.length; b++) {
        var block = blocks[b];
        var fb = null;
        if (block.type === 'text') {
          var tc = block.content;
          if (opts.optimize) tc = this._optimizeContent(tc);
          fb = { block_type: 2, text: { elements: [{ text_run: { content: tc } }], style: {} } };
        } else if (block.type === 'code') {
          var cl = opts.optimize ? this._detectCodeLang(block.content) : 1;
          fb = { block_type: 14, code: { elements: [{ text_run: { content: block.content } }], style: { language: cl } } };
        } else if (block.type === 'image') {
          fb = { block_type: 27, image: { image_token: '' } };
        } else if (block.type === 'heading') {
          var hType = block.level + 2;
          var hProp = headingProps[block.level] || 'heading1';
          fb = { block_type: hType };
          fb[hProp] = { elements: [{ text_run: { content: block.content } }], style: {} };
        }
        if (fb) batch.push(fb);

        if (batch.length >= MAX_BATCH || b === blocks.length - 1) {
          var result = await this.api._post('/docx/v1/documents/' + docId + '/blocks/' + docId + '/children', { children: batch });
          var children = result.children || [];
          for (var c = 0; c < children.length; c++) {
            if (children[c].block_type === 27) imagePlaceholders.push(children[c].block_id);
          }
          batch = [];
        }
      }

      browser = await pwMod.chromium.launch({ headless: true });
      var filledCount = 0;
      for (var img = 0; img < imagePlaceholders.length && img < imageUrls.length; img++) {
        try {
          var imgPage = await browser.newPage();
          await imgPage.goto(imageUrls[img], { waitUntil: 'networkidle', timeout: 20000 });
          var imgBuf = await imgPage.screenshot({ type: 'png' });
          await imgPage.close();
          await this.api.fillImageBlock(docId, imagePlaceholders[img], imgBuf, 'img_' + (img + 1) + '.png');
          filledCount++;
        } catch (e2) {}
      }
      await browser.close();
      browser = null;

      return {
        action: 'replicateArticle',
        message: '文章已复制 [' + site + ']: ' + title + ' (' + blocks.length + '块 ' + filledCount + '/' + imageUrls.length + '图)',
        result: { docId: docId, url: doc.document.url, title: title, site: site, totalBlocks: blocks.length, imagesFilled: filledCount }
      };
    } catch (e) {
      if (browser) { try { await browser.close(); } catch (e2) {} }
      return { action: 'replicateArticle', message: '复制失败: ' + e.message, result: null };
    }
  }

  async _handleInsertImage(cmd, params) {
    var parts = params.split(/\s+/);
    var docId = parts[0];
    var imgUrl = parts.slice(1).join(' ');

    if (!docId) {
      return { action: 'insertImage', message: '请指定: 插入图片到文档 <docId> <图片URL>', result: null };
    }
    if (!imgUrl) {
      return { action: 'insertImage', message: '请指定图片URL（使用Playwright截图获取）', result: null };
    }

    try {
      var pwMod = await import('playwright');
      var browser = await pwMod.chromium.launch({ headless: true });
      var page = await browser.newPage();
      await page.goto(imgUrl, { waitUntil: 'networkidle', timeout: 30000 });
      var imgBuf = await page.screenshot({ type: 'png', fullPage: false });
      await browser.close();
      var fileName = 'screenshot_' + Date.now() + '.png';
      var imgResult = await this.api.uploadDocImage(docId, imgBuf, fileName);
      return { action: 'insertImage', message: '截图已插入文档 block_id=' + imgResult.block_id, result: imgResult };
    } catch (e) {
      return { action: 'insertImage', message: '截图插入失败: ' + e.message, result: null };
    }
  }

  async _handleListFiles(cmd) {
    var type = null;
    if (cmd.includes('文档') || cmd.includes('doc')) type = 'doc';
    else if (cmd.includes('表格') && cmd.includes('多维')) type = 'bitable';
    else if (cmd.includes('表格') || cmd.includes('sheet')) type = 'sheet';
    else if (cmd.includes('文件夹') || cmd.includes('目录')) type = 'folder';

    var files = await this.api.listFiles({ type: type, pageSize: 50 });
    var items = files.files || [];
    var list = items.map(function(f) {
      return { name: f.name, type: f.type, token: f.token, url: f.url };
    });
    this._cache.lastFileList = list;
    return {
      action: 'listFiles',
      message: '找到 ' + list.length + ' 个' + (type || '文件') + ':',
      result: list
    };
  }

  async _handleSearchFiles(keyword) {
    var files = await this.api.searchFiles(keyword);
    var items = files.files || [];
    var list = items.map(function(f) {
      return { name: f.name, type: f.type, token: f.token, url: f.url };
    });
    return {
      action: 'searchFiles',
      message: '搜索 "' + keyword + '" 找到 ' + list.length + ' 个文件',
      result: list
    };
  }

  async _handleCreateDoc(title) {
    var doc = await this.api.createDocWithPermission(title);
    return {
      action: 'createDoc',
      message: '已创建文档: ' + title,
      result: { docId: doc.document.document_id, url: doc.document.url, title: title }
    };
  }

  async _handleReadDoc(docId) {
    try {
      var text = await this.api.getDocText(docId);
      var meta = await this.api.getDocContent(docId);
      return {
        action: 'readDoc',
        message: '文档内容 (' + (meta.document.title || docId) + '):',
        result: { title: meta.document.title, docId: docId, text: text, length: text.length }
      };
    } catch (e) {
      return { action: 'readDoc', message: '读取失败: ' + e.message, result: null };
    }
  }

  async _handleListBitableTables(appToken) {
    var tables = await this.api.listBitableTables(appToken);
    var items = tables.items || [];
    var list = items.map(function(t) {
      return { name: t.name, tableId: t.table_id, revision: t.revision };
    });
    return {
      action: 'listBitableTables',
      message: '多维表格 "' + appToken + '" 包含 ' + list.length + ' 个表:',
      result: list
    };
  }

  async _handleReadBitable(cmd, params) {
    var parts = params.split(/\s+/);
    var appToken = parts[0];
    var tableId = parts[1];
    if (!tableId) {
      return this._handleListBitableTables(appToken);
    }
    try {
      var data = await this.api.getBitableData(appToken, tableId);
      return {
        action: 'readBitable',
        message: '表格 "' + data.tableName + '" 共 ' + data.rowCount + '行 ' + data.fields.length + '列',
        result: data
      };
    } catch (e) {
      return { action: 'readBitable', message: '读取失败: ' + e.message, result: null };
    }
  }

  async _handleAnalyzeBitable(cmd, params) {
    var parts = params.split(/\s+/);
    var appToken = parts[0];
    var tableId = parts[1];
    var columns = parts.slice(2);
    if (!tableId) {
      return { action: 'analyzeBitable', message: '请指定: 分析表格数据 <AppToken> <TableId> [列名...]', result: null };
    }
    try {
      var data = await this.api.getBitableData(appToken, tableId);
      var colsToAnalyze = columns.length > 0 ? columns : undefined;
      var analysis = this.api.analyzeData(data.rows, colsToAnalyze);
      return {
        action: 'analyzeBitable',
        message: '表格 "' + data.tableName + '" 分析完成 (' + data.rowCount + '行):',
        result: { tableName: data.tableName, rowCount: data.rowCount,
                  columns: data.fields.map(function(f) { return f.field_name; }), analysis: analysis }
      };
    } catch (e) {
      return { action: 'analyzeBitable', message: '分析失败: ' + e.message, result: null };
    }
  }

  async _handleAddRecord(cmd, target) {
    var parts = target.split(/\s+/);
    var appToken = parts[0];
    var tableId = parts[1];
    if (!tableId) {
      return { action: 'addRecord', message: '请指定: 添加记录 <AppToken> <TableId> 字段1=值 字段2=值', result: null };
    }
    var fields = {};
    for (var i = 2; i < parts.length; i++) {
      var eqIdx = parts[i].indexOf('=');
      if (eqIdx > 0) {
        var key = parts[i].substring(0, eqIdx);
        var val = parts[i].substring(eqIdx + 1);
        fields[key] = val;
      }
    }
    if (Object.keys(fields).length === 0) {
      return { action: 'addRecord', message: '请提供字段值: 字段名=值', result: null };
    }
    try {
      var result = await this.api.createBitableRecords(appToken, tableId, [{ fields: fields }]);
      return { action: 'addRecord', message: '已添加 1 条记录到表格', result: result };
    } catch (e) {
      return { action: 'addRecord', message: '添加失败: ' + e.message, result: null };
    }
  }

  async _handleListBitables() {
    var files = await this.api.listFiles({ type: 'bitable', pageSize: 50 });
    var items = files.files || [];
    var list = items.map(function(f) {
      return { name: f.name, type: f.type, token: f.token, url: f.url };
    });
    return {
      action: 'listBitables',
      message: '找到 ' + list.length + ' 个多维表格',
      result: list
    };
  }

  _handleHelp() {
    return {
      action: 'help',
      message: '飞书 API 可执行操作：\n\n' +
               '智能体:\n' +
               '  问智能体 <问题>           - 向 Coze 智能体提问\n' +
               '  调用Coze <问题>           - 同上\n' +
               '文档：\n' +
               '  列出我的文档              - 列出所有云文档\n' +
               '  搜索文档 <关键词>         - 按名称搜索\n' +
               '  创建文档 <标题>           - 创建新文档\n' +
               '  读取文档 <文档ID>         - 获取文档文本\n' +
               '  复制文章 <URL>           - 仅截图复制文章（禁止直接下载，代码块原位保留）\n' +
               '  插入图片到文档 <ID> <URL> - 仅截图URL插入（禁止直接下载）\n' +
               '多维表格：\n' +
               '  多维表格列表              - 列出所有多维表格\n' +
               '  读取表格数据 <AT> <TID>    - 获取全部数据\n' +
               '  分析表格数据 <AT> <TID> [列] - 统计分析\n' +
               '  添加记录 <AT> <TID> 列=值.. - 添加行\n' +
               'AT=AppToken, TID=TableId（从文件URL获取）\n\n' +
               '可视化：\n' +
               '  可视化 <文档ID或名称>      - 生成可视化报告\n' +
               '  可视化 <文档> 用 柱状图 折线图 - 指定图表类型\n' +
               '  可视化 <AT> <TID>          - 多维表格可视化\n' +
               '  可视化模板               - 列出可用图表类型',
      result: null
    };
  }

  async _handleVisualizeDoc(params) {
    var docId = params.trim();
    var template = 'auto';

    var tmplMatch = docId.match(/^(.+?)\s+用\s*(.+)$/);
    if (tmplMatch) {
      docId = tmplMatch[1].trim();
      template = tmplMatch[2].replace(/图$|图表$/g, '').trim();
    }

    if (!docId) {
      return { action: 'visualizeDoc', message: '请指定文档ID或关键词: 可视化 <文档ID 或 搜索词>', result: null };
    }

    var isToken = /^[a-zA-Z0-9_-]{10,}$/.test(docId);
    if (!isToken) {
      try {
        var files = await this.api.searchFiles(docId);
        var items = (files.files || []).filter(function(f) { return f.type === 'doc'; });
        if (items.length === 0) {
          return { action: 'visualizeDoc', message: '未找到匹配的文档: "' + docId + '"', result: null };
        }
        if (items.length > 1) {
          return {
            action: 'visualizeDoc',
            message: '找到 ' + items.length + ' 个匹配文档，请指定具体文档ID:',
            result: items.map(function(f) { return { name: f.name, token: f.token, url: f.url }; })
          };
        }
        docId = items[0].token;
      } catch (e) {
        return { action: 'visualizeDoc', message: '搜索文档失败: ' + e.message, result: null };
      }
    }

    try {
      if (!this._visualizer) {
        var vizMod = await import('./feishu-viz.js');
        this._visualizer = new vizMod.FeishuVisualizer(this.api);
      }
      var result = await this._visualizer.visualizeDocument(docId, { template: template });
      return {
        action: 'visualizeDoc',
        message: '可视化报告已生成并打开: ' + result.title,
        result: result
      };
    } catch (e) {
      return { action: 'visualizeDoc', message: '可视化失败: ' + e.message, result: null };
    }
  }

  async _handleVisualizeBitable(params) {
    var parts = params.split(/\s+/);
    var appToken = parts[0];
    var tableId = parts[1];
    var template = 'auto';

    for (var i = 2; i < parts.length; i++) {
      if (parts[i] === '用' || parts[i] === '模板') {
        template = parts[i + 1] ? parts[i + 1].replace(/图$|图表$/g, '') : 'auto';
        break;
      }
    }

    if (!appToken || !tableId) {
      return { action: 'visualizeBitable', message: '请指定: 可视化 <AppToken> <TableId>', result: null };
    }

    try {
      if (!this._visualizer) {
        var vizMod = await import('./feishu-viz.js');
        this._visualizer = new vizMod.FeishuVisualizer(this.api);
      }
      var result = await this._visualizer.visualizeBitable(appToken, tableId, { template: template });
      return {
        action: 'visualizeBitable',
        message: '可视化报告已生成并打开: ' + result.title,
        result: result
      };
    } catch (e) {
      return { action: 'visualizeBitable', message: '可视化失败: ' + e.message, result: null };
    }
  }

  async _handleListTemplates() {
    if (!this._visualizer) {
      var vizMod = await import('./feishu-viz.js');
      this._visualizer = new vizMod.FeishuVisualizer(this.api);
    }
    var templates = this._visualizer.listTemplates();
    return {
      action: 'listTemplates',
      message: '可用的可视化模板:',
      result: templates
    };
  }
};

export { FeishuDispatcher };

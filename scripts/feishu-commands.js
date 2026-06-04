/**
 * Feishu Command Dispatcher v2
 * ============================
 * Translates natural-language commands into Feishu API operations.
 */

var FeishuDispatcher = class {
  constructor(feishuClient) {
    this.api = feishuClient;
    this._cache = {};
  }

  async execute(command) {
    var cmd = command.trim();
    var m;

    // -- List bitables (must be before generic list) --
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
    m = cmd.match(/搜索|查找|找.*(文档|文件)\s*[：:]\s*(.+)/i);
    if (m) {
      return this._handleSearchFiles(m[2].trim());
    }
    if (cmd.startsWith('搜索') || cmd.startsWith('查找') || cmd.startsWith('找')) {
      var kw = cmd.replace(/^搜索|^查找|^找/, '').replace(/文档|文件/g, '').trim();
      if (kw) return this._handleSearchFiles(kw);
    }

    // -- Create document --
    m = cmd.match(/创建|新建|写.*(文档|doc).*[：:]\s*(.+)/i);
    if (m) {
      return this._handleCreateDoc(m[2].trim());
    }

    // -- Read document content --
    m = cmd.match(/读取|查看|打开.*(文档|doc)\s*(内容)?\s*[：:]\s*(.+)/i);
    if (m) {
      return this._handleReadDoc(m[3].trim());
    }

    // -- Bitable: analyze (before read, more specific) --
    m = cmd.match(/分析|统计.*(多维表格|bitable|表格|数据)\s*[：:]\s*(.+)/i);
    if (m) {
      return this._handleAnalyzeBitable(cmd, m[2].trim());
    }

    // -- Bitable: read data --
    m = cmd.match(/读取|获取|拉取|查看.*(多维表格|bitable|表格)\s*(数据|内容|记录)?\s*[：:]\s*(.+)/i);
    if (m) {
      return this._handleReadBitable(cmd, m[3].trim());
    }

    // -- Bitable: list tables --
    m = cmd.match(/(多维表格|bitable|表格)\s*(.+?)\s*(的)?(表格|表|字段)/i);
    if (m) {
      return this._handleListBitableTables(m[2].trim());
    }

    // -- Bitable: add record --
    m = cmd.match(/添加|新增|写入.*(记录|行|数据).*到\s*(.+)/i);
    if (m) {
      return this._handleAddRecord(cmd, m[2].trim());
    }

        // -- List templates (before generic visualize) --
    if (cmd.match(/可视化.*模板|图表.*类型|有哪些.*图表/i)) {
      return this._handleListTemplates();
    }
    // -- Visualize bitable (before generic, more specific) --
    m = cmd.match(/可视化.*(多维表格|bitable)\s*[：:]*\s*(.+)/i);
    if (m) {
      return this._handleVisualizeBitable(m[2].trim());
    }
    // Visualize: "<token> <token>" pattern (bitable)
    m = cmd.match(/^可视化\s+([a-zA-Z0-9_-]+)\s+([a-zA-Z0-9_-]+)\s*$/i);
    if (m) {
      return this._handleVisualizeBitable(m[1] + ' ' + m[2]);
    }
    // -- Visualize document (long pattern) --
    m = cmd.match(/可视化|生成.*(图表|报告|可视化|分析报告)|制作.*(图表|报表).*(文档|doc|文件)[：:]*\s*(.+)/i);
    if (m) {
      return this._handleVisualizeDoc(m[4] ? m[4].trim() : cmd);
    }
    // Simpler: "可视化 xxx" (everything else = document)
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
               '  列出我的文档 | 搜索文档 <词> | 创建文档 <标题> | 读取文档 <ID>\n' +
               '  多维表格列表 | 读取表格数据 <AT> <TID> | 分析表格数据 <AT> <TID>',
      result: null
    };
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
      message: '搜索 "' + keyword + '" 找到 ' + list.length + ' 个文件:',
      result: list
    };
  }

  async _handleCreateDoc(title) {
    var doc = await this.api.createDoc(title);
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
        message: '表格 "' + data.tableName + '" 共 ' + data.rowCount + ' 行 ' + data.fields.length + ' 列:',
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
        message: '表格 "' + data.tableName + '" 分析完成 (' + data.rowCount + ' 行):',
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
      return { action: 'addRecord', message: '请指定: 添加记录 <AppToken> <TableId> 字段1=值1 字段2=值2', result: null };
    }
    // Parse field=value pairs (split on first = only to preserve = in values)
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
      message: '找到 ' + list.length + ' 个多维表格:',
      result: list
    };
  }

  _handleHelp() {
    return {
      action: 'help',
      message: '飞书 API 可执行操作：\n\n' +
               '文档：\n' +
               '  列出我的文档          - 列出所有云文档\n' +
               '  搜索文档 <关键词>     - 按名称搜索\n' +
               '  创建文档 <标题>       - 创建新文档\n' +
               '  读取文档 <文档ID>     - 获取文档文本\n\n' +
               '多维表格：\n' +
               '  多维表格列表          - 列出所有多维表格\n' +
               '  读取表格数据 <AT> <TID>        - 获取全部数据\n' +
               '  分析表格数据 <AT> <TID> [列]   - 统计分析\n' +
               '  添加记录 <AT> <TID> 列=值 ...  - 添加行\n\n' +
               'AT=AppToken, TID=TableId（从文件URL获取）\n\n' +
               '可视化：\n' +
               '  可视化 <文档ID或名称>          - 生成可视化报告\n' +
               '  可视化 <文档> 用 柱状图/折线图  - 指定图表类型\n' +
               '  可视化 <AT> <TID>              - 多维表格可视化\n' +
               '  可视化模板                     - 列出可用图表类型',
      result: null
    };
  }

  async _handleVisualizeDoc(params) {
    // params could be a docId or a search term
    // First try as docId, if it looks like a search term, search files first
    var docId = params.trim();
    var template = 'auto';

    // Check for template specification: "用柱状图 可视化 xxx" or "可视化 xxx 用折线图"
    var tmplMatch = docId.match(/^(.+?)\s+用\s*(.+)$/);
    if (tmplMatch) {
      docId = tmplMatch[1].trim();
      template = tmplMatch[2].replace(/图|图表/g, '').trim();
    } else {
      var tmplMatch2 = docId.match(/用\s*(.+?)\s*可视化/i);
      if (tmplMatch2) {
        template = tmplMatch2[1].replace(/图|图表/g, '').trim();
        docId = docId.replace(tmplMatch2[0], '').trim();
      }
    }

    if (!docId) {
      return { action: 'visualizeDoc', message: '请指定文档ID或关键词: 可视化 <文档ID 或 搜索词>', result: null };
    }

    // Check if docId looks like a search term (not a token format)
    var isToken = /^[a-zA-Z0-9_-]{10,}$/.test(docId);
    if (!isToken) {
      // Search for the document first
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
        var vizMod = await import('./scripts/feishu-viz.js');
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

    // Check for template in remaining parts
    for (var i = 2; i < parts.length; i++) {
      if (parts[i] === '用' || parts[i] === '模板') {
        template = parts[i + 1] ? parts[i + 1].replace(/图|图表/g, '') : 'auto';
        break;
      }
    }

    if (!appToken || !tableId) {
      return { action: 'visualizeBitable', message: '请指定: 可视化 <AppToken> <TableId>', result: null };
    }

    try {
      if (!this._visualizer) {
        var vizMod = await import('./scripts/feishu-viz.js');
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
      var vizMod = await import('./scripts/feishu-viz.js');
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

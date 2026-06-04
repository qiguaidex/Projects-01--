/**
 * Feishu Visualization Engine v1
 * ==============================
 * Generates interactive HTML data visualizations from Feishu documents/bitables.
 *
 * Usage:
 *   var viz = new FeishuVisualizer(feishuClient);
 *   var result = await viz.visualize('docId');
 *   // Opens an HTML page with charts
 *   await viz.visualizeBitable('appToken', 'tableId');
 */

var FeishuVisualizer = class {
  constructor(feishuClient) {
    this.api = feishuClient;
  }

  // ==========================================
  // Template types
  // ==========================================

  /** Available chart templates */
  static get TEMPLATES() {
    return {
      bar:   { name: '柱状图',   icon: 'bar-chart',    bestFor: '分类对比、排行' },
      line:  { name: '折线图',   icon: 'line-chart',   bestFor: '时间趋势、变化' },
      pie:   { name: '饼图',     icon: 'pie-chart',    bestFor: '占比分布' },
      doughnut: { name: '环形图', icon: 'doughnut-chart', bestFor: '占比分布' },
      radar: { name: '雷达图',   icon: 'radar-chart',  bestFor: '多维对比' },
      table: { name: '数据表格', icon: 'table',         bestFor: '详细数据' },
      dashboard: { name: '综合仪表盘', icon: 'dashboard', bestFor: '多维度综合展示' },
      auto:   { name: '自动选择', icon: 'auto',          bestFor: '让系统判断' }
    };
  }

  // ==========================================
  // Data extraction
  // ==========================================

  /**
   * Extract structured data from document text.
   * Tries to find: markdown tables, key-value lists, numbered items.
   */
  parseDocText(text) {
    var result = {
      title: '',
      sections: [],
      tables: [],
      metrics: [],
      rawText: text
    };

    var lines = text.split('\n').filter(function(l) { return l.trim(); });

    // Extract title (first non-empty line)
    if (lines.length > 0) {
      result.title = lines[0].replace(/^#+\s*/, '').trim();
    }

    // Detect markdown tables
    var tableStart = -1;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line.startsWith('|') && line.endsWith('|')) {
        if (tableStart === -1) tableStart = i;
      } else if (tableStart !== -1) {
        // End of table
        var tableLines = lines.slice(tableStart, i);
        var parsed = this._parseMarkdownTable(tableLines);
        if (parsed) {
          result.tables.push(parsed);
        }
        tableStart = -1;
      }
    }
    // Last table at end
    if (tableStart !== -1) {
      var lastTableLines = lines.slice(tableStart);
      var parsedLast = this._parseMarkdownTable(lastTableLines);
      if (parsedLast) {
        result.tables.push(parsedLast);
      }
    }

    // Extract key-value metrics (e.g., "销售额：12345" or "Sales: 12,345")
    var kvPattern = /^(.+?)[：:]\s*([\d,.\-+%]+)\s*$/;
    for (var k = 0; k < lines.length; k++) {
      var match = lines[k].trim().match(kvPattern);
      if (match) {
        var keyName = match[1].replace(/^[-*\d.]+\s*/, '').trim();
        result.metrics.push({
          key: keyName,
          value: parseFloat(match[2].replace(/,/g, '')),
          raw: match[2]
        });
      }
    }

    // Extract sections (headers and their content)
    var currentSection = null;
    for (var s = 0; s < lines.length; s++) {
      var sLine = lines[s];
      if (sLine.match(/^#{1,3}\s/)) {
        if (currentSection) result.sections.push(currentSection);
        currentSection = { heading: sLine.replace(/^#+\s*/, '').trim(), lines: [] };
      } else if (currentSection) {
        currentSection.lines.push(sLine);
      }
    }
    if (currentSection) result.sections.push(currentSection);

    return result;
  }

  _parseMarkdownTable(lines) {
    if (lines.length < 2) return null;
    // First line = header, second line = separator
    var headerLine = lines[0];
    var headers = headerLine.split('|')
      .map(function(h) { return h.trim(); })
      .filter(function(h) { return h; });

    // Skip separator line
    var dataLines = lines.slice(2);
    var rows = [];
    for (var i = 0; i < dataLines.length; i++) {
      var cells = dataLines[i].split('|')
        .map(function(c) { return c.trim(); })
        .filter(function(c, idx) { return idx < headers.length || c; });
      if (cells.length >= headers.length) {
        var row = {};
        for (var j = 0; j < headers.length; j++) {
          row[headers[j]] = cells[j] || '';
        }
        rows.push(row);
      }
    }

    return { headers: headers, rows: rows, rowCount: rows.length };
  }

  // ==========================================
  // Template auto-selection
  // ==========================================

  /**
   * Auto-select the best chart type based on data characteristics.
   */
  autoSelectTemplate(parsedData) {
    // Priority: bitable data > document tables > metrics
    if (parsedData._type === 'bitable' && parsedData.rows && parsedData.rows.length > 0) {
      return this._selectForRows(parsedData.rows, parsedData.fields || []);
    }
    if (parsedData.tables && parsedData.tables.length > 0) {
      var biggestTable = parsedData.tables.reduce(function(a, b) {
        return (a.rowCount || 0) >= (b.rowCount || 0) ? a : b;
      });
      return this._selectForRows(biggestTable.rows, biggestTable.headers);
    }
    if (parsedData.metrics && parsedData.metrics.length >= 3) {
      return 'bar'; // Multiple metrics = bar chart
    }
    if (parsedData.metrics && parsedData.metrics.length > 0) {
      return 'pie'; // Single/few metrics = pie
    }
    return 'table'; // Fallback
  }

  _selectForRows(rows, columns) {
    var colNames = columns.map ? columns.map(function(c) { return typeof c === 'string' ? c : c.field_name || c.name || ''; }) : Object.keys(rows[0] || {});
    var numericCols = [];
    var textCols = [];

    var sample = rows[0] || {};
    for (var key in sample) {
      if (key === '_id') continue;
      var val = sample[key];
      var numVal = (typeof val === 'string') ? parseFloat(String(val).replace(/,/g, '')) : val;
      if (typeof numVal === 'number' && !isNaN(numVal) && isFinite(numVal)) {
        numericCols.push(key);
      } else if (key !== '_id') {
        textCols.push(key);
      }
    }

    // Decision logic
    if (numericCols.length >= 3 && textCols.length >= 1 && rows.length <= 10) {
      return 'radar'; // Multi-dimensional few items = radar
    }
    if (numericCols.length >= 2 && textCols.length >= 1 && rows.length > 10) {
      return 'dashboard'; // Rich data = dashboard
    }
    if (numericCols.length >= 1 && textCols.length >= 1) {
      if (rows.length <= 6) return 'pie';   // Few categories = pie
      if (rows.length <= 30) return 'bar';  // Moderate = bar
      return 'line';                         // Many = line (trend)
    }
    if (numericCols.length >= 2) {
      return 'line';
    }
    if (textCols.length >= 3) {
      return 'table';
    }
    return 'bar';
  }

  // ==========================================
  // HTML Generation
  // ==========================================

  /**
   * Generate a complete HTML page with Chart.js visualizations.
   * @param {Object} data - Parsed data from document or bitable
   * @param {Object} opts  - { template, title, theme }
   * @returns {string} HTML content
   */
  generateHTML(data, opts) {
    opts = opts || {};
    var template = opts.template || this.autoSelectTemplate(data);
    var title = opts.title || data.title || data.tableName || '数据可视化报告';
    var theme = opts.theme || 'modern';

    var chartsJS = '';
    var chartScripts = '';

    if (template === 'dashboard') {
      var dashboardResult = this._buildDashboard(data);
      chartsJS = dashboardResult.html;
      chartScripts = dashboardResult.scripts;
    } else if (template === 'table') {
      chartsJS = this._buildTable(data);
    } else {
      var singleResult = this._buildChart(data, template);
      chartsJS = singleResult.html;
      chartScripts = singleResult.scripts;
    }

    return this._wrapHTML(title, chartsJS, chartScripts, theme, template);
  }

  _wrapHTML(title, chartsHTML, chartScripts, theme, template) {
    var themes = {
      modern: {
        bg: '#0f172a', cardBg: '#1e293b', text: '#e2e8f0', textSecondary: '#94a3b8',
        accent: '#38bdf8', accent2: '#a78bfa', accent3: '#34d399', border: '#334155',
        font: "'PingFang SC', 'Microsoft YaHei', sans-serif"
      },
      light: {
        bg: '#f8fafc', cardBg: '#ffffff', text: '#1e293b', textSecondary: '#64748b',
        accent: '#2563eb', accent2: '#7c3aed', accent3: '#059669', border: '#e2e8f0',
        font: "'PingFang SC', 'Microsoft YaHei', sans-serif"
      }
    };
    var t = themes[theme] || themes.modern;

    return '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n' +
      '<meta charset="UTF-8">\n' +
      '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n' +
      '<title>' + this._esc(title) + '</title>\n' +
      '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>\n' +
      '<style>\n' +
      '* { margin:0; padding:0; box-sizing:border-box; }\n' +
      'body { background:' + t.bg + '; color:' + t.text + '; font-family:' + t.font + '; min-height:100vh; padding:20px; }\n' +
      '.container { max-width:1400px; margin:0 auto; }\n' +
      '.header { text-align:center; padding:40px 20px 20px; }\n' +
      '.header h1 { font-size:2em; font-weight:700; background:linear-gradient(135deg,' + t.accent + ',' + t.accent2 + '); -webkit-background-clip:text; -webkit-text-fill-color:transparent; }\n' +
      '.header .meta { color:' + t.textSecondary + '; margin-top:8px; font-size:0.9em; }\n' +
      '.card { background:' + t.cardBg + '; border-radius:16px; padding:24px; margin-bottom:20px; border:1px solid ' + t.border + '; }\n' +
      '.card h3 { margin-bottom:16px; color:' + t.text + '; font-size:1.1em; }\n' +
      '.chart-wrap { position:relative; width:100%; max-height:500px; }\n' +
      '.chart-wrap canvas { width:100% !important; }\n' +
      '.grid-2 { display:grid; grid-template-columns:repeat(2,1fr); gap:20px; }\n' +
      '.grid-3 { display:grid; grid-template-columns:repeat(3,1fr); gap:20px; }\n' +
      '.stat-card { text-align:center; padding:20px; }\n' +
      '.stat-card .value { font-size:2em; font-weight:700; color:' + t.accent + '; }\n' +
      '.stat-card .label { color:' + t.textSecondary + '; margin-top:4px; font-size:0.85em; }\n' +
      'table { width:100%; border-collapse:collapse; }\n' +
      'th, td { padding:12px 16px; text-align:left; border-bottom:1px solid ' + t.border + '; }\n' +
      'th { color:' + t.textSecondary + '; font-weight:600; font-size:0.85em; text-transform:uppercase; }\n' +
      'tr:hover { background:rgba(255,255,255,0.03); }\n' +
      '.tag { display:inline-block; padding:2px 10px; border-radius:12px; font-size:0.8em; }\n' +
      '.tag-up { background:rgba(52,211,153,0.15); color:#34d399; }\n' +
      '.tag-down { background:rgba(248,113,113,0.15); color:#f87171; }\n' +
      '@media (max-width:768px) { .grid-2,.grid-3 { grid-template-columns:1fr; } }\n' +
      '</style>\n</head>\n<body>\n' +
      '<div class="container">\n' +
      '<div class="header"><h1>' + this._esc(title) + '</h1>\n' +
      '<div class="meta">由 Codex 自动生成 | 模板: ' + (FeishuVisualizer.TEMPLATES[template] ? FeishuVisualizer.TEMPLATES[template].name : template) + ' | ' + new Date().toLocaleDateString('zh-CN') + '</div></div>\n' +
      chartsHTML + '\n</div>\n' +
      '<script>\n' + chartScripts + '\n</script>\n</body>\n</html>';
  }

  _esc(str) {
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ==========================================
  // Chart builders
  // ==========================================

  _buildChart(data, template) {
    var config = this._extractChartData(data);
    if (!config) {
      return { html: '<div class="card"><p>未能从数据中提取可用的图表数据。</p></div>', scripts: '' };
    }

    var chartId = 'mainChart';
    var chartType = template === 'auto' ? 'bar' : template;

    var html = '<div class="card"><div class="chart-wrap"><canvas id="' + chartId + '"></canvas></div></div>\n';

    // Stats summary cards
    if (config.stats) {
      html += '<div class="grid-3">\n';
      var stats = config.stats;
      var statItems = [
        { label: '数据行数', value: stats.count || stats.rowCount || 0 },
        { label: '最大值', value: stats.max !== undefined ? stats.max.toLocaleString() : '-' },
        { label: '平均值', value: stats.avg !== undefined ? stats.avg.toLocaleString() : '-' }
      ];
      for (var s = 0; s < statItems.length; s++) {
        html += '<div class="card stat-card"><div class="value">' + statItems[s].value + '</div><div class="label">' + statItems[s].label + '</div></div>\n';
      }
      html += '</div>\n';
    }

    // Data table
    if (config.rows && config.rows.length <= 50) {
      html += this._buildDataTable(config);
    }

    var script = this._chartScript(chartId, chartType, config);

    return { html: html, scripts: script };
  }

  _buildDashboard(data) {
    var html = '';
    var scripts = '';
    var chartIdx = 0;

    // Stats overview
    if (data.metrics && data.metrics.length > 0) {
      html += '<div class="grid-3">\n';
      for (var m = 0; m < Math.min(data.metrics.length, 6); m++) {
        var metric = data.metrics[m];
        html += '<div class="card stat-card"><div class="value">' + metric.value.toLocaleString() + '</div><div class="label">' + metric.key + '</div></div>\n';
      }
      html += '</div>\n';
    }

    // Charts from bitable data
    var rows = data.rows || [];
    if (data.tables && data.tables.length > 0) {
      rows = data.tables[0].rows || [];
    }

    if (rows.length > 0) {
      var rowConfig = this._extractChartData({ rows: rows });
      if (rowConfig) {
        // Bar chart
        html += '<div class="grid-2">\n';
        html += '<div class="card"><h3>数据分布</h3><div class="chart-wrap"><canvas id="chart' + chartIdx + '"></canvas></div></div>\n';
        scripts += this._chartScript('chart' + chartIdx, 'bar', rowConfig);
        chartIdx++;

        // Pie chart
        if (rowConfig.labels && rowConfig.labels.length <= 10) {
          html += '<div class="card"><h3>占比分析</h3><div class="chart-wrap"><canvas id="chart' + chartIdx + '"></canvas></div></div>\n';
          scripts += this._chartScript('chart' + chartIdx, 'doughnut', rowConfig);
          chartIdx++;
        }

        html += '</div>\n'; // close grid-2
      }
    }

    // Data table
    if (rows.length > 0) {
      html += this._buildDataTable(this._extractChartData({ rows: rows }) || { rows: rows });
    }

    return { html: html, scripts: scripts };
  }

  _buildTable(data) {
    var config = this._extractChartData(data);
    if (!config || !config.rows) {
      return '<div class="card"><p>无可用表格数据。</p></div>';
    }
    return this._buildDataTable(config);
  }

  _buildDataTable(config) {
    if (!config.rows || config.rows.length === 0) return '';
    var keys = Object.keys(config.rows[0]).filter(function(k) { return k !== '_id'; });
    if (keys.length === 0) return '';

    var html = '<div class="card"><h3>数据明细 (' + config.rows.length + ' 行)</h3>\n';
    html += '<div style="overflow-x:auto;"><table><thead><tr>\n';
    for (var h = 0; h < keys.length; h++) {
      html += '<th>' + this._esc(keys[h]) + '</th>\n';
    }
    html += '</tr></thead><tbody>\n';
    var displayRows = config.rows.slice(0, 50);
    for (var r = 0; r < displayRows.length; r++) {
      html += '<tr>\n';
      for (var c = 0; c < keys.length; c++) {
        var cellVal = displayRows[r][keys[c]];
        html += '<td>' + this._esc(String(cellVal !== undefined ? cellVal : '')) + '</td>\n';
      }
      html += '</tr>\n';
    }
    if (config.rows.length > 50) {
      html += '<tr><td colspan="' + keys.length + '" style="text-align:center;color:#94a3b8;">... 还有 ' + (config.rows.length - 50) + ' 行数据未显示</td></tr>\n';
    }
    html += '</tbody></table></div></div>\n';
    return html;
  }

  _extractChartData(data) {
    var rows = data.rows || [];
    if (data.tables && data.tables.length > 0) {
      rows = data.tables[0].rows || [];
    }
    if (rows.length === 0) return null;

    var keys = Object.keys(rows[0]).filter(function(k) { return k !== '_id'; });
    if (keys.length < 2) return { rows: rows };

    // Find best label column (text) and value column (numeric)
    var labelCol = keys[0];
    var valueCols = [];

    for (var i = 0; i < keys.length; i++) {
      var sampleVal = rows[0][keys[i]];
      var numVal = (typeof sampleVal === 'string') ? parseFloat(String(sampleVal).replace(/,/g, '')) : sampleVal;
      if (typeof numVal === 'number' && !isNaN(numVal) && isFinite(numVal)) {
        valueCols.push(keys[i]);
      } else {
        labelCol = keys[i]; // Last text column = label
      }
    }
    if (valueCols.length === 0) return { rows: rows };

    var labels = rows.map(function(r) { return String(r[labelCol] || ''); });
    var datasets = [];
    var colors = ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#fb923c', '#94a3b8', '#2dd4bf'];

    for (var v = 0; v < valueCols.length; v++) {
      var vCol = valueCols[v];
      var vals = rows.map(function(r) {
        var raw = r[vCol];
        if (raw === undefined || raw === null || raw === '') return null;
        var cleaned = typeof raw === 'string' ? raw.replace(/,/g, '') : raw;
        var n = typeof cleaned === 'number' ? cleaned : parseFloat(cleaned);
        return isNaN(n) ? null : n;
      });

      datasets.push({
        label: vCol,
        data: vals,
        backgroundColor: valueCols.length === 1
          ? vals.map(function(_, i) { return colors[i % colors.length] + '99'; })
          : colors[v % colors.length] + '99',
        borderColor: valueCols.length === 1
          ? vals.map(function(_, i) { return colors[i % colors.length]; })
          : colors[v % colors.length],
        borderWidth: 2,
        borderRadius: 6
      });
    }

    // Compute stats for the first numeric column
    var numericVals = [];
    for (var ri = 0; ri < rows.length; ri++) {
      var rawV = rows[ri][valueCols[0]];
      if (rawV !== undefined && rawV !== null && rawV !== '') {
        var cleanedV = typeof rawV === 'string' ? rawV.replace(/,/g, '') : rawV;
        var nv = typeof cleanedV === 'number' ? cleanedV : parseFloat(cleanedV);
        if (!isNaN(nv)) numericVals.push(nv);
      }
    }
    numericVals.sort(function(a, b) { return a - b; });

    var stats = null;
    if (numericVals.length > 0) {
      var sumV = numericVals.reduce(function(a, b) { return a + b; }, 0);
      stats = {
        count: numericVals.length,
        sum: sumV,
        avg: Math.round(sumV / numericVals.length * 100) / 100,
        min: numericVals[0],
        max: numericVals[numericVals.length - 1],
        rowCount: rows.length
      };
    }

    return { labels: labels, datasets: datasets, rows: rows, stats: stats };
  }

  _chartScript(chartId, chartType, config) {
    return 'new Chart(document.getElementById(\'' + chartId + '\'), {\n' +
      '  type: \'' + chartType + '\',\n' +
      '  data: {\n' +
      '    labels: ' + JSON.stringify(config.labels || []) + ',\n' +
      '    datasets: ' + JSON.stringify(config.datasets || []) + '\n' +
      '  },\n' +
      '  options: {\n' +
      '    responsive: true,\n' +
      '    maintainAspectRatio: false,\n' +
      '    plugins: {\n' +
      '      legend: { labels: { color: \'#94a3b8\', font: { size: 12 } } },\n' +
      '      tooltip: { backgroundColor: \'rgba(30,41,59,0.95)\', titleColor: \'#e2e8f0\', bodyColor: \'#cbd5e1\', borderColor: \'#334155\', borderWidth: 1 }\n' +
      '    },\n' +
      '    scales: chartType !== \'pie\' && chartType !== \'doughnut\' ? {\n' +
      '      x: { ticks: { color: \'#64748b\', maxRotation: 45 }, grid: { color: \'rgba(51,65,85,0.3)\' } },\n' +
      '      y: { ticks: { color: \'#64748b\' }, grid: { color: \'rgba(51,65,85,0.3)\' }, beginAtZero: true }\n' +
      '    } : {}\n' +
      '  }\n' +
      '});\n';
  }

  // ==========================================
  // High-level API
  // ==========================================

  /**
   * Visualize a Feishu document by ID.
   * Generates HTML and returns the file path.
   */
  async visualizeDocument(docId, opts) {
    opts = opts || {};
    var text = await this.api.getDocText(docId);
    var meta = await this.api.getDocContent(docId);

    var parsed = this.parseDocText(text);
    parsed.title = meta.document.title || parsed.title;
    parsed._type = 'document';

    var template = opts.template || this.autoSelectTemplate(parsed);
    var html = this.generateHTML(parsed, {
      template: template,
      title: parsed.title,
      theme: opts.theme || 'modern'
    });

    return this._saveAndOpen(html, parsed.title, opts);
  }

  /**
   * Visualize a Feishu bitable.
   */
  async visualizeBitable(appToken, tableId, opts) {
    opts = opts || {};
    var data = await this.api.getBitableData(appToken, tableId);
    data._type = 'bitable';

    var template = opts.template || this.autoSelectTemplate(data);
    var html = this.generateHTML(data, {
      template: template,
      title: data.tableName,
      theme: opts.theme || 'modern'
    });

    return this._saveAndOpen(html, data.tableName, opts);
  }

  async _saveAndOpen(html, title, opts) {
    var path = await import('path');
    var os = await import('os');
    var fs = await import('fs/promises');

    var safeName = (title || 'report').replace(/[<>:"/\\|?*]/g, '_').substring(0, 50);
    var outDir = path.join(os.homedir(), '.codex', 'reports');
    await fs.mkdir(outDir, { recursive: true });

    var timestamp = new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19);
    var filename = safeName + '_' + timestamp + '.html';
    var filePath = path.join(outDir, filename);

    await fs.writeFile(filePath, html, 'utf-8');

    // Open in Edge if available, otherwise just return path
    try {
      var { execSync } = await import('child_process');
      execSync('start "" "' + filePath + '"', { timeout: 3000 });
    } catch (e) {
      // Non-blocking - file is still saved
    }

    return {
      path: filePath,
      title: title,
      url: 'file:///' + filePath.replace(/\\/g, '/'),
      template: opts.template || 'auto',
      size: html.length
    };
  }

  /**
   * List available templates.
   */
  listTemplates() {
    var templates = FeishuVisualizer.TEMPLATES;
    var list = [];
    for (var key in templates) {
      list.push({ id: key, name: templates[key].name, bestFor: templates[key].bestFor });
    }
    return list;
  }
};

export { FeishuVisualizer };

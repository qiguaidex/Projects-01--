/**
 * Feishu Open API Module v2
 * ==========================
 * Controls Feishu cloud documents, bitables, and files via Open API.
 */

var FeishuClient = class {
  constructor(opts = {}) {
    this.appId     = opts.appId;
    this.appSecret = opts.appSecret;
    this.baseUrl   = opts.baseUrl || 'https://open.feishu.cn/open-apis';
    this.token     = null;
    this.tokenExpiry = 0;
    this.userAccessToken  = opts.userAccessToken || null;
    this.userRefreshToken = opts.userRefreshToken || null;
    this.refreshExpiry    = opts.refreshExpiry || 0;
  }

  // ==========================================
  // Authentication
  // ==========================================

  async auth() {
    if (this.token && Date.now() < this.tokenExpiry - 60000) {
      return this.token;
    }
    var resp = await fetch(this.baseUrl + '/auth/v3/tenant_access_token/internal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app_id: this.appId,
        app_secret: this.appSecret
      })
    });
    if (!resp.ok) {
      throw new Error('Feishu auth HTTP ' + resp.status + ': ' + resp.statusText);
    }
    var data = await resp.json();
    if (data.code !== 0) {
      throw new Error('Feishu auth failed: ' + data.msg + ' (code ' + data.code + ')');
    }
    this.token = data.tenant_access_token;
    this.tokenExpiry = Date.now() + (data.expire || 7200) * 1000;
    return this.token;
  }

  async _request(method, path, opts) {
    opts = opts || {};
    await this.auth();
    var url = this.baseUrl + path;
    if (opts.query) {
      var qs = Object.entries(opts.query)
        .filter(function(e) { return e[1] !== undefined && e[1] !== null; })
        .map(function(e) { return encodeURIComponent(e[0]) + '=' + encodeURIComponent(e[1]); })
        .join('&');
      if (qs) url += '?' + qs;
    }
    var resp = await fetch(url, {
      method: method,
      headers: Object.assign({
        'Authorization': 'Bearer ' + this.token,
        'Content-Type': 'application/json; charset=utf-8'
      }, opts.headers || {}),
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    if (!resp.ok) {
      var errBody = '';
      try { errBody = await resp.text(); } catch (e) {}
      throw new Error('Feishu HTTP ' + resp.status + ' [' + method + ' ' + path + ']: ' + errBody.substring(0, 200));
    }
    var result = await resp.json();
    if (result.code !== 0) {
      throw new Error('Feishu API error [' + method + ' ' + path + ']: ' + result.msg + ' (code ' + result.code + ')');
    }
    return result.data;
  }

  _get(path, query)  { return this._request('GET', path, { query: query }); }
  _post(path, body, query) { return this._request('POST', path, { body: body, query: query }); }
  _patch(path, body, query) { return this._request('PATCH', path, { body: body, query: query }); }
  _put(path, body, query) { return this._request('PUT', path, { body: body, query: query }); }
  _delete(path, query) { return this._request('DELETE', path, { query: query }); }

  // ==========================================
  // Drive / File operations
  // ==========================================

  async listFiles(opts) {
    opts = opts || {};
    var query = { page_size: opts.pageSize || 50 };
    if (opts.pageToken) query.page_token = opts.pageToken;
    if (opts.folderToken) query.folder_token = opts.folderToken;
    if (opts.type) query.type = opts.type;
    return this._get('/drive/v1/files', query);
  }

  async searchFiles(keyword, opts) {
    opts = opts || {};
    return this._get('/drive/v1/files', Object.assign({
      search_key: keyword,
      page_size: opts.pageSize || 20
    }, opts));
  }

  async getFileInfo(fileToken) {
    return this._get('/drive/v1/files/' + fileToken);
  }

  // ==========================================
  // Document (Docx) operations
  // ==========================================

  async createDoc(title, opts) {
    opts = opts || {};
    return this._post('/docx/v1/documents', {
      title: title,
      folder_token: opts.folderToken
    });
  }

  async createDocWithPermission(title, opts) {
    opts = opts || {};
    var doc = await this.createDoc(title, opts);
    var docId = doc.document?.document_id;
    if (!docId) throw new Error('Document creation failed: no document_id returned');
    var ownerOpenId = opts.ownerOpenId || (globalThis.feishuConfig?.ownerOpenId);
    if (ownerOpenId) {
      await this.grantDocPermission(docId, ownerOpenId, 'full_access');
      await this.transferDocOwnership(docId, ownerOpenId);
    }
    return doc;
  }

  async grantDocPermission(docToken, memberId, perm) {
    return this._post('/drive/v1/permissions/' + docToken + '/members?type=docx', {
      member_type: 'openid',
      member_id: memberId,
      perm: perm || 'full_access'
    });
  }

  async transferDocOwnership(docToken, memberId) {
    return this._post('/drive/v1/permissions/' + docToken + '/members/transfer_owner?type=docx', {
      member_type: 'openid',
      member_id: memberId
    });
  }

  async getDocContent(docId) {
    return this._get('/docx/v1/documents/' + docId);
  }

  async getDocBlocks(docId, opts) {
    opts = opts || {};
    return this._get('/docx/v1/documents/' + docId + '/blocks', {
      page_size: opts.pageSize || 500,
      page_token: opts.pageToken,
      document_revision_id: opts.revisionId
    });
  }

  async getDocText(docId) {
    var texts = [];
    var pageToken = undefined;
    var maxPages = 50;
    var pages = 0;
    do {
      if (++pages > maxPages) {
        texts.push('[WARNING: Document exceeds ' + maxPages + ' pages, content truncated]');
        break;
      }
      var blocks = await this.getDocBlocks(docId, { pageSize: 500, pageToken: pageToken });
      var items = blocks.items || [];
      for (var i = 0; i < items.length; i++) {
        var block = items[i];
        if (block.text) {
          var elements = block.text.elements || [];
          var line = '';
          for (var j = 0; j < elements.length; j++) {
            if (elements[j].text_run) line += elements[j].text_run.content;
          }
          if (line) texts.push(line);
        }
      }
      pageToken = blocks.has_more ? blocks.page_token : undefined;
    } while (pageToken);
    return texts.join('\n');
  }

  // ==========================================
  // Image operations (SCREENSHOT ONLY — Playwright screenshots exclusively)
  // ==========================================

  // Validate buffer is a PNG from Playwright screenshot
  _validateScreenshot(buf) {
    if (!buf || buf.length < 8) throw new Error('Invalid image buffer (too small)');
    // PNG magic bytes: 137 80 78 71 13 10 26 10
    if (buf[0] !== 137 || buf[1] !== 80 || buf[2] !== 78 || buf[3] !== 71) {
      throw new Error('Image buffer is not a valid PNG screenshot');
    }
  }

  // Fill an EXISTING image placeholder block (block_type:27) with a Playwright screenshot.
  // The screenshot MUST come from Playwright page.screenshot({ type: "png" }).
  // blockId must be an existing block_type:27 placeholder already in the document.
  async fillImageBlock(docId, blockId, imageBuffer, fileName) {
    this._validateScreenshot(imageBuffer);
    fileName = fileName || 'image.png';
    var CRLF = String.fromCharCode(13) + String.fromCharCode(10);
    var boundary = '----FormBoundary' + Math.random().toString(36).substring(2);
    var parts = [
      '--' + boundary,
      'Content-Disposition: form-data; name="file_name"' + CRLF + CRLF + fileName,
      '--' + boundary,
      'Content-Disposition: form-data; name="parent_type"' + CRLF + CRLF + 'docx_image',
      '--' + boundary,
      'Content-Disposition: form-data; name="parent_node"' + CRLF + CRLF + blockId,
      '--' + boundary,
      'Content-Disposition: form-data; name="size"' + CRLF + CRLF + imageBuffer.length,
      '--' + boundary,
      'Content-Disposition: form-data; name="file"; filename="' + fileName + '"' + CRLF + 'Content-Type: image/png' + CRLF
    ];
    var headerBytes = Buffer.from(parts.join(CRLF) + CRLF, 'utf-8');
    var footerBytes = Buffer.from(CRLF + '--' + boundary + '--' + CRLF, 'utf-8');
    var body = Buffer.concat([headerBytes, imageBuffer, footerBytes]);
    
    await this.auth();
    var uploadResp = await fetch(this.baseUrl + '/drive/v1/medias/upload_all', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + this.token,
        'Content-Type': 'multipart/form-data; boundary=' + boundary
      },
      body: body
    });
    var uploadResult = await uploadResp.json();
    if (uploadResult.code !== 0) {
      throw new Error('Image upload failed: ' + uploadResult.msg + ' (code ' + uploadResult.code + ')');
    }
    var fileToken = uploadResult.data.file_token;
    
    await this._patch('/docx/v1/documents/' + docId + '/blocks/' + blockId, {
      replace_image: { token: fileToken }
    });
    
    return { block_id: blockId, image_token: fileToken };
  }

  // Append a NEW image block at the END of the document using a Playwright screenshot.
  // For interleaved images (correct position), use fillImageBlock() instead.
  // The screenshot MUST come from Playwright page.screenshot({ type: "png" }).
  async uploadDocImage(docId, imageBuffer, fileName) {
    this._validateScreenshot(imageBuffer);
    fileName = fileName || 'image.png';
    var childrenResult = await this._post('/docx/v1/documents/' + docId + '/blocks/' + docId + '/children', {
      children: [{ block_type: 27, image: { image_token: '' } }]
    });
    var blockId = childrenResult.children[0].block_id;
    var CRLF = String.fromCharCode(13) + String.fromCharCode(10);
    var boundary = '----FormBoundary' + Math.random().toString(36).substring(2);
    var parts = [
      '--' + boundary,
      'Content-Disposition: form-data; name="file_name"' + CRLF + CRLF + fileName,
      '--' + boundary,
      'Content-Disposition: form-data; name="parent_type"' + CRLF + CRLF + 'docx_image',
      '--' + boundary,
      'Content-Disposition: form-data; name="parent_node"' + CRLF + CRLF + blockId,
      '--' + boundary,
      'Content-Disposition: form-data; name="size"' + CRLF + CRLF + imageBuffer.length,
      '--' + boundary,
      'Content-Disposition: form-data; name="file"; filename="' + fileName + '"' + CRLF + 'Content-Type: image/png' + CRLF
    ];
    var headerBytes = Buffer.from(parts.join(CRLF) + CRLF, 'utf-8');
    var footerBytes = Buffer.from(CRLF + '--' + boundary + '--' + CRLF, 'utf-8');
    var body = Buffer.concat([headerBytes, imageBuffer, footerBytes]);
    await this.auth();
    var uploadResp = await fetch(this.baseUrl + '/drive/v1/medias/upload_all', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + this.token,
        'Content-Type': 'multipart/form-data; boundary=' + boundary
      },
      body: body
    });
    var uploadResult = await uploadResp.json();
    if (uploadResult.code !== 0) {
      throw new Error('Image upload failed: ' + uploadResult.msg + ' (code ' + uploadResult.code + ')');
    }
    var fileToken = uploadResult.data.file_token;
    await this._patch('/docx/v1/documents/' + docId + '/blocks/' + blockId, {
      replace_image: { token: fileToken }
    });
    return { block_id: blockId, image_token: fileToken };
  }

  // ==========================================
  // Bitable operations
  // ==========================================

  async listBitableTables(appToken) {
    return this._get('/bitable/v1/apps/' + appToken + '/tables', { page_size: 100 });
  }

  async getBitableTable(appToken, tableId) {
    return this._get('/bitable/v1/apps/' + appToken + '/tables/' + tableId);
  }

  async listBitableRecords(appToken, tableId, opts) {
    opts = opts || {};
    return this._get('/bitable/v1/apps/' + appToken + '/tables/' + tableId + '/records', {
      page_size: opts.pageSize || 500,
      page_token: opts.pageToken,
      view_id: opts.viewId,
      filter: opts.filter,
      sort: opts.sort,
      field_names: opts.fieldNames,
      automatic_field_names: opts.automaticFieldNames
    });
  }

  async fetchAllBitableRecords(appToken, tableId, opts) {
    opts = opts || {};
    var allRecords = [];
    var pageToken = undefined;
    var pageSize = opts.pageSize || 500;
    var maxPages = 200;
    var pages = 0;
    var lastToken = undefined;
    do {
      if (++pages > maxPages) {
        throw new Error('Bitable fetch exceeded max pages (' + maxPages + ')');
      }
      var result = await this.listBitableRecords(appToken, tableId, {
        page_size: pageSize, page_token: pageToken,
        view_id: opts.viewId, filter: opts.filter, sort: opts.sort
      });
      var items = result.items || [];
      for (var i = 0; i < items.length; i++) { allRecords.push(items[i]); }
      if (result.has_more && result.page_token === lastToken) {
        throw new Error('Bitable pagination stuck (page_token unchanged)');
      }
      lastToken = pageToken;
      pageToken = result.has_more ? result.page_token : undefined;
    } while (pageToken);
    return allRecords;
  }

  parseBitableRows(records) {
    return records.map(function(r) {
      var row = { _id: r.record_id };
      var fields = r.fields || {};
      for (var key in fields) {
        var val = fields[key];
        if (Array.isArray(val)) {
          if (val.length > 0 && typeof val[0] === 'object' && val[0].text)
            row[key] = val.map(function(v) { return v.text; }).join(', ');
          else if (val.length > 0 && typeof val[0] === 'object' && val[0].name)
            row[key] = val.map(function(v) { return v.name; }).join(', ');
          else if (val.length > 0 && typeof val[0] === 'object' && val[0].link)
            row[key] = val.map(function(v) { return v.link; }).join(', ');
          else
            row[key] = val.join(', ');
        } else if (typeof val === 'object' && val !== null) {
          row[key] = val.text || val.name || val.link || val.email || JSON.stringify(val);
        } else {
          row[key] = val;
        }
      }
      return row;
    });
  }

  async getBitableData(appToken, tableId, opts) {
    opts = opts || {};
    var records = await this.fetchAllBitableRecords(appToken, tableId, opts);
    var table = await this.getBitableTable(appToken, tableId);
    return {
      tableName: table.name, tableId: tableId,
      fields: table.fields || [], rowCount: records.length,
      rows: this.parseBitableRows(records), rawRecords: records
    };
  }

  async createBitableRecords(appToken, tableId, records) {
    return this._post('/bitable/v1/apps/' + appToken + '/tables/' + tableId + '/records', { records: records });
  }

  async updateBitableRecord(appToken, tableId, recordId, fields) {
    return this._put('/bitable/v1/apps/' + appToken + '/tables/' + tableId + '/records/' + recordId, { fields: fields });
  }

  async deleteBitableRecords(appToken, tableId, recordIds) {
    return this._post('/bitable/v1/apps/' + appToken + '/tables/' + tableId + '/records/batch_delete', { records: recordIds });
  }

  // ==========================================
  // Spreadsheet (Sheet) operations
  // ==========================================

  async getSheetMeta(spreadsheetToken) {
    return this._get('/sheets/v3/spreadsheets/' + spreadsheetToken);
  }

  async readSheetRange(spreadsheetToken, sheetId, range) {
    return this._get('/sheets/v3/spreadsheets/' + spreadsheetToken + '/sheets/' + sheetId + '/values/' + range, {
      value_render_option: 'ToString',
      date_time_render_option: 'FormattedString'
    });
  }

  // ==========================================
  // Utilities
  // ==========================================

  analyzeData(rows, columns) {
    var numericCols = [];
    var textCols = [];
    var sample = rows[0] || {};
    for (var key in sample) {
      if (key === '_id') continue;
      var val = sample[key];
      var numVal = (typeof val === 'string') ? parseFloat(String(val).replace(/,/g, '')) : val;
      if (typeof numVal === 'number' && !isNaN(numVal) && isFinite(numVal))
        numericCols.push(key);
      else
        textCols.push(key);
    }
    if (columns && columns.length > 0) numericCols = columns;
    var analysis = { rowCount: rows.length, columns: { numeric: numericCols, text: textCols }, stats: {}, valueCounts: {} };
    for (var c = 0; c < numericCols.length; c++) {
      var col = numericCols[c];
      var vals = [];
      for (var r = 0; r < rows.length; r++) {
        var v = rows[r][col];
        if (v !== undefined && v !== null && v !== '') {
          var cleaned = typeof v === 'string' ? v.replace(/,/g, '') : v;
          var n = typeof cleaned === 'number' ? cleaned : parseFloat(cleaned);
          if (!isNaN(n)) vals.push(n);
        }
      }
      if (vals.length > 0) {
        vals.sort(function(a, b) { return a - b; });
        var sum = vals.reduce(function(a, b) { return a + b; }, 0);
        analysis.stats[col] = {
          count: vals.length, sum: Math.round(sum * 100) / 100,
          avg: Math.round(sum / vals.length * 100) / 100,
          min: vals[0], max: vals[vals.length - 1],
          median: vals.length % 2 === 0
            ? Math.round(((vals[vals.length / 2 - 1] + vals[vals.length / 2]) / 2) * 100) / 100
            : vals[Math.floor(vals.length / 2)]
        };
      }
    }
    for (var tc = 0; tc < textCols.length; tc++) {
      var tcol = textCols[tc];
      var counts = {};
      for (var tr = 0; tr < rows.length; tr++) {
        var tv = String(rows[tr][tcol] || '');
        counts[tv] = (counts[tv] || 0) + 1;
      }
      analysis.valueCounts[tcol] = counts;
    }
    return analysis;
  }
};

export { FeishuClient };

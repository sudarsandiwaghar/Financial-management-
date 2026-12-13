const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');

const projectDirectory = __dirname;
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';
const DB_PATH = process.env.KTPL_LOCAL_DB_PATH || path.join(os.tmpdir(), 'ktpl-local-backend-state.json');

const GS_LOAD_ORDER = [
  'Config.gs',
  'BrandAssets.gs',
  'Authorization.gs',
  'SecurityAudit.gs',
  'Auth.gs',
  'WorkbookRepository.gs',
  'Filters.gs',
  'MouldWorkbookSeed.gs',
  'MouldCosting.gs',
  'ProjectCosting.gs',
  'BomReference3283.gs',
  'BomCostingWorkbook.gs',
  'PurchaseSampleFixtures.gs',
  'MsmeSupplierCatalog.gs',
  'PurchaseBills.gs',
  'PurchaseOrders.gs',
  'SalesProjectTracker.gs',
  'FinanceAlerts.gs',
  'Reports.gs',
  'Tests.gs',
  'Api.gs'
];

// ─── Persistent Local State Store ───────────────────────────────────────────

function createEmptyDbState() {
  return {
    scriptProperties: {},
    workbooks: {},
    driveFiles: {},
    sentEmails: []
  };
}

function loadDbState() {
  try {
    if (fs.existsSync(DB_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          scriptProperties: parsed.scriptProperties || {},
          workbooks: parsed.workbooks || {},
          driveFiles: parsed.driveFiles || {},
          sentEmails: Array.isArray(parsed.sentEmails) ? parsed.sentEmails : []
        };
      }
    }
  } catch (err) {
    console.warn('[LocalBackend] Failed to load state file, starting fresh:', err.message);
  }
  return createEmptyDbState();
}

const dbState = loadDbState();
let persistTimer = null;

function persistDbNow() {
  try {
    fs.writeFileSync(DB_PATH, JSON.stringify(dbState), 'utf8');
  } catch (err) {
    console.warn('[LocalBackend] Failed to persist state:', err.message);
  }
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistDbNow();
  }, 50);
}

// ─── Lightweight ZIP & XML Helpers (for .xlsx workbooks & uploads) ─────────

function toSignedByteArray(buf) {
  const arr = new Array(buf.length);
  for (let i = 0; i < buf.length; i += 1) {
    arr[i] = buf[i] > 127 ? buf[i] - 256 : buf[i];
  }
  return arr;
}

function fromByteArray(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes;
  if (typeof bytes === 'string') return Buffer.from(bytes, 'utf8');
  const out = Buffer.alloc(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    const v = bytes[i];
    out[i] = v < 0 ? v + 256 : v;
  }
  return out;
}

function createBlob(data, contentType, name) {
  let buf = Buffer.isBuffer(data) ? data : (Array.isArray(data) ? fromByteArray(data) : Buffer.from(String(data || ''), 'utf8'));
  let blobName = name || 'blob';
  let mime = contentType || 'application/octet-stream';
  const blobObj = {
    getBytes: () => toSignedByteArray(buf),
    setBytes: (next) => { buf = fromByteArray(next); },
    getDataAsString: (charset) => buf.toString((charset && charset.toLowerCase().includes('ascii')) ? 'ascii' : 'utf8'),
    getName: () => blobName,
    setName: (n) => { blobName = String(n || 'blob'); return blobObj; },
    getContentType: () => mime,
    setContentType: (m) => { mime = String(m || mime); return blobObj; },
    copyBlob: () => createBlob(Buffer.from(buf), mime, blobName),
    _getBuffer: () => buf
  };
  return blobObj;
}

function parseZipToBlobs(zipBuf) {
  const blobs = [];
  // Locate End of Central Directory (0x06054b50)
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65557); i -= 1) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: EOCD not found.');
  }
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  const cdCount = zipBuf.readUInt16LE(eocdOffset + 10);

  let ptr = cdOffset;
  for (let idx = 0; idx < cdCount; idx += 1) {
    if (ptr + 46 > zipBuf.length || zipBuf.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = zipBuf.readUInt16LE(ptr + 10);
    const compSize = zipBuf.readUInt32LE(ptr + 20);
    const nameLen = zipBuf.readUInt16LE(ptr + 28);
    const extraLen = zipBuf.readUInt16LE(ptr + 30);
    const commentLen = zipBuf.readUInt16LE(ptr + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(ptr + 42);
    const entryName = zipBuf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
    ptr += 46 + nameLen + extraLen + commentLen;

    if (entryName.endsWith('/')) continue;
    if (zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;
    const lhNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const compressed = zipBuf.subarray(dataStart, dataStart + compSize);
    let rawData;
    if (method === 0) {
      rawData = Buffer.from(compressed);
    } else if (method === 8) {
      rawData = zlib.inflateRawSync(compressed);
    } else {
      continue;
    }
    blobs.push(createBlob(rawData, 'application/octet-stream', entryName));
  }
  return blobs;
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

function parseXmlAttrs(attrText) {
  const attrs = {};
  const rx = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = rx.exec(attrText)) !== null) {
    const fullName = m[1];
    const shortName = fullName.includes(':') ? fullName.split(':').pop() : fullName;
    const val = decodeXmlEntities(m[2] !== undefined ? m[2] : m[3]);
    attrs[fullName] = val;
    if (!(shortName in attrs)) attrs[shortName] = val;
  }
  return attrs;
}

function wrapXmlElement(node) {
  return {
    getName: () => node.shortName,
    getText: () => {
      if (node.text) return node.text;
      let combined = '';
      for (const ch of node.children) {
        combined += wrapXmlElement(ch).getText();
      }
      return combined;
    },
    getValue: () => wrapXmlElement(node).getText(),
    getChildren: (optName) => {
      const list = optName
        ? node.children.filter((c) => c.shortName === optName || c.fullName === optName)
        : node.children;
      return list.map(wrapXmlElement);
    },
    getChild: (name) => {
      const found = node.children.find((c) => c.shortName === name || c.fullName === name);
      return found ? wrapXmlElement(found) : null;
    },
    getChildText: (name) => {
      const found = node.children.find((c) => c.shortName === name || c.fullName === name);
      return found ? wrapXmlElement(found).getText() : '';
    },
    getAttribute: (name) => {
      if (Object.prototype.hasOwnProperty.call(node.attrs, name)) {
        const v = node.attrs[name];
        return { getName: () => name, getValue: () => v };
      }
      return null;
    },
    getAttributes: () => Object.keys(node.attrs).map((k) => ({ getName: () => k, getValue: () => node.attrs[k] }))
  };
}

function parseXmlDom(xmlStr) {
  const cleaned = String(xmlStr || '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_m, c) => decodeXmlEntities(c));

  const root = { fullName: '__root__', shortName: '__root__', attrs: {}, children: [], text: '' };
  const stack = [root];
  const tokenRx = /<(\/)?([^\s>/]+)([^>]*)(\/)?>|([^<]+)/g;
  let m;
  while ((m = tokenRx.exec(cleaned)) !== null) {
    if (m[5] !== undefined) {
      const txt = decodeXmlEntities(m[5]);
      if (stack.length > 1) stack[stack.length - 1].text += txt;
      continue;
    }
    const isClose = Boolean(m[1]);
    const fullName = m[2];
    const shortName = fullName.includes(':') ? fullName.split(':').pop() : fullName;
    const attrPart = m[3] || '';
    const isSelfClose = Boolean(m[4]);

    if (isClose) {
      if (stack.length > 1) stack.pop();
    } else {
      const el = {
        fullName,
        shortName,
        attrs: parseXmlAttrs(attrPart),
        children: [],
        text: ''
      };
      stack[stack.length - 1].children.push(el);
      if (!isSelfClose) stack.push(el);
    }
  }
  const topEl = root.children[0] || root;
  return { getRootElement: () => wrapXmlElement(topEl) };
}

// ─── SpreadsheetApp Emulator ────────────────────────────────────────────────

function colLettersToNumber(letters) {
  let num = 0;
  const s = String(letters || '').toUpperCase();
  for (let i = 0; i < s.length; i += 1) {
    num = num * 26 + (s.charCodeAt(i) - 64);
  }
  return num;
}

function colNumberToLetters(col) {
  let n = col;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s || 'A';
}

function parseA1Notation(a1, maxRows, maxCols) {
  const clean = String(a1 || 'A1').replace(/\$/g, '').trim();
  const parts = clean.split(':');
  const parseCell = (cellStr, isEnd) => {
    const m = /^([A-Za-z]+)?(\d+)?$/.exec(cellStr.trim());
    if (!m) return { row: 1, col: 1 };
    const col = m[1] ? colLettersToNumber(m[1]) : (isEnd ? Math.max(1, maxCols) : 1);
    const row = m[2] ? Number(m[2]) : (isEnd ? Math.max(1, maxRows) : 1);
    return { row, col };
  };
  const start = parseCell(parts[0], false);
  const end = parts[1] ? parseCell(parts[1], true) : start;
  return {
    row: start.row,
    col: start.col,
    numRows: Math.max(1, end.row - start.row + 1),
    numCols: Math.max(1, end.col - start.col + 1)
  };
}

function ensureSheetMatrixSize(sheetData, minRow, minCol) {
  while (sheetData.rows.length < minRow) {
    sheetData.rows.push([]);
  }
  for (let r = 0; r < sheetData.rows.length; r += 1) {
    while (sheetData.rows[r].length < minCol) {
      sheetData.rows[r].push('');
    }
  }
}

function createSheetWrapper(wbData, sheetData) {
  const makeRange = (startRow, startCol, numRows, numCols) => {
    const rangeObj = {
      getValues: () => {
        const out = [];
        for (let r = 0; r < numRows; r += 1) {
          const srcRow = sheetData.rows[startRow - 1 + r] || [];
          const rowOut = [];
          for (let c = 0; c < numCols; c += 1) {
            const v = srcRow[startCol - 1 + c];
            rowOut.push(v === undefined || v === null ? '' : v);
          }
          out.push(rowOut);
        }
        return out;
      },
      setValues: (matrix) => {
        const mRows = matrix.length;
        const mCols = mRows > 0 ? matrix[0].length : numCols;
        ensureSheetMatrixSize(sheetData, startRow - 1 + mRows, startCol - 1 + mCols);
        for (let r = 0; r < mRows; r += 1) {
          for (let c = 0; c < matrix[r].length; c += 1) {
            const val = matrix[r][c];
            sheetData.rows[startRow - 1 + r][startCol - 1 + c] =
              val instanceof Date ? val.toISOString().split('T')[0] : (val === undefined || val === null ? '' : val);
          }
        }
        schedulePersist();
        return rangeObj;
      },
      getValue: () => rangeObj.getValues()[0][0],
      setValue: (val) => rangeObj.setValues([[val]]),
      clearContent: () => {
        for (let r = 0; r < numRows; r += 1) {
          if (!sheetData.rows[startRow - 1 + r]) continue;
          for (let c = 0; c < numCols; c += 1) {
            sheetData.rows[startRow - 1 + r][startCol - 1 + c] = '';
          }
        }
        schedulePersist();
        return rangeObj;
      },
      clear: () => rangeObj.clearContent(),
      getRow: () => startRow,
      getColumn: () => startCol,
      getNumRows: () => numRows,
      getNumColumns: () => numCols,
      getA1Notation: () => {
        const a = colNumberToLetters(startCol) + startRow;
        if (numRows === 1 && numCols === 1) return a;
        return a + ':' + colNumberToLetters(startCol + numCols - 1) + (startRow + numRows - 1);
      },
      setFontWeight: () => rangeObj,
      setFontColor: () => rangeObj,
      setBackground: () => rangeObj,
      setHorizontalAlignment: () => rangeObj,
      setVerticalAlignment: () => rangeObj,
      setNumberFormat: () => rangeObj,
      setWrap: () => rangeObj,
      setDataValidation: () => rangeObj,
      setFontSize: () => rangeObj,
      setBorder: () => rangeObj,
      merge: () => rangeObj,
      setFormula: (f) => rangeObj.setValue(f),
      setFormulas: (m) => rangeObj.setValues(m),
      getFormula: () => '',
      getFormulas: () => rangeObj.getValues().map((r) => r.map(() => '')),
      setNote: () => rangeObj,
      clearNote: () => rangeObj,
      getDataValidation: () => null
    };
    return rangeObj;
  };

  const sheetWrapper = {
    getName: () => sheetData.name,
    setName: (newName) => {
      const oldName = sheetData.name;
      const clean = String(newName || '').trim();
      if (!clean || clean === oldName) return sheetWrapper;
      delete wbData.sheets[oldName];
      sheetData.name = clean;
      wbData.sheets[clean] = sheetData;
      const idx = wbData.sheetOrder.indexOf(oldName);
      if (idx !== -1) wbData.sheetOrder[idx] = clean;
      schedulePersist();
      return sheetWrapper;
    },
    getLastRow: () => {
      for (let r = sheetData.rows.length - 1; r >= 0; r -= 1) {
        if (sheetData.rows[r].some((cell) => cell !== '' && cell !== null && cell !== undefined)) {
          return r + 1;
        }
      }
      return 0;
    },
    getLastColumn: () => {
      let maxC = 0;
      for (let r = 0; r < sheetData.rows.length; r += 1) {
        const row = sheetData.rows[r];
        for (let c = row.length - 1; c >= 0; c -= 1) {
          if (row[c] !== '' && row[c] !== null && row[c] !== undefined) {
            if (c + 1 > maxC) maxC = c + 1;
            break;
          }
        }
      }
      return maxC;
    },
    getMaxRows: () => Math.max(1000, sheetData.rows.length),
    getMaxColumns: () => Math.max(26, sheetWrapper.getLastColumn()),
    getRange: (rowOrA1, col, numRows, numCols) => {
      if (typeof rowOrA1 === 'string') {
        const parsed = parseA1Notation(rowOrA1, sheetWrapper.getLastRow(), sheetWrapper.getLastColumn());
        return makeRange(parsed.row, parsed.col, parsed.numRows, parsed.numCols);
      }
      return makeRange(Number(rowOrA1), Number(col), Number(numRows || 1), Number(numCols || 1));
    },
    getDataRange: () => {
      const lr = Math.max(1, sheetWrapper.getLastRow());
      const lc = Math.max(1, sheetWrapper.getLastColumn());
      return makeRange(1, 1, lr, lc);
    },
    appendRow: (arr) => {
      const nextRow = sheetWrapper.getLastRow() + 1;
      return makeRange(nextRow, 1, 1, arr.length).setValues([arr]);
    },
    deleteRow: (rowIndex) => {
      const idx = Number(rowIndex) - 1;
      if (idx >= 0 && idx < sheetData.rows.length) {
        sheetData.rows.splice(idx, 1);
        schedulePersist();
      }
    },
    insertRowsAfter: () => {},
    clear: () => { sheetData.rows = []; schedulePersist(); return sheetWrapper; },
    clearContents: () => { sheetData.rows = []; schedulePersist(); return sheetWrapper; },
    hideSheet: () => sheetWrapper,
    showSheet: () => sheetWrapper,
    setFrozenRows: (n) => { sheetData.frozenRows = Number(n || 0); schedulePersist(); },
    getFrozenRows: () => Number(sheetData.frozenRows || 0),
    autoResizeColumn: () => {},
    setColumnWidth: () => {},
    setRowHeight: () => {},
    setRowHeights: () => {},
    hideColumns: () => {},
    hideRows: () => {},
    clearConditionalFormatRules: () => {},
    setConditionalFormatRules: () => {},
    getProtections: () => [],
    protect: () => ({
      setDescription: () => {},
      setWarningOnly: () => {},
      getEditors: () => [],
      removeEditors: () => {}
    })
  };
  return sheetWrapper;
}

function createWorkbookWrapper(wbData) {
  const wbWrapper = {
    getId: () => wbData.id,
    getName: () => wbData.name || 'KTPL Manufacturing Workbook',
    getUrl: () => 'http://' + HOST + ':' + PORT + '/__workbook/' + encodeURIComponent(wbData.id),
    getSheets: () => wbData.sheetOrder.map((n) => createSheetWrapper(wbData, wbData.sheets[n])).filter(Boolean),
    getSheetByName: (name) => {
      const s = wbData.sheets[name];
      return s ? createSheetWrapper(wbData, s) : null;
    },
    insertSheet: (name) => {
      const clean = String(name || ('Sheet' + (wbData.sheetOrder.length + 1))).trim();
      if (wbData.sheets[clean]) return createSheetWrapper(wbData, wbData.sheets[clean]);
      const sheetData = { name: clean, frozenRows: 0, rows: [] };
      wbData.sheets[clean] = sheetData;
      wbData.sheetOrder.push(clean);
      schedulePersist();
      return createSheetWrapper(wbData, sheetData);
    },
    deleteSheet: (sheetWrapper) => {
      const n = typeof sheetWrapper === 'string' ? sheetWrapper : sheetWrapper.getName();
      delete wbData.sheets[n];
      wbData.sheetOrder = wbData.sheetOrder.filter((x) => x !== n);
      schedulePersist();
    },
    setActiveSheet: () => {},
    moveActiveSheet: () => {}
  };
  return wbWrapper;
}

// ─── GAS Runtime Context Setup ──────────────────────────────────────────────

const scriptCache = new Map();

function createGasContext() {
  const ctx = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    Logger: {
      log: (...args) => {
        if (process.env.KTPL_GAS_LOGS === '1') console.log('[GAS]', ...args);
      }
    },
    MimeType: {
      GOOGLE_DOCS: 'application/vnd.google-apps.document',
      GOOGLE_SHEETS: 'application/vnd.google-apps.spreadsheet',
      PDF: 'application/pdf',
      CSV: 'text/csv',
      MICROSOFT_EXCEL: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (Object.prototype.hasOwnProperty.call(dbState.scriptProperties, k) ? dbState.scriptProperties[k] : null),
        setProperty: (k, v) => { dbState.scriptProperties[String(k)] = String(v); schedulePersist(); },
        deleteProperty: (k) => { delete dbState.scriptProperties[String(k)]; schedulePersist(); },
        getProperties: () => ({ ...dbState.scriptProperties }),
        setProperties: (obj) => {
          for (const k of Object.keys(obj || {})) dbState.scriptProperties[k] = String(obj[k]);
          schedulePersist();
        }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => {
          const entry = scriptCache.get(String(k));
          if (!entry) return null;
          if (entry.expiresAt && Date.now() > entry.expiresAt) {
            scriptCache.delete(String(k));
            return null;
          }
          return entry.value;
        },
        put: (k, v, ttlSec) => {
          const sec = Number(ttlSec || 600);
          scriptCache.set(String(k), { value: String(v), expiresAt: Date.now() + sec * 1000 });
        },
        remove: (k) => scriptCache.delete(String(k)),
        removeAll: (keys) => (keys || []).forEach((k) => scriptCache.delete(String(k)))
      })
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {},
        tryLock: () => true,
        hasLock: () => true,
        releaseLock: () => {}
      })
    },
    Session: {
      getActiveUser: () => ({ getEmail: () => '' }),
      getEffectiveUser: () => ({ getEmail: () => 'local-preview@example.com' }),
      getScriptTimeZone: () => 'Asia/Kolkata'
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256', MD5: 'md5', SHA_1: 'sha1', SHA_512: 'sha512' },
      Charset: { UTF_8: 'utf8', US_ASCII: 'ascii' },
      getUuid: () => crypto.randomUUID(),
      formatDate: (date, _tz, format) => {
        const d = date instanceof Date ? date : new Date(date);
        // Shift to Asia/Kolkata (+05:30)
        const ist = new Date(d.getTime() + (330 + d.getTimezoneOffset()) * 60000);
        const pad = (n, w = 2) => String(n).padStart(w, '0');
        return String(format || 'yyyy-MM-dd')
          .replace(/yyyy/g, String(ist.getFullYear()))
          .replace(/MM/g, pad(ist.getMonth() + 1))
          .replace(/dd/g, pad(ist.getDate()))
          .replace(/HH/g, pad(ist.getHours()))
          .replace(/mm/g, pad(ist.getMinutes()))
          .replace(/ss/g, pad(ist.getSeconds()))
          .replace(/SSS/g, pad(ist.getMilliseconds(), 3));
      },
      computeDigest: (alg, val) => {
        const hash = crypto.createHash(String(alg || 'sha256')).update(fromByteArray(val)).digest();
        return toSignedByteArray(hash);
      },
      computeHmacSha256Signature: (val, key) => {
        const valBuf = (Array.isArray(val) || Buffer.isBuffer(val))
          ? fromByteArray(val)
          : Buffer.from(String(val || ''), 'utf8');
        const keyBuf = (Array.isArray(key) || Buffer.isBuffer(key))
          ? fromByteArray(key)
          : Buffer.from(String(key || ''), 'utf8');
        const sig = crypto.createHmac('sha256', keyBuf).update(valBuf).digest();
        return toSignedByteArray(sig);
      },
      base64Decode: (b64) => toSignedByteArray(Buffer.from(String(b64 || ''), 'base64')),
      base64DecodeWebSafe: (b64u) => {
        const norm = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
        const pad = norm.length % 4 === 0 ? norm : norm + '='.repeat(4 - (norm.length % 4));
        return toSignedByteArray(Buffer.from(pad, 'base64'));
      },
      base64Encode: (input) => fromByteArray(input).toString('base64'),
      base64EncodeWebSafe: (input) => fromByteArray(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
      newBlob: (data, contentType, name) => createBlob(data, contentType, name),
      unzip: (blob) => parseZipToBlobs(blob._getBuffer ? blob._getBuffer() : fromByteArray(blob.getBytes()))
    },
    XmlService: {
      parse: (xmlStr) => parseXmlDom(xmlStr)
    },
    SpreadsheetApp: {
      DataValidationCriteria: { VALUE_IN_LIST: 'VALUE_IN_LIST' },
      ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' },
      flush: () => persistDbNow(),
      newDataValidation: () => {
        const builder = {
          requireValueInList: () => builder,
          setAllowInvalid: () => builder,
          build: () => ({})
        };
        return builder;
      },
      newConditionalFormatRule: () => {
        const builder = {
          whenTextEqualTo: () => builder,
          setBackground: () => builder,
          setFontColor: () => builder,
          setRanges: () => builder,
          build: () => ({})
        };
        return builder;
      },
      openById: (id) => {
        const cleanId = String(id || '').trim();
        if (!cleanId) throw new Error('Spreadsheet ID is required.');
        const wbData = dbState.workbooks[cleanId];
        if (!wbData) throw new Error('Workbook not found: ' + cleanId);
        return createWorkbookWrapper(wbData);
      },
      create: (name) => {
        const id = 'local-wb-' + crypto.randomUUID().slice(0, 8);
        dbState.workbooks[id] = { id, name: String(name || 'Workbook'), sheetOrder: ['Sheet1'], sheets: { Sheet1: { name: 'Sheet1', frozenRows: 0, rows: [] } } };
        schedulePersist();
        return createWorkbookWrapper(dbState.workbooks[id]);
      }
    },
    DriveApp: {
      createFile: (blobOrName, content, mimeType) => {
        const id = 'local-drive-' + crypto.randomUUID().slice(0, 12);
        let fileName = 'file.bin';
        let mime = mimeType || 'application/octet-stream';
        let buf;
        if (blobOrName && typeof blobOrName.getBytes === 'function') {
          fileName = blobOrName.getName ? blobOrName.getName() : fileName;
          mime = blobOrName.getContentType ? blobOrName.getContentType() : mime;
          buf = blobOrName._getBuffer ? blobOrName._getBuffer() : fromByteArray(blobOrName.getBytes());
        } else {
          fileName = String(blobOrName || 'file.txt');
          buf = Buffer.from(String(content || ''), 'utf8');
        }
        const rec = {
          id,
          name: fileName,
          mimeType: mime,
          base64: buf.toString('base64'),
          url: '/__drive/' + id,
          createdAt: new Date().toISOString(),
          trashed: false
        };
        dbState.driveFiles[id] = rec;
        schedulePersist();
        return makeDriveFileWrapper(rec);
      },
      getFileById: (id) => {
        const rec = dbState.driveFiles[String(id || '').trim()];
        if (!rec) throw new Error('Drive file not found: ' + id);
        return makeDriveFileWrapper(rec);
      },
      getFolderById: (id) => ({
        getId: () => String(id || 'root'),
        getUrl: () => '/__drive-folder/' + String(id || 'root'),
        createFile: (blob) => ctx.DriveApp.createFile(blob)
      })
    },
    Drive: {
      Files: {
        copy: () => { throw new Error('Google Drive PDF OCR is only available inside Google Apps Script cloud.'); },
        remove: (id) => { delete dbState.driveFiles[String(id)]; schedulePersist(); },
        delete: (id) => { delete dbState.driveFiles[String(id)]; schedulePersist(); }
      }
    },
    MailApp: {
      getRemainingDailyQuota: () => 100,
      sendEmail: (opts) => {
        dbState.sentEmails.unshift({ ...(opts || {}), sentAt: new Date().toISOString() });
        if (dbState.sentEmails.length > 100) dbState.sentEmails.length = 100;
        schedulePersist();
      }
    },
    ScriptApp: {
      getOAuthToken: () => 'local-oauth-token'
    },
    UrlFetchApp: {
      fetch: () => ({
        getResponseCode: () => 404,
        getAllHeaders: () => ({}),
        getHeaders: () => ({}),
        getContentText: () => JSON.stringify({ error: 'Offline local runtime' })
      })
    },
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL', DEFAULT: 'DEFAULT' },
      createHtmlOutputFromFile: (name) => ({
        getContent: () => fs.readFileSync(path.join(projectDirectory, name + '.html'), 'utf8')
      }),
      createTemplateFromFile: (name) => ({
        evaluate: () => ({
          setTitle: function() { return this; },
          addMetaTag: function() { return this; },
          setXFrameOptionsMode: function() { return this; },
          getContent: () => fs.readFileSync(path.join(projectDirectory, name + '.html'), 'utf8')
        })
      })
    }
  };

  function makeDriveFileWrapper(rec) {
    return {
      getId: () => rec.id,
      getName: () => rec.name,
      getMimeType: () => rec.mimeType,
      getUrl: () => rec.url,
      setSharing: () => {},
      setTrashed: (t) => { rec.trashed = Boolean(t); schedulePersist(); },
      getBlob: () => createBlob(Buffer.from(rec.base64, 'base64'), rec.mimeType, rec.name)
    };
  }

  vm.createContext(ctx);
  for (const file of GS_LOAD_ORDER) {
    const filePath = path.join(projectDirectory, file);
    if (fs.existsSync(filePath)) {
      const code = fs.readFileSync(filePath, 'utf8');
      vm.runInContext(code, ctx, { filename: file });
    }
  }
  return ctx;
}

const gas = createGasContext();

function seedLocalWorkbookIfMissing() {
  if (!dbState.scriptProperties['WORKBOOK_ID']) {
    dbState.scriptProperties['WORKBOOK_ID'] = 'local-wb-primary-0001';
  }
  if (!dbState.scriptProperties['BOM_COSTING_WORKBOOK_ID']) {
    dbState.scriptProperties['BOM_COSTING_WORKBOOK_ID'] = 'local-wb-bom-0000001';
  }
  const defaultWbId = gas.getWorkbookId_() || dbState.scriptProperties['WORKBOOK_ID'];
  if (dbState.workbooks[defaultWbId]) return;

  const wbData = {
    id: defaultWbId,
    name: 'KTPL Financial & Manufacturing Workbook (Local)',
    sheetOrder: [],
    sheets: {}
  };

  // 1. Seed real worksheets from Excel/manufacturing_divisions_sample_workbooks.xlsx if present
  const xlsxPath = path.join(projectDirectory, 'Excel', 'manufacturing_divisions_sample_workbooks.xlsx');
  if (fs.existsSync(xlsxPath) && typeof gas.parseXlsxBlobToMatrix_ === 'function') {
    try {
      const xlsxBlob = createBlob(fs.readFileSync(xlsxPath), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'sample.xlsx');
      const blobs = gas.Utilities.unzip(xlsxBlob);
      const byName = {};
      for (const b of blobs) byName[b.getName()] = b;
      const wbXml = byName['xl/workbook.xml'];
      const relsXml = byName['xl/_rels/workbook.xml.rels'];
      if (wbXml && relsXml) {
        const relDoc = gas.XmlService.parse(relsXml.getDataAsString('UTF-8')).getRootElement();
        const ridToTarget = {};
        for (const rel of relDoc.getChildren('Relationship')) {
          const rid = rel.getAttribute('Id');
          const tgt = rel.getAttribute('Target');
          if (rid && tgt) ridToTarget[rid.getValue()] = tgt.getValue().replace(/^\/?/, '');
        }
        const sharedStrings = [];
        if (byName['xl/sharedStrings.xml']) {
          const ssRoot = gas.XmlService.parse(byName['xl/sharedStrings.xml'].getDataAsString('UTF-8')).getRootElement();
          for (const si of ssRoot.getChildren('si')) {
            sharedStrings.push(si.getText());
          }
        }
        const wbDoc = gas.XmlService.parse(wbXml.getDataAsString('UTF-8')).getRootElement();
        const sheetsNode = wbDoc.getChild('sheets');
        const sheetEls = sheetsNode ? sheetsNode.getChildren('sheet') : [];
        for (const shEl of sheetEls) {
          const sName = shEl.getAttribute('name') ? shEl.getAttribute('name').getValue() : '';
          const ridAttr = shEl.getAttribute('r:id') || shEl.getAttribute('id');
          const relTarget = ridAttr ? ridToTarget[ridAttr.getValue()] : '';
          const entryPath = relTarget.startsWith('xl/') ? relTarget : ('xl/' + relTarget.replace(/^\/+/, ''));
          if (!sName || !byName[entryPath]) continue;

          const wsRoot = gas.XmlService.parse(byName[entryPath].getDataAsString('UTF-8')).getRootElement();
          const sheetDataEl = wsRoot.getChild('sheetData');
          const matrix = [];
          if (sheetDataEl) {
            for (const rowEl of sheetDataEl.getChildren('row')) {
              const rowArr = [];
              for (const cEl of rowEl.getChildren('c')) {
                const refAttr = cEl.getAttribute('r');
                const colMatch = refAttr ? /^([A-Za-z]+)/.exec(refAttr.getValue()) : null;
                const colIdx = colMatch ? (colLettersToNumber(colMatch[1]) - 1) : rowArr.length;
                const tAttr = cEl.getAttribute('t');
                const cellType = tAttr ? tAttr.getValue() : '';
                let val = '';
                if (cellType === 'inlineStr') {
                  val = cEl.getText();
                } else {
                  const rawV = cEl.getChildText('v');
                  if (cellType === 's' && rawV !== '') {
                    val = sharedStrings[Number(rawV)] !== undefined ? sharedStrings[Number(rawV)] : '';
                  } else if (cellType === 'b') {
                    val = rawV === '1';
                  } else if (rawV !== '' && !isNaN(Number(rawV)) && cellType !== 'str') {
                    val = Number(rawV);
                  } else {
                    val = rawV;
                  }
                }
                while (rowArr.length <= colIdx) rowArr.push('');
                rowArr[colIdx] = val;
              }
              if (rowArr.some((x) => x !== '' && x !== null && x !== undefined)) matrix.push(rowArr);
            }
          }
          wbData.sheets[sName] = { name: sName, frozenRows: 1, rows: matrix };
          wbData.sheetOrder.push(sName);
        }
      }
    } catch (err) {
      console.warn('[LocalBackend] Excel seed fallback triggered:', err.message);
    }
  }

  // 2. Ensure all 56 sample division sheets (including SMCR_6_Sales Project Tracker) exist
  const sampleNames = gas.getSampleSheetNames_();
  for (const sName of sampleNames) {
    if (wbData.sheets[sName]) continue;
    const sample = gas.getSampleRows_(sName);
    const headers = sample.headers || [];
    const rows = [headers];
    for (const r of (sample.rows || [])) {
      rows.push(headers.map((h) => (r[h] !== undefined && r[h] !== null ? r[h] : '')));
    }
    wbData.sheets[sName] = { name: sName, frozenRows: 1, rows };
    wbData.sheetOrder.push(sName);
  }

  dbState.workbooks[defaultWbId] = wbData;

  // 3. Ensure the BOM Costing workbook exists and is initialized
  const bomCfg = gas.BOM_COSTING_CONFIG;
  if (bomCfg && bomCfg.SHEETS && bomCfg.SHEETS.BOM_ITEMS) {
    const bomWbId = dbState.scriptProperties['BOM_COSTING_WORKBOOK_ID'] || 'local-wb-bom-0000001';
    dbState.scriptProperties['BOM_COSTING_WORKBOOK_ID'] = bomWbId;
    if (!dbState.workbooks[bomWbId]) {
      dbState.workbooks[bomWbId] = {
        id: bomWbId,
        name: bomCfg.DEFAULT_WORKBOOK_TITLE || 'BOM Costing & Finance Control Workbook',
        sheets: {},
        sheetOrder: []
      };
    }
    if (!dbState.workbooks[bomWbId].sheets[bomCfg.SHEETS.BOM_ITEMS]) {
      try {
        const props = gas.PropertiesService.getScriptProperties();
        if (!props.getProperty('ADMIN_EMAILS')) {
          props.setProperty('ADMIN_EMAILS', 'local-admin@preview.invalid');
          const roleMap = JSON.parse(props.getProperty('USER_ROLE_MAP') || '{}');
          roleMap['local-admin@preview.invalid'] = 'CEO';
          props.setProperty('USER_ROLE_MAP', JSON.stringify(roleMap));
        }
        const adminEmail = (gas.getAdminEmails_ && gas.getAdminEmails_()[0]) || 'local-admin@preview.invalid';
        const localSeedToken = 'local-seed-' + crypto.randomUUID();
        gas.CacheService.getScriptCache().put('sess_' + localSeedToken, JSON.stringify({
          email: adminEmail,
          role: 'CEO',
          issuedAt: Date.now(),
          expiresAt: Date.now() + 60000
        }), 60);
        gas.setupBomCostingWorkbook_({ spreadsheetId: bomWbId, sessionToken: localSeedToken });
        gas.migrateBomWorkbookTo3283ReferenceForUser_({
          authenticated: true,
          email: adminEmail,
          role: 'CEO',
          isAdmin: true,
          accessibleDivisions: Object.keys(gas.DIVISIONS || {})
        }, { spreadsheetId: bomWbId, confirmBackupAndReplace: true });
        gas.CacheService.getScriptCache().remove('sess_' + localSeedToken);
      } catch (err) {
        console.warn('[LocalBackend] BOM workbook setup warning:', err.message);
      }
    }
  }

  persistDbNow();
}

function ensureLocalPreviewAuth() {
  const props = gas.PropertiesService.getScriptProperties();
  const previewEmail = 'local-admin@preview.invalid';
  if (!String(props.getProperty('ADMIN_EMAILS') || '').trim()) {
    props.setProperty('ADMIN_EMAILS', previewEmail);
  }
  const roleMap = JSON.parse(props.getProperty('USER_ROLE_MAP') || '{}');
  const divMap = JSON.parse(props.getProperty('USER_DIVISION_MAP') || '{}');
  const statusMap = JSON.parse(props.getProperty('USER_STATUS_MAP') || '{}');
  const pwdMap = JSON.parse(props.getProperty('USER_PASSWORD_MAP') || '{}');

  if (!roleMap[previewEmail]) roleMap[previewEmail] = 'CEO';
  if (statusMap[previewEmail] !== 'ACTIVE') statusMap[previewEmail] = 'ACTIVE';

  const seededEmployees = [
    { email: 'employee1@karthigeya.com', envVar: 'KTPL_EMPLOYEE1_PASSWORD', prefix: 'Emp1!' },
    { email: 'employee2@karthigeya.com', envVar: 'KTPL_EMPLOYEE2_PASSWORD', prefix: 'Emp2!' }
  ];

  const createdCreds = [];
  const envPass = String(process.env.KTPL_LOCAL_PREVIEW_PASSWORD || '').trim();
  if (envPass || !pwdMap[previewEmail]) {
    const localPass = envPass || ('Ktpl!' + crypto.randomBytes(6).toString('hex'));
    if (typeof gas.hashPassword_ === 'function') {
      pwdMap[previewEmail] = gas.hashPassword_(localPass);
      createdCreds.push({ label: 'Admin', email: previewEmail, password: localPass });
    }
  }

  for (const emp of seededEmployees) {
    if (!roleMap[emp.email]) roleMap[emp.email] = 'EMPLOYEE';
    if (!divMap[emp.email]) divMap[emp.email] = 'SALES';
    if (!statusMap[emp.email]) statusMap[emp.email] = 'ACTIVE';
    const empEnvPass = String(process.env[emp.envVar] || '').trim();
    if (empEnvPass || !pwdMap[emp.email]) {
      const empPass = empEnvPass || (emp.prefix + crypto.randomBytes(5).toString('hex'));
      if (typeof gas.hashPassword_ === 'function') {
        pwdMap[emp.email] = gas.hashPassword_(empPass);
        createdCreds.push({ label: 'Employee', email: emp.email, password: empPass });
      }
    }
  }

  props.setProperty('USER_ROLE_MAP', JSON.stringify(roleMap));
  props.setProperty('USER_DIVISION_MAP', JSON.stringify(divMap));
  props.setProperty('USER_STATUS_MAP', JSON.stringify(statusMap));
  props.setProperty('USER_PASSWORD_MAP', JSON.stringify(pwdMap));
  persistDbNow();
  return createdCreds;
}

seedLocalWorkbookIfMissing();
const seededLocalPreviewCreds = ensureLocalPreviewAuth();

// ─── HTML / Asset Serving Helpers ───────────────────────────────────────────

function unwrapPartial(content, tagName) {
  const openingTag = new RegExp('^<' + tagName + '>\\s*');
  const closingTag = new RegExp('\\s*</' + tagName + '>\\s*$');
  return content.replace(openingTag, '').replace(closingTag, '');
}

function replaceTemplate(html, expression, value) {
  return html.includes(expression) ? html.split(expression).join(value) : html;
}

function buildRenderedIndexHtml() {
  let page = fs.readFileSync(path.join(projectDirectory, 'Index.html'), 'utf8');
  page = replaceTemplate(page, "<?!= include('Stylesheet'); ?>", '<link rel="stylesheet" href="/preview.css">');
  const googleScriptShim = `<script>
(function() {
  if (typeof window.google === 'undefined') window.google = {};
  if (!window.google.script) window.google.script = {};
  function createRunner(successHandler, failureHandler) {
    return new Proxy({}, {
      get: function(_target, prop) {
        if (prop === 'withSuccessHandler') return function(fn) { return createRunner(fn, failureHandler); };
        if (prop === 'withFailureHandler') return function(fn) { return createRunner(successHandler, fn); };
        return function() {
          var args = Array.prototype.slice.call(arguments);
          fetch('/__api', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fn: String(prop), args: args })
          })
          .then(function(res) { return res.json(); })
          .then(function(data) { if (typeof successHandler === 'function') successHandler(data); })
          .catch(function(err) { if (typeof failureHandler === 'function') failureHandler(err); });
        };
      }
    });
  }
  window.google.script.run = createRunner(null, null);
})();
</script>`;
  page = replaceTemplate(page, "<?!= include('JavaScript'); ?>", googleScriptShim + '<script src="/preview.js"></script>');
  page = replaceTemplate(page, '<?!= getKtplLogoDataUri(); ?>', gas.getKtplLogoDataUri());
  page = replaceTemplate(page, '<?!= getKtplBuildingDataUri(); ?>', gas.getKtplBuildingDataUri());
  page = replaceTemplate(page, '<?!= getKtplWatermarkDataUri(); ?>', gas.getKtplWatermarkDataUri());
  page = replaceTemplate(page, '<?!= getKtplTeamDataUri(); ?>', gas.getKtplTeamDataUri());
  page = replaceTemplate(page, '<?!= getKtplQualityTeamDataUri(); ?>', gas.getKtplQualityTeamDataUri());
  for (let index = 1; index <= 6; index += 1) {
    const step = 'step' + index;
    page = replaceTemplate(page, "<?!= getFinanceProcessImageDataUri('" + step + "'); ?>", gas.getFinanceProcessImageDataUri(step));
  }
  const backendBanner = '<aside role="status" style="position:sticky;top:0;z-index:100000;padding:8px 16px;background:#d1e7dd;color:#0f5132;text-align:center;font:600 13px/1.4 Arial,sans-serif;border-bottom:1px solid #badbcc;">Local Full-Stack Mode — running all Apps Script (.gs) backend modules locally with persistent storage.</aside>';
  return page.replace('<body>', '<body>' + backendBanner);
}

// ─── HTTP Server ────────────────────────────────────────────────────────────

function getSecurityHeaders(extraHeaders) {
  return Object.assign({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'no-referrer'
  }, extraHeaders || {});
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', 'http://' + HOST + ':' + PORT);

  if (req.method === 'GET' && (reqUrl.pathname === '/' || reqUrl.pathname === '/index.html')) {
    res.writeHead(200, getSecurityHeaders({ 'Content-Type': 'text/html; charset=utf-8' }));
    res.end(buildRenderedIndexHtml());
    return;
  }
  if (req.method === 'GET' && reqUrl.pathname === '/preview.css') {
    const css = unwrapPartial(fs.readFileSync(path.join(projectDirectory, 'Stylesheet.html'), 'utf8'), 'style');
    res.writeHead(200, getSecurityHeaders({ 'Content-Type': 'text/css; charset=utf-8' }));
    res.end(css);
    return;
  }
  if (req.method === 'GET' && reqUrl.pathname === '/preview.js') {
    const js = unwrapPartial(fs.readFileSync(path.join(projectDirectory, 'JavaScript.html'), 'utf8'), 'script');
    res.writeHead(200, getSecurityHeaders({ 'Content-Type': 'text/javascript; charset=utf-8' }));
    res.end(js);
    return;
  }
  if (req.method === 'GET' && reqUrl.pathname.startsWith('/__drive/')) {
    const cookies = parseCookies(req.headers.cookie);
    const authHdr = String(req.headers.authorization || '');
    const bearer = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
    const token = bearer || cookies.ktpl_preview_sess || reqUrl.searchParams.get('token') || '';
    const user = token ? gas.resolveCurrentUser_(token) : null;
    if (!user || !user.authenticated) {
      res.writeHead(401, getSecurityHeaders({
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      }));
      res.end(JSON.stringify({ ok: false, error: { code: 'UNAUTHENTICATED', message: 'Authentication required to access local attachments.' } }));
      return;
    }

    const fileId = reqUrl.pathname.slice('/__drive/'.length);
    const rec = dbState.driveFiles[fileId];
    if (!rec || rec.trashed) {
      res.writeHead(404, getSecurityHeaders({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }));
      res.end('File not found');
      return;
    }
    const safeFileName = String(rec.name || 'attachment').replace(/["\r\n\\/:*?<>|]+/g, '_');
    res.writeHead(200, getSecurityHeaders({
      'Content-Type': rec.mimeType || 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="' + safeFileName + '"',
      'Cache-Control': 'no-store'
    }));
    res.end(Buffer.from(rec.base64, 'base64'));
    return;
  }

  if (req.method === 'POST' && reqUrl.pathname === '/__api') {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      res.writeHead(415, getSecurityHeaders({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }));
      res.end(JSON.stringify({ ok: false, error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Content-Type must be application/json.' } }));
      return;
    }

    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body || '{}');
        const fnName = String(parsed.fn || '').trim();
        const args = Array.isArray(parsed.args) ? parsed.args : [];
        if (!fnName.startsWith('api_') || typeof gas[fnName] !== 'function') {
          res.writeHead(404, getSecurityHeaders({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }));
          res.end(JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: 'Backend API not found.' } }));
          return;
        }
        const result = gas[fnName].apply(gas, args);
        persistDbNow();
        const respHeaders = getSecurityHeaders({
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        });
        if ((fnName === 'api_login' || fnName === 'api_verifyGoogleIdToken' || fnName === 'api_claimGoogleOAuthSession') && result && result.ok && result.sessionToken) {
          respHeaders['Set-Cookie'] = 'ktpl_preview_sess=' + encodeURIComponent(result.sessionToken) + '; Path=/; HttpOnly; SameSite=Strict';
        } else if (fnName === 'api_logout') {
          respHeaders['Set-Cookie'] = 'ktpl_preview_sess=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0';
        }
        res.writeHead(200, respHeaders);
        res.end(JSON.stringify(result === undefined ? null : result));
      } catch (err) {
        console.error('[LocalBackend] /__api error:', err && err.message ? err.message : err);
        res.writeHead(500, getSecurityHeaders({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }));
        res.end(JSON.stringify({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'Internal local server error.' } }));
      }
    });
    return;
  }

  res.writeHead(405, getSecurityHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
  res.end('Method not allowed');
});

function startServer(port = PORT, host = HOST) {
  return server.listen(port, host, () => {
    const wbId = gas.getWorkbookId_();
    const wb = dbState.workbooks[wbId];
    const sheetCount = wb ? wb.sheetOrder.length : 0;
    console.log('Local full-stack server: http://' + host + ':' + port);
    console.log('Loaded ' + GS_LOAD_ORDER.length + ' Apps Script (.gs) modules | Workbook sheets: ' + sheetCount + ' | DB: ' + DB_PATH);
    if (Array.isArray(seededLocalPreviewCreds) && seededLocalPreviewCreds.length > 0) {
      seededLocalPreviewCreds.forEach(function(cred) {
        console.log('Local preview account ready [' + cred.label + ']: ' + cred.email + ' | Temporary password: ' + cred.password);
      });
    }
  });
}

if (require.main === module) {
  startServer();
}

module.exports = {
  gas,
  dbState,
  DB_PATH,
  persistDbNow,
  buildRenderedIndexHtml,
  server,
  startServer
};

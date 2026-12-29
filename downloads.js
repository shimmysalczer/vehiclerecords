/*
 * Makes the download files: CSV, Excel (.xlsx), ZIP and the demo invoice PDFs.
 * Written by hand so the page needs no outside libraries.
 */
(function () {
  'use strict';
  var encoder = new TextEncoder();

  // ---------- ZIP (files are stored without compression) ----------
  var crcTable = [];
  for (var n = 0; n < 256; n++) {
    var c = n;
    for (var k = 0; k < 8; k++) { c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; }
    crcTable[n] = c >>> 0;
  }
  function crc32(bytes) {
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) { crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8); }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  // Writes numbers low byte first. Each item is [value, how many bytes].
  function numbers(items) {
    var out = [];
    items.forEach(function (item) {
      for (var i = 0; i < item[1]; i++) { out.push((item[0] >>> (8 * i)) & 255); }
    });
    return new Uint8Array(out);
  }
  // files: [{ name, data }] where data is text or bytes. Returns a Blob.
  function zip(files, mime) {
    var parts = [], directory = [], offset = 0, directorySize = 0;
    var d = new Date();
    var time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    files.forEach(function (file) {
      var name = encoder.encode(file.name);
      var data = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
      var common = [[20, 2], [0x0800, 2], [0, 2], [time, 2], [date, 2], [crc32(data), 4], [data.length, 4], [data.length, 4], [name.length, 2], [0, 2]];
      var local = numbers([[0x04034b50, 4]].concat(common));
      var central = numbers([[0x02014b50, 4], [20, 2]].concat(common, [[0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]));
      parts.push(local, name, data);
      directory.push(central, name);
      offset += local.length + name.length + data.length;
      directorySize += central.length + name.length;
    });
    var end = numbers([[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [directorySize, 4], [offset, 4], [0, 2]]);
    return new Blob(parts.concat(directory, [end]), { type: mime || 'application/zip' });
  }

  // ---------- Tables. rows: a list of lists, with the headings first ----------
  // Text starting with = + - @ could run as a formula in Excel, so CSV text gets a leading apostrophe.
  function csv(rows) {
    return new Blob(['\ufeff' + rows.map(function (row) {
      return row.map(function (value) {
        if (value === null || value === undefined) { return ''; }
        var text = String(value);
        if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) { text = "'" + text; }
        return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
      }).join(',');
    }).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  }

  function xml(text) {
    return String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function columnName(i) {
    return (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + i % 26);
  }
  function xlsx(rows) {
    var HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    var MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    var REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    var PACK = 'http://schemas.openxmlformats.org/package/2006/';
    var TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
    var last = columnName(rows[0].length - 1) + rows.length;
    var body = rows.map(function (row, r) {
      return '<row r="' + (r + 1) + '">' + row.map(function (value, i) {
        if (value === null || value === undefined || value === '') { return ''; }
        var ref = columnName(i) + (r + 1);
        if (typeof value === 'number') { return '<c r="' + ref + '"><v>' + value + '</v></c>'; }
        return '<c r="' + ref + '" t="inlineStr"' + (r === 0 ? ' s="1"' : '') + '><is><t xml:space="preserve">' + xml(value) + '</t></is></c>';
      }).join('') + '</row>';
    }).join('');
    return zip([
      { name: '[Content_Types].xml', data: HEAD + '<Types xmlns="' + PACK + 'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="' + TYPE + 'sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="' + TYPE + 'worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="' + TYPE + 'styles+xml"/></Types>' },
      { name: '_rels/.rels', data: HEAD + '<Relationships xmlns="' + PACK + 'relationships"><Relationship Id="rId1" Type="' + REL + '/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: HEAD + '<workbook xmlns="' + MAIN + '" xmlns:r="' + REL + '"><sheets><sheet name="Records" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: HEAD + '<Relationships xmlns="' + PACK + 'relationships"><Relationship Id="rId1" Type="' + REL + '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + REL + '/styles" Target="styles.xml"/></Relationships>' },
      { name: 'xl/styles.xml', data: HEAD + '<styleSheet xmlns="' + MAIN + '"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>' },
      { name: 'xl/worksheets/sheet1.xml', data: HEAD + '<worksheet xmlns="' + MAIN + '"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="' + rows[0].length + '" width="20" customWidth="1"/></cols><sheetData>' + body + '</sheetData><autoFilter ref="A1:' + last + '"/></worksheet>' }
    ], TYPE + 'sheet');
  }

  // ---------- A simple one-page PDF, used for demo invoices ----------
  // lines: [{ text, size, y, bold }]
  function pdf(lines) {
    var content = lines.map(function (line) {
      var text = String(line.text).replace(/[^\x20-\x7e]/g, ' ').replace(/([\\()])/g, '\\$1');
      return 'BT /' + (line.bold ? 'F2' : 'F1') + ' ' + line.size + ' Tf 60 ' + line.y + ' Td (' + text + ') Tj ET';
    }).join('\n');
    var objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>',
      '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'
    ];
    var out = '%PDF-1.4\n', offsets = [];
    objects.forEach(function (object, i) { offsets.push(out.length); out += (i + 1) + ' 0 obj\n' + object + '\nendobj\n'; });
    var start = out.length;
    out += 'xref\n0 7\n0000000000 65535 f \n' + offsets.map(function (o) { return String(o).padStart(10, '0') + ' 00000 n \n'; }).join('');
    out += 'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF';
    return encoder.encode(out);
  }

  // Hands a finished file to the browser's normal download.
  function save(blob, name) {
    var link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 60000);
  }

  window.vrDownloads = { zip: zip, csv: csv, xlsx: xlsx, pdf: pdf, save: save };
}());

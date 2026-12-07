// ==================================================
// YAHATA PRODUCTION MONITORING
// Pembuat file Excel (.xlsx) tanpa library tambahan
// ==================================================
// File .xlsx adalah arsip ZIP berisi XML. Modul ini menulisnya langsung
// (ZIP tanpa kompresi), jadi tidak perlu npm install apa pun.
//
// Bentuk sheet:
// {
//   name:    "Produksi",                 // nama tab (maks 31 karakter)
//   title:   "Laporan Hasil Produksi",   // judul di baris 1
//   info:    ["Periode: ...", "..."],    // baris keterangan di bawah judul
//   columns: [{ header, width, type }],  // type: text | textc | wrap | int | dec1 | pct | date | datetime
//   rows:    [[...], [...]],             // satu array per baris, urut sesuai columns
//   totalRow: [...]                      // opsional, baris total (tebal)
//   emptyMessage: "Tidak ada data"       // opsional, dipakai jika rows kosong
// }

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";

// Indeks style di styles.xml (cellXfs)
const STYLE = {
  default: 0,
  header: 1,
  text: 2,
  textc: 3,
  int: 4,
  dec1: 5,
  pct: 6,
  date: 7,
  datetime: 8,
  title: 9,
  info: 10,
  totalText: 11,
  totalInt: 12,
  wrap: 13,
  note: 14,
};

const NUMERIC_TYPES = new Set(["int", "dec1", "pct"]);

// ---------- util XML ----------

function escapeXml(value) {
  return String(value)
    // karakter kontrol tidak valid di XML 1.0 (selain tab, LF, CR)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function colName(index) {
  // 0 -> A, 25 -> Z, 26 -> AA
  let n = index + 1;
  let name = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function safeSheetName(name, used) {
  let clean = String(name || "Sheet")
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/^'+|'+$/g, "")
    .trim()
    .slice(0, 31);
  if (!clean) clean = "Sheet";
  let candidate = clean;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${n++})`;
    candidate = clean.slice(0, 31 - suffix.length) + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

// ---------- nilai sel ----------

// Tanggal / waktu -> nomor seri Excel (hari sejak 1899-12-30)
function toSerial(value, withTime) {
  if (value === null || value === undefined || value === "") return null;

  let y;
  let m;
  let d;
  let hh = 0;
  let mi = 0;
  let ss = 0;

  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    [y, m, d] = value.split("-").map(Number);
  } else {
    const dt = new Date(value);
    if (Number.isNaN(dt.getTime())) return null;
    y = dt.getFullYear();
    m = dt.getMonth() + 1;
    d = dt.getDate();
    hh = dt.getHours();
    mi = dt.getMinutes();
    ss = dt.getSeconds();
  }

  const days = Date.UTC(y, m - 1, d) / 86400000 + 25569;
  return withTime ? days + (hh * 3600 + mi * 60 + ss) / 86400 : days;
}

function cellXml(ref, value, type) {
  const isNumeric = NUMERIC_TYPES.has(type);

  if (type === "date" || type === "datetime") {
    const serial = toSerial(value, type === "datetime");
    if (serial !== null) {
      return `<c r="${ref}" s="${STYLE[type]}"><v>${serial}</v></c>`;
    }
    // bukan tanggal (mis. "Masih berlangsung") -> tampil sebagai teks di tengah
    return stringCell(ref, value, STYLE.textc);
  }

  if (isNumeric) {
    const num = typeof value === "number" ? value : Number(value);
    if (value === null || value === undefined || value === "" || !Number.isFinite(num)) {
      return stringCell(ref, "-", STYLE.textc);
    }
    return `<c r="${ref}" s="${STYLE[type]}"><v>${num}</v></c>`;
  }

  return stringCell(ref, value, STYLE[type] ?? STYLE.text);
}

function stringCell(ref, value, style) {
  if (value === null || value === undefined || value === "") {
    return `<c r="${ref}" s="${style}"/>`;
  }
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

// ---------- worksheet ----------

function sheetXml(sheet, sheetName) {
  const columns = sheet.columns || [];
  const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
  const info = Array.isArray(sheet.info) ? sheet.info : [];
  const colCount = Math.max(1, columns.length);
  const lastCol = colName(colCount - 1);

  const xmlRows = [];
  let r = 1;

  // Judul
  xmlRows.push(
    `<row r="${r}" ht="26" customHeight="1">${stringCell(`A${r}`, sheet.title || sheetName, STYLE.title)}</row>`
  );
  r += 1;

  // Keterangan
  info.forEach((line) => {
    xmlRows.push(`<row r="${r}">${stringCell(`A${r}`, line, STYLE.info)}</row>`);
    r += 1;
  });

  // Baris kosong pemisah
  r += 1;

  // Header tabel
  const headerRow = r;
  const headerCells = columns
    .map((col, i) => stringCell(`${colName(i)}${r}`, col.header, STYLE.header))
    .join("");
  xmlRows.push(`<row r="${r}" ht="32" customHeight="1">${headerCells}</row>`);
  r += 1;

  // Data
  const firstDataRow = r;
  if (rows.length === 0) {
    xmlRows.push(
      `<row r="${r}">${stringCell(`A${r}`, sheet.emptyMessage || "Tidak ada data pada periode ini.", STYLE.note)}</row>`
    );
    r += 1;
  } else {
    rows.forEach((row) => {
      const cells = columns
        .map((col, i) => cellXml(`${colName(i)}${r}`, row[i], col.type || "text"))
        .join("");
      xmlRows.push(`<row r="${r}">${cells}</row>`);
      r += 1;
    });
  }
  const lastDataRow = rows.length === 0 ? firstDataRow : r - 1;

  // Total
  if (Array.isArray(sheet.totalRow) && rows.length > 0) {
    const cells = columns
      .map((col, i) => {
        const value = sheet.totalRow[i];
        const ref = `${colName(i)}${r}`;
        if (typeof value === "number" && Number.isFinite(value)) {
          return `<c r="${ref}" s="${STYLE.totalInt}"><v>${value}</v></c>`;
        }
        return stringCell(ref, value, STYLE.totalText);
      })
      .join("");
    xmlRows.push(`<row r="${r}" ht="20" customHeight="1">${cells}</row>`);
    r += 1;
  }

  const lastRow = r - 1;

  const cols = columns
    .map(
      (col, i) =>
        `<col min="${i + 1}" max="${i + 1}" width="${Number(col.width) || 14}" customWidth="1"/>`
    )
    .join("");

  const autoFilter =
    rows.length > 0 ? `<autoFilter ref="A${headerRow}:${lastCol}${lastDataRow}"/>` : "";

  return (
    XML_HEAD +
    `<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">` +
    `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<dimension ref="A1:${lastCol}${lastRow}"/>` +
    `<sheetViews><sheetView workbookViewId="0" showGridLines="0">` +
    `<pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/>` +
    `<selection pane="bottomLeft" activeCell="A${headerRow + 1}" sqref="A${headerRow + 1}"/>` +
    `</sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/>` +
    `<cols>${cols}</cols>` +
    `<sheetData>${xmlRows.join("")}</sheetData>` +
    autoFilter +
    `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>` +
    `<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>` +
    `<headerFooter><oddFooter>&amp;LPT Yahata Fastener Indonesia&amp;RHalaman &amp;P dari &amp;N</oddFooter></headerFooter>` +
    `</worksheet>`
  );
}

// ---------- bagian lain paket ----------

function stylesXml() {
  const border =
    '<border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right>' +
    '<top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>';

  const xf = (numFmt, font, fill, borderId, align) =>
    `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="${borderId}" xfId="0"` +
    `${numFmt ? ' applyNumberFormat="1"' : ""}${font ? ' applyFont="1"' : ""}` +
    `${fill ? ' applyFill="1"' : ""}${borderId ? ' applyBorder="1"' : ""}` +
    `${align ? ` applyAlignment="1">${align}</xf>` : "/>"}`;

  const left = '<alignment horizontal="left" vertical="center" indent="1"/>';
  const center = '<alignment horizontal="center" vertical="center"/>';
  const right = '<alignment horizontal="right" vertical="center" indent="1"/>';
  const headerAlign = '<alignment horizontal="center" vertical="center" wrapText="1"/>';
  const wrap = '<alignment horizontal="left" vertical="center" wrapText="1" indent="1"/>';

  return (
    XML_HEAD +
    `<styleSheet xmlns="${NS_MAIN}">` +
    `<numFmts count="4">` +
    `<numFmt numFmtId="164" formatCode="dd/mm/yyyy"/>` +
    `<numFmt numFmtId="165" formatCode="dd/mm/yyyy\\ hh:mm"/>` +
    `<numFmt numFmtId="166" formatCode="0.0&quot;%&quot;"/>` +
    `<numFmt numFmtId="167" formatCode="0.0"/>` +
    `</numFmts>` +
    `<fonts count="5">` +
    `<font><sz val="11"/><color rgb="FF1E293B"/><name val="Calibri"/><family val="2"/></font>` +
    `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>` +
    `<font><b/><sz val="16"/><color rgb="FF0F2C59"/><name val="Calibri"/><family val="2"/></font>` +
    `<font><b/><sz val="11"/><color rgb="FF0F2C59"/><name val="Calibri"/><family val="2"/></font>` +
    `<font><i/><sz val="10"/><color rgb="FF64748B"/><name val="Calibri"/><family val="2"/></font>` +
    `</fonts>` +
    `<fills count="4">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FF0F2C59"/><bgColor indexed="64"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>${border}</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="15">` +
    xf(0, 0, 0, 0, null) + //                 0 default
    xf(0, 1, 2, 1, headerAlign) + //          1 header
    xf(0, 0, 0, 1, left) + //                 2 text
    xf(0, 0, 0, 1, center) + //               3 textc
    xf(3, 0, 0, 1, right) + //                4 int  (#,##0)
    xf(167, 0, 0, 1, right) + //              5 dec1
    xf(166, 0, 0, 1, right) + //              6 pct
    xf(164, 0, 0, 1, center) + //             7 date
    xf(165, 0, 0, 1, center) + //             8 datetime
    xf(0, 2, 0, 0, null) + //                 9 title
    xf(0, 4, 0, 0, null) + //                10 info
    xf(0, 3, 3, 1, left) + //                11 total teks
    xf(3, 3, 3, 1, right) + //                12 total angka
    xf(0, 0, 0, 1, wrap) + //                 13 wrap
    xf(0, 4, 0, 0, null) + //                 14 catatan
    `</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `</styleSheet>`
  );
}

function workbookXml(names) {
  const sheets = names
    .map((n, i) => `<sheet name="${escapeXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join("");
  return (
    XML_HEAD +
    `<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">` +
    `<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/></bookViews>` +
    `<sheets>${sheets}</sheets>` +
    `</workbook>`
  );
}

function workbookRelsXml(count) {
  let rels = "";
  for (let i = 1; i <= count; i += 1) {
    rels += `<Relationship Id="rId${i}" Type="${NS_REL}/worksheet" Target="worksheets/sheet${i}.xml"/>`;
  }
  rels += `<Relationship Id="rId${count + 1}" Type="${NS_REL}/styles" Target="styles.xml"/>`;
  return XML_HEAD + `<Relationships xmlns="${NS_PKG_REL}">${rels}</Relationships>`;
}

function contentTypesXml(count) {
  let overrides = "";
  for (let i = 1; i <= count; i += 1) {
    overrides += `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`;
  }
  return (
    XML_HEAD +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
    overrides +
    `</Types>`
  );
}

function rootRelsXml() {
  return (
    XML_HEAD +
    `<Relationships xmlns="${NS_PKG_REL}">` +
    `<Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
    `</Relationships>`
  );
}

function coreXml() {
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  return (
    XML_HEAD +
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
    `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ` +
    `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<dc:title>Yahata Production Monitoring</dc:title>` +
    `<dc:creator>PT Yahata Fastener Indonesia</dc:creator>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>` +
    `</cp:coreProperties>`
  );
}

// ---------- ZIP (tanpa kompresi) ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(files) {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime =
    (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const dosDate =
    ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

  const parts = [];
  const central = [];
  let offset = 0;

  files.forEach((file) => {
    const name = encoder.encode(file.name);
    const data = typeof file.data === "string" ? encoder.encode(file.data) : file.data;
    const crc = crc32(data);

    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // nama file UTF-8
    lv.setUint16(8, 0, true); //      tanpa kompresi
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);

    const entry = new Uint8Array(46 + name.length);
    const cv = new DataView(entry.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    entry.set(name, 46);

    parts.push(local, data);
    central.push(entry);
    offset += local.length + data.length;
  });

  const centralSize = central.reduce((sum, e) => sum + e.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const all = [...parts, ...central, end];
  const total = all.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  all.forEach((p) => {
    out.set(p, pos);
    pos += p.length;
  });
  return out;
}

// ---------- API publik ----------

/** Membuat isi file .xlsx (Uint8Array) dari daftar sheet. */
export function buildXlsx(sheets) {
  const list = Array.isArray(sheets) && sheets.length > 0 ? sheets : [{ name: "Sheet1", columns: [], rows: [] }];
  const used = new Set();
  const names = list.map((s) => safeSheetName(s.name, used));

  const files = [
    { name: "[Content_Types].xml", data: contentTypesXml(list.length) },
    { name: "_rels/.rels", data: rootRelsXml() },
    { name: "docProps/core.xml", data: coreXml() },
    { name: "xl/workbook.xml", data: workbookXml(names) },
    { name: "xl/_rels/workbook.xml.rels", data: workbookRelsXml(list.length) },
    { name: "xl/styles.xml", data: stylesXml() },
    ...list.map((sheet, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: sheetXml(sheet, names[i]),
    })),
  ];

  return zipStore(files);
}

/** Membuat file .xlsx lalu mengunduhnya di browser. */
export function downloadXlsx(filename, sheets) {
  const bytes = buildXlsx(sheets);
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

  const safeName = String(filename || "Yahata_Report.xlsx").replace(/[\\/:*?"<>|]/g, "_");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = safeName.toLowerCase().endsWith(".xlsx") ? safeName : `${safeName}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // jangan dicabut seketika; beberapa browser butuh waktu memulai unduhan
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
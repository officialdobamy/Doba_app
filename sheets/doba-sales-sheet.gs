// Doba sales sheet. Paste this whole file into Extensions > Apps Script of a NEW Google Sheet.
//
// Set two Script properties (Project Settings > Script properties):
//   API_URL    https://doba-app.onrender.com/api
//   ADMIN_KEY  the same admin key that is set as ADMIN_KEY on Render
//
// Reload the sheet, then use the "Doba" menu > Refresh all.
// Settings tab: date range, monthly fixed costs, variable cost per completed cut.

const TZ = 'Asia/Kuala_Lumpur';
const FIRST_DAY = '2026-12-01';

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Doba').addItem('Refresh all', 'refreshAll').addToUi();
}

function refreshAll() {
  const s = getSettings_();
  const orders = api_('/admin/orders?from=' + s.from + '&to=' + s.to);

  // One row per booking. Sales are only filled for completed bookings.
  writeSheet_('Bookings',
    ['Date', 'Month', 'Time', 'Barber', 'Spot', 'Status', 'Source', 'Sales RM', 'Barber RM', 'Doba RM', 'Order ID'],
    orders.map(function (o) {
      const done = o.status === 'complete';
      const barberRm = done ? o.barberSen / 100 : 0;
      const dobaRm = done ? o.dobaSen / 100 : 0;
      return [o.date, o.date.slice(0, 7), o.time, o.barber, o.spot, o.status, o.source,
        barberRm + dobaRm, barberRm, dobaRm, o.id];
    }), [2]);

  writeSummary_(orders);
  SpreadsheetApp.getActive().toast('Refreshed ' + orders.length + ' bookings.', 'Doba', 5);
}

// Totals to date, then one P&L row per month.
// Net profit = sales - fixed costs - variable costs. All formulas, so they update when you edit Settings or Bookings.
function writeSummary_(orders) {
  const months = [];
  orders.forEach(function (o) {
    const m = o.date.slice(0, 7);
    if (months.indexOf(m) === -1) months.push(m);
  });
  months.sort();

  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName('Summary') || ss.insertSheet('Summary');
  sh.clear();

  sh.getRange('A1:B4').setValues([
    ['Ongoing total cuts (completed)', ''],
    ['Total sales to date (RM)', ''],
    ['Net profit to date (RM)', ''],
    ['', '']
  ]);
  sh.getRange('B1').setFormula('=COUNTIFS(Bookings!$F:$F,"complete")');
  sh.getRange('B2').setFormula('=SUM(Bookings!$H:$H)');
  const lastRow = 6 + Math.max(months.length, 1);
  sh.getRange('B3').setFormula('=B2-SUM(D7:D' + lastRow + ')-SUM(E7:E' + lastRow + ')');
  sh.getRange('A1:A3').setFontWeight('bold');

  const head = ['Month', 'Completed cuts', 'Sales RM', 'Fixed costs RM', 'Variable costs RM', 'Net profit RM', 'No-show', 'Cancelled'];
  sh.getRange(6, 1, 1, head.length).setValues([head]).setFontWeight('bold');

  const rows = months.map(function (m, i) {
    const r = 7 + i;
    return [
      m,
      '=COUNTIFS(Bookings!$B:$B,A' + r + ',Bookings!$F:$F,"complete")',
      '=SUMIFS(Bookings!$H:$H,Bookings!$B:$B,A' + r + ')',
      '=Settings!$B$3',
      '=B' + r + '*Settings!$B$4',
      '=C' + r + '-D' + r + '-E' + r,
      '=COUNTIFS(Bookings!$B:$B,A' + r + ',Bookings!$F:$F,"no_show")',
      '=COUNTIFS(Bookings!$B:$B,A' + r + ',Bookings!$F:$F,"cancelled")'
    ];
  });
  // Keep months as text so "2026-12" is not turned into a date.
  sh.getRange(7, 1, Math.max(rows.length, 1), 1).setNumberFormat('@');
  if (rows.length) {
    // Month goes in as plain text; only the other columns are formulas.
    sh.getRange(7, 1, rows.length, 1).setValues(months.map(function (m) { return [m]; }));
    sh.getRange(7, 2, rows.length, head.length - 1).setFormulas(rows.map(function (r) { return r.slice(1); }));
  }
  sh.setFrozenRows(6);
}

function getSettings_() {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName('Settings') || ss.insertSheet('Settings');
  if (sh.getRange('A1').getValue() === '') {
    sh.getRange('A1:C5').setValues([
      ['From (YYYY-MM-DD)', FIRST_DAY, ''],
      ['To (YYYY-MM-DD, blank = today)', '', ''],
      ['Fixed costs per month (RM)', '', 'Type the total of all fixed costs for one month, e.g. rent, phone, software.'],
      ['Variable cost per completed cut (RM)', '', 'e.g. product or consumables per cut.'],
      ['', '', '']
    ]);
    sh.getRange('A1:A4').setFontWeight('bold');
  }
  const from = String(sh.getRange('B1').getValue() || FIRST_DAY).slice(0, 10);
  const toCell = sh.getRange('B2').getValue();
  const to = toCell ? String(toCell).slice(0, 10) : Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  return { from: from, to: to };
}

function writeSheet_(name, headers, rows, textCols) {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clear();
  // Columns listed in textCols stay as text (e.g. the month "2026-12").
  (textCols || []).forEach(function (c) { sh.getRange(1, c, sh.getMaxRows(), 1).setNumberFormat('@'); });
  const data = [headers].concat(rows);
  sh.getRange(1, 1, data.length, headers.length).setValues(data);
  sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  sh.setFrozenRows(1);
}

function api_(path) {
  const props = PropertiesService.getScriptProperties();
  const base = props.getProperty('API_URL');
  const key = props.getProperty('ADMIN_KEY');
  if (!base || !key) throw new Error('Set API_URL and ADMIN_KEY in Project Settings > Script properties.');
  const res = UrlFetchApp.fetch(base + path, { headers: { 'x-admin-key': key }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) {
    throw new Error('Server answered ' + res.getResponseCode() + ': ' + res.getContentText());
  }
  return JSON.parse(res.getContentText());
}

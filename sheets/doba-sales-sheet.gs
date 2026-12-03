// Doba sales sheet. Paste this whole file into Extensions > Apps Script of a NEW Google Sheet.
//
// Set two Script properties (Project Settings > Script properties):
//   API_URL    https://doba-app.onrender.com/api
//   ADMIN_KEY  the same admin key that is set as ADMIN_KEY on Render
//
// Then reload the sheet. A "Doba" menu appears: Refresh all.
// The "Settings" tab holds the date range (from / to, YYYY-MM-DD). Blank = 1 Dec 2026 to today.

const TZ = 'Asia/Kuala_Lumpur';
const FIRST_DAY = '2026-12-01';

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Doba').addItem('Refresh all', 'refreshAll').addToUi();
}

function refreshAll() {
  const settings = getSettings_();
  const q = '?from=' + settings.from + '&to=' + settings.to;

  const orders = api_('/admin/orders' + q);
  const sales = api_('/admin/sales' + q);
  const payouts = ['pending_approval', 'approved', 'paid'].reduce(function (all, status) {
    return all.concat(api_('/admin/payouts?status=' + status).map(function (p) { return [status, p]; }));
  }, []);

  writeSheet_('Orders',
    ['Date', 'Time', 'Barber', 'Spot', 'Customer', 'Status', 'Source', 'Order ID'],
    orders.map(function (o) { return [o.date, o.time, o.barber, o.spot, o.customerName, o.status, o.source, o.id]; }));

  writeSheet_('Sales',
    ['Date', 'Time', 'Barber', 'Spot', 'Customer', 'Month', 'Barber RM', 'Doba RM', 'Order ID'],
    sales.map(function (s) {
      return [s.date, s.time, s.barber, s.spot, s.customerName, s.month,
        s.barberAmountSen / 100, s.dobaAmountSen / 100, s.orderId];
    }));

  writeSheet_('Payouts',
    ['Status', 'Barber', 'Cycle date', 'Amount RM', 'Allowance RM', 'Payout ID'],
    payouts.map(function (x) {
      const p = x[1];
      return [x[0], p.barber, p.cycleDate, p.amount, p.allowance, p.id];
    }));

  writeSummary_(orders);
  SpreadsheetApp.getActive().toast('Refreshed ' + orders.length + ' orders, ' + sales.length + ' sales.', 'Doba', 5);
}

// Summary per barber, with formulas that read the Orders and Sales tabs,
// so the numbers stay right if you edit those rows.
function writeSummary_(orders) {
  const barbers = [];
  orders.forEach(function (o) {
    if (o.barber && barbers.indexOf(o.barber) === -1) barbers.push(o.barber);
  });
  barbers.sort();

  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName('Summary') || ss.insertSheet('Summary');
  sh.clear();
  const head = ['Barber', 'Complete', 'No-show', 'Cancelled', 'Barber RM', 'Doba RM'];
  const rows = barbers.map(function (name, i) {
    const r = i + 2;
    return [
      name,
      '=COUNTIFS(Orders!$C:$C,A' + r + ',Orders!$F:$F,"complete")',
      '=COUNTIFS(Orders!$C:$C,A' + r + ',Orders!$F:$F,"no_show")',
      '=COUNTIFS(Orders!$C:$C,A' + r + ',Orders!$F:$F,"cancelled")',
      '=SUMIFS(Sales!$G:$G,Sales!$C:$C,A' + r + ')',
      '=SUMIFS(Sales!$H:$H,Sales!$C:$C,A' + r + ')'
    ];
  });
  const total = barbers.length + 2;
  rows.push(['Total', '=SUM(B2:B' + (total - 1) + ')', '=SUM(C2:C' + (total - 1) + ')',
    '=SUM(D2:D' + (total - 1) + ')', '=SUM(E2:E' + (total - 1) + ')', '=SUM(F2:F' + (total - 1) + ')']);
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
  sh.getRange(2, 1, rows.length, head.length).setFormulas(rows);
  sh.setFrozenRows(1);
}

function getSettings_() {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName('Settings') || ss.insertSheet('Settings');
  if (sh.getRange('A1').getValue() === '') {
    sh.getRange('A1:B3').setValues([['From (YYYY-MM-DD)', FIRST_DAY], ['To (YYYY-MM-DD)', ''], ['Note', 'Leave To blank for today.']]);
    sh.getRange('A1:A2').setFontWeight('bold');
  }
  const from = String(sh.getRange('B1').getValue() || FIRST_DAY).slice(0, 10);
  const toCell = sh.getRange('B2').getValue();
  const to = toCell ? String(toCell).slice(0, 10) : Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  return { from: from, to: to };
}

function writeSheet_(name, headers, rows) {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clear();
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

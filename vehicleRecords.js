/*
 * Vehicle Records: the page itself. Read only: nothing here changes MyGeotab.
 * Inside MyGeotab it shows the real records from myGeotabData.js.
 * records.html shows the same real records outside MyGeotab, after signing in (signIn.js).
 * Opened anywhere else it shows the made-up data from demoData.js.
 */
(function () {
  'use strict';

  // Shown at the top right. On every update, put the same text here and in myGeotabData.js.
  var VERSION = 'Dec 30, 2026, 1:59 PM';
  // Only these people can open the page inside MyGeotab. These are MyGeotab user ids: never put names or emails here.
  // This keeps others out of the page only. What each person may see is still decided by MyGeotab.
  var ALLOWED_USERS = ['b5A'];
  var PAGE_SIZE = 100;
  var SAVED_KEY = 'vr-saved-views';
  var LOOK_KEY = 'vr-look';
  var FOLDER = ((document.currentScript && document.currentScript.src) || '').replace(/vehicleRecords\.js.*$/, '') || 'https://shimmysalczer.github.io/vehiclerecords/';
  var files = window.vrDownloads;
  var data = { vehicles: [], records: [] };
  var vehicleById = {};
  var started = false;
  var viewerUrls = null;

  // ---------- Small helpers ----------
  function id(name) { return document.getElementById(name); }
  // Builds an element. Text is always set as text, never as HTML, so records can't inject code.
  function make(tag, props, children) {
    var node = document.createElement(tag);
    Object.keys(props || {}).forEach(function (key) {
      var value = props[key];
      if (value === null || value === undefined || value === false) { return; }
      if (key === 'text') { node.textContent = value; }
      else if (key.slice(0, 2) === 'on') { node.addEventListener(key.slice(2), value); }
      else { node.setAttribute(key, value === true ? '' : value); }
    });
    (children || []).forEach(function (child) { if (child) { node.appendChild(child); } });
    return node;
  }
  function button(text, onclick, className) {
    return make('button', { type: 'button', class: className || 'vr-btn', text: text, onclick: onclick });
  }
  function say(text) { id('vr-status').textContent = text; }
  function money(value, currency) {
    if (value === null || value === undefined) { return ''; }
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' }).format(value);
  }
  function dayKey(date) {
    var d = new Date(date);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function showDate(iso) { return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: data.timeZone }); }
  function distance(value) { return value ? value.toLocaleString() + ' ' + data.distanceUnit : ''; }
  function modelName(v) { return [v.year, v.make, v.model].filter(Boolean).join(' '); }
  function sum(records) { return records.reduce(function (total, r) { return total + (r.cost || 0); }, 0); }
  function unique(list) { return Array.from(new Set(list.filter(Boolean))).sort(); }
  function plural(n, word) { return n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's'); }
  function compare(a, b) {
    var emptyA = a === null || a === undefined || a === '', emptyB = b === null || b === undefined || b === '';
    if (emptyA || emptyB) { return emptyA === emptyB ? 0 : (emptyA ? 1 : -1); }
    return typeof a === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true });
  }
  // sorts: [{ key, dir }] where dir is 1 or -1. Empty values stay last.
  function sortRows(rows, sorts, columns) {
    return rows.slice().sort(function (a, b) {
      for (var i = 0; i < sorts.length; i++) {
        var column = columns.find(function (c) { return c.key === sorts[i].key; });
        var x = column.get(a), y = column.get(b);
        var result = compare(x, y);
        if (result) { return (x === '' || x === null || y === '' || y === null) ? result : result * sorts[i].dir; }
      }
      return 0;
    });
  }

  // ---------- Columns ----------
  // get = the value used for sorting and downloads. show = how it looks on screen (optional).
  var RECORD_COLUMNS = [
    { key: 'date', label: 'Date', get: function (r) { return r.date; }, show: function (r) { return showDate(r.date); }, nowrap: true },
    { key: 'vehicle', label: 'Vehicle', get: function (r) { return vehicleById[r.vehicleId].name; }, nowrap: true },
    { key: 'type', label: 'Type', get: function (r) { return r.type; }, tag: true },
    { key: 'category', label: 'Category', get: function (r) { return r.category; }, nowrap: true },
    { key: 'vendor', label: 'Vendor', get: function (r) { return r.vendor; } },
    { key: 'cost', label: 'Cost', num: true, get: function (r) { return r.cost; }, show: function (r) { return money(r.cost, r.currency); } },
    { key: 'invoice', label: 'Invoice', get: function (r) { return r.file ? 'Yes' : 'No'; } },
    { key: 'status', label: 'Status', get: function (r) { return r.status; }, nowrap: true },
    { key: 'driver', label: 'Driver', get: function (r) { return r.driver; }, nowrap: true },
    { key: 'group', label: 'Group', get: function (r) { return vehicleById[r.vehicleId].group; } },
    { key: 'odometer', label: 'Odometer', num: true, get: function (r) { return r.odometer; }, show: function (r) { return distance(r.odometer); } },
    { key: 'severity', label: 'Severity', get: function (r) { return r.severity || null; }, show: function (r) { return ['', 'Possible', 'Minor', 'Major'][r.severity || 0]; } },
    { key: 'place', label: 'Place', get: function (r) { return r.place; } },
    { key: 'reference', label: 'Reference', get: function (r) { return r.reference; }, nowrap: true },
    { key: 'notes', label: 'What was done', get: function (r) { return r.notes; } }
  ];
  var VEHICLE_COLUMNS = [
    { key: 'name', label: 'Vehicle', get: function (v) { return v.name; }, nowrap: true },
    { key: 'model', label: 'Make and model', get: function (v) { return modelName(v); } },
    { key: 'plate', label: 'Plate', get: function (v) { return v.plate; } },
    { key: 'vin', label: 'VIN', get: function (v) { return v.vin; } },
    { key: 'group', label: 'Group', get: function (v) { return v.group; } },
    { key: 'last', label: 'Last service', get: function (v) { return v.last; }, show: function (v) { return v.last ? showDate(v.last) : 'None'; }, nowrap: true },
    { key: 'accidents', label: 'Accidents', num: true, get: function (v) { return v.accidents; } },
    { key: 'cost', label: 'Cost this year', num: true, get: function (v) { return v.costThisYear; }, show: function (v) { return money(v.costThisYear); } }
  ];
  var DEFAULT_COLUMNS = ['date', 'vehicle', 'category', 'vendor', 'cost', 'invoice', 'status', 'driver'];

  // ---------- What the user has chosen ----------
  function emptyFilters() {
    return { text: '', kind: '', vehicle: '', group: '', driver: '', vendor: '', from: quickDates('12months')[0], to: '', min: '', max: '', status: '', invoice: '' };
  }
  var view = 'vehicles';
  var filters = null;
  var sorts = [{ key: 'date', dir: -1 }];
  var columns = DEFAULT_COLUMNS.slice();
  var layout = 'split'; // or 'table'
  var page = 0;
  var vehicleSorts = [{ key: 'name', dir: 1 }];
  var vehicleText = '';

  function quickDates(choice) {
    var now = new Date(), y = now.getFullYear(), m = now.getMonth();
    var ranges = {
      month: [new Date(y, m, 1), now], lastMonth: [new Date(y, m - 1, 1), new Date(y, m, 0)],
      year: [new Date(y, 0, 1), now], lastYear: [new Date(y - 1, 0, 1), new Date(y - 1, 11, 31)],
      '12months': [new Date(y - 1, m, now.getDate()), now]
    };
    return ranges[choice] ? ranges[choice].map(dayKey) : ['', ''];
  }

  // ---------- Search and filters ----------
  function matches(r, f) {
    var v = vehicleById[r.vehicleId], day = r.day;
    if (f.kind && r.type !== f.kind && r.category !== f.kind) { return false; }
    if (f.vehicle && r.vehicleId !== f.vehicle) { return false; }
    if (f.group && v.groups.indexOf(f.group) < 0) { return false; }
    if (f.driver && r.driver !== f.driver) { return false; }
    if (f.vendor && r.vendor !== f.vendor) { return false; }
    if (f.status && r.status !== f.status) { return false; }
    if (f.from && day < f.from) { return false; }
    if (f.to && day > f.to) { return false; }
    if (f.min !== '' && (r.cost === null || r.cost < Number(f.min))) { return false; }
    if (f.max !== '' && (r.cost === null || r.cost > Number(f.max))) { return false; }
    if (f.invoice && (f.invoice === 'yes') !== Boolean(r.file)) { return false; }
    var text = [r.type, r.category, r.vendor, r.notes, r.driver, r.reference, r.place, r.status, v.name, v.plate, v.vin, v.make, v.model].join(' ').toLowerCase();
    return f.text.toLowerCase().split(/\s+/).every(function (word) { return text.indexOf(word) >= 0; });
  }
  function currentRecords() { return sortRows(data.records.filter(function (r) { return matches(r, filters); }), sorts, RECORD_COLUMNS); }

  // ---------- A sortable table, used by both lists ----------
  function table(rows, cols, currentSorts, onSort, onOpen, openLabel) {
    var head = make('tr', {}, cols.map(function (c) {
      var at = currentSorts.findIndex(function (s) { return s.key === c.key; });
      var arrow = at < 0 ? '' : (currentSorts[at].dir > 0 ? ' \u25B2' : ' \u25BC') + (currentSorts.length > 1 ? (at + 1) : '');
      return make('th', { scope: 'col', class: c.num ? 'vr-num' : null, 'aria-sort': at < 0 ? null : (currentSorts[at].dir > 0 ? 'ascending' : 'descending') }, [
        make('button', { type: 'button', 'data-sort': c.key, text: c.label + arrow, title: 'Sort. Hold Shift to sort by a second column.', onclick: function (e) { onSort(c.key, e.shiftKey); } })
      ]);
    }));
    var body = rows.map(function (row) {
      return make('tr', { onclick: function () { onOpen(row); } }, cols.map(function (c, i) {
        var text = c.show ? c.show(row) : c.get(row);
        var cell = make('td', { class: c.num ? 'vr-num' : (c.nowrap ? 'vr-nowrap' : null) });
        // The first cell is a real button, so the list also works from the keyboard.
        if (i === 0) {
          cell.appendChild(make('button', { type: 'button', class: 'vr-link', text: text, 'aria-label': openLabel(row), onclick: function (e) { e.stopPropagation(); onOpen(row); } }));
        } else if (c.tag) {
          cell.appendChild(make('span', { class: 'vr-tag vr-tag-' + text, text: text }));
        } else { cell.textContent = text === null ? '' : text; }
        return cell;
      }));
    });
    return make('div', { class: 'vr-scroll' }, [make('table', { class: 'vr-table' }, [make('thead', {}, [head]), make('tbody', {}, body)])]);
  }
  // Click sorts, clicking again reverses, Shift+click adds a second column.
  function nextSorts(current, key, shift) {
    var existing = current.find(function (s) { return s.key === key; });
    var next = { key: key, dir: existing ? -existing.dir : 1 };
    if (!shift) { return [next]; }
    if (existing) { return current.map(function (s) { return s.key === key ? next : s; }); }
    return current.slice(0, 1).concat(next);
  }
  function focusSort(root, key) { var b = root.querySelector('[data-sort="' + key + '"]'); if (b) { b.focus(); } }

  // ---------- Vehicles list ----------
  function renderVehicles() {
    var main = id('vr-main');
    var results = make('div', {});
    function update() {
      var words = vehicleText.toLowerCase().split(/\s+/);
      var rows = data.vehicles.filter(function (v) {
        var text = [v.name, v.plate, v.vin, v.group, v.year, v.make, v.model].join(' ').toLowerCase();
        return words.every(function (w) { return text.indexOf(w) >= 0; });
      });
      rows = sortRows(rows, vehicleSorts, VEHICLE_COLUMNS);
      results.textContent = '';
      results.appendChild(rows.length ? table(rows, VEHICLE_COLUMNS, vehicleSorts, function (key, shift) {
        vehicleSorts = nextSorts(vehicleSorts, key, shift); update(); focusSort(results, key);
      }, function (v) { renderVehicle(v, 'All'); }, function (v) { return 'Open ' + v.name; }) : make('p', { class: 'vr-empty', text: 'No vehicle matches that search.' }));
      say(plural(rows.length, 'vehicle'));
    }
    main.textContent = '';
    main.appendChild(make('section', { class: 'vr-card' }, [
      make('div', { class: 'vr-bar' }, [field('Search vehicles', make('input', { type: 'search', value: vehicleText, placeholder: 'Name, plate, VIN, group or model', oninput: function (e) { vehicleText = e.target.value; update(); } }), 'vr-grow')]),
      make('p', {}), results
    ]));
    update();
  }
  function field(label, input, className) {
    return make('label', { class: 'vr-field ' + (className || '') }, [make('span', { text: label }), input]);
  }

  // ---------- Split view: the list on the left, the chosen record on the right ----------
  function recordPanes(showVehicle) {
    var list = make('ul', { class: 'vr-list', 'aria-label': 'Records' });
    var detail = make('section', { class: 'vr-detail', 'aria-label': 'Chosen record' });
    var chosen = null;
    function blank() {
      chosen = null;
      detail.textContent = '';
      detail.appendChild(make('p', { class: 'vr-empty vr-muted', text: 'Choose a record on the left to see its vendor, details and invoice.' }));
    }
    function pick(r) {
      // On a narrow screen the right side is hidden, so the record opens in a window instead.
      if (!detail.offsetWidth) { openRecord(r); return; }
      chosen = r;
      list.querySelectorAll('button').forEach(function (b) {
        if (b.getAttribute('data-id') === r.id) { b.setAttribute('aria-current', 'true'); } else { b.removeAttribute('aria-current'); }
      });
      detail.textContent = '';
      detail.scrollTop = 0;
      drawRecord(r, detail);
    }
    // The right side is only cleared when its record is no longer in the list, so an open invoice stays open.
    function draw(rows) {
      if (!chosen || rows.indexOf(chosen) < 0) { blank(); }
      list.textContent = '';
      list.scrollTop = 0;
      rows.forEach(function (r) {
        var about = [r.vendor ? r.category : '', showVehicle ? vehicleById[r.vehicleId].name : '', showDate(r.date)].filter(Boolean).join(' \u00B7 ');
        list.appendChild(make('li', {}, [make('button', { type: 'button', 'data-id': r.id, 'aria-current': r === chosen ? 'true' : null, onclick: function () { pick(r); } }, [
          make('span', { class: 'vr-list-name', text: r.vendor || r.category }),
          make('span', { class: 'vr-num', text: money(r.cost, r.currency) }),
          make('span', { class: 'vr-muted vr-list-about', text: about }),
          r.file ? make('span', { class: 'vr-list-file', text: 'Invoice' }) : null
        ])]));
      });
    }
    return { root: make('div', { class: 'vr-panes' }, [list, detail]), draw: draw };
  }

  // ---------- One vehicle and its timeline ----------
  var TIMELINE_TABS = {
    All: function () { return true; },
    Services: function (r) { return r.type === 'Service' || r.type === 'Inspection'; },
    Invoices: function (r) { return Boolean(r.file); },
    Accidents: function (r) { return r.type === 'Accident'; },
    Inspections: function (r) { return r.type === 'Inspection'; },
    Fuel: function (r) { return r.type === 'Fuel'; }
  };
  function renderVehicle(v, tab) {
    var main = id('vr-main');
    var all = data.records.filter(function (r) { return r.vehicleId === v.id; }).sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    var shown = all.filter(TIMELINE_TABS[tab]);
    var panes = recordPanes(false);
    function fact(label, value) { return make('div', {}, [make('dt', { text: label }), make('dd', { text: value })]); }
    main.textContent = '';
    main.appendChild(button('\u2190 All vehicles', function () { go('vehicles'); }, 'vr-link'));
    main.appendChild(make('section', { class: 'vr-card' }, [
      make('h2', { class: 'vr-h2', text: v.name }),
      make('div', { class: 'vr-muted', text: modelName(v) }),
      make('dl', { class: 'vr-facts' }, [fact('Plate', v.plate), fact('VIN', v.vin), fact('Group', v.group), fact('Odometer', distance(v.odometer) || 'Unknown'), fact('Accidents', String(v.accidents)), fact('Cost this year', money(v.costThisYear))])
    ]));
    main.appendChild(make('section', { class: 'vr-card' }, [
      make('div', { class: 'vr-nav', role: 'group', 'aria-label': 'Show', style: 'flex-wrap:wrap' }, Object.keys(TIMELINE_TABS).map(function (name) {
        return make('button', { type: 'button', class: 'vr-tab', 'data-tab': name, 'aria-pressed': String(name === tab), text: name + ' (' + all.filter(TIMELINE_TABS[name]).length + ')', onclick: function () {
          renderVehicle(v, name); main.querySelector('[data-tab="' + name + '"]').focus();
        } });
      })),
      shown.length ? panes.root : make('p', { class: 'vr-empty', text: 'Nothing of this kind for this vehicle.' })
    ]));
    panes.draw(shown);
    say(plural(shown.length, 'record') + ', total ' + money(sum(shown)));
  }

  // ---------- All records ----------
  function savedViews() { try { return JSON.parse(localStorage.getItem(SAVED_KEY)) || {}; } catch (e) { return {}; } }
  function storeViews(views) {
    try { localStorage.setItem(SAVED_KEY, JSON.stringify(views)); return true; } catch (e) { say('This browser does not allow saved views.'); return false; }
  }

  function renderRecords() {
    var main = id('vr-main');
    var results = { bar: make('div', { class: 'vr-totals' }), table: make('div', {}), panes: recordPanes(true), foot: make('div', {}) };
    var moreInUse = ['vehicle', 'group', 'driver', 'status', 'invoice', 'min', 'max'].some(function (key) { return filters[key] !== ''; });
    function changed() { page = 0; drawResults(results); }
    function select(label, key, options) {
      var input = make('select', { onchange: function (e) { filters[key] = e.target.value; changed(); } }, [make('option', { value: '', text: 'All' })].concat(options.map(function (o) {
        return make('option', { value: o[0], text: o[1] });
      })));
      input.value = filters[key];
      return field(label, input);
    }
    function input(label, key, type, className) {
      return field(label, make('input', { type: type, value: filters[key], min: type === 'number' ? '0' : null, oninput: function (e) { filters[key] = e.target.value; changed(); } }), className);
    }
    function same(list) { return list.map(function (x) { return [x, x]; }); }
    var recs = data.records;

    var quick = make('select', { onchange: function (e) {
      if (!e.target.value) { return; }
      var range = quickDates(e.target.value); filters.from = range[0]; filters.to = range[1]; page = 0; renderRecords();
    } }, [['', 'Choose'], ['month', 'This month'], ['lastMonth', 'Last month'], ['year', 'This year'], ['lastYear', 'Last year'], ['12months', 'Last 12 months'], ['any', 'Any date']].map(function (o) { return make('option', { value: o[0], text: o[1] }); }));

    var views = savedViews();
    var viewPicker = make('select', { onchange: function (e) {
      var v = views[e.target.value]; if (!v) { return; }
      filters = Object.assign(emptyFilters(), v.filters); sorts = v.sorts; columns = v.columns; layout = v.layout || layout; page = 0; renderRecords(); say('Opened the view.');
    } }, [make('option', { value: '', text: Object.keys(views).length ? 'Choose' : 'None saved yet' })].concat(Object.keys(views).map(function (n) { return make('option', { value: n, text: n }); })));
    var viewName = make('input', { type: 'text', maxlength: '60', placeholder: 'e.g. Inspections last year' });

    main.textContent = '';
    main.appendChild(make('section', { class: 'vr-card' }, [
      make('div', { class: 'vr-bar' }, [
        input('Search everything', 'text', 'search', 'vr-grow'),
        select('Type', 'kind', [['Service', 'All services'], ['Accident', 'All accidents'], ['Fuel', 'All fuel']].concat(same(unique(recs.filter(function (r) { return r.type !== 'Fuel'; }).map(function (r) { return r.category; }))))),
        select('Vendor', 'vendor', same(unique(recs.map(function (r) { return r.vendor; })))),
        field('Quick dates', quick), input('From', 'from', 'date'), input('To', 'to', 'date'),
        button('Clear filters', function () { filters = emptyFilters(); page = 0; renderRecords(); })
      ]),
      make('details', { open: moreInUse }, [make('summary', { text: 'More filters' }), make('div', { class: 'vr-bar', style: 'margin-top:12px' }, [
        select('Vehicle', 'vehicle', data.vehicles.map(function (v) { return [v.id, v.name]; })),
        select('Group', 'group', same(unique(data.vehicles.reduce(function (all, v) { return all.concat(v.groups); }, [])))),
        select('Driver', 'driver', same(unique(recs.map(function (r) { return r.driver; })))),
        select('Status', 'status', same(unique(recs.map(function (r) { return r.status; })))),
        select('Invoice', 'invoice', [['yes', 'Has invoice'], ['no', 'No invoice']]),
        input('Cost from', 'min', 'number', 'vr-short'), input('Cost to', 'max', 'number', 'vr-short')
      ])]),
      make('details', {}, [
        make('summary', { text: 'Columns and saved views' }),
        make('p', { class: 'vr-muted', style: 'margin:10px 0 0', text: 'Columns are used in the table and in the Excel and CSV files.' }),
        columnPicker(results),
        make('div', { class: 'vr-bar', style: 'margin-top:12px' }, [
          field('Open a saved view', viewPicker), field('Save what you see as', viewName),
          button('Save view', function () {
            var name = viewName.value.trim();
            if (!name) { say('Type a name for the view first.'); viewName.focus(); return; }
            var all = savedViews(); all[name] = { filters: filters, sorts: sorts, columns: columns, layout: layout };
            if (storeViews(all)) { renderRecords(); say('Saved "' + name + '" in this browser.'); }
          }),
          button('Delete chosen view', function () {
            if (!viewPicker.value) { say('Choose a saved view first.'); return; }
            var all = savedViews(), name = viewPicker.value; delete all[name];
            if (storeViews(all)) { renderRecords(); say('Deleted the saved view "' + name + '".'); }
          })
        ])
      ])
    ]));
    main.appendChild(make('section', { class: 'vr-card' }, [results.bar, results.table, results.panes.root, results.foot]));
    drawResults(results);
  }

  var SORT_CHOICES = [['date', -1, 'Newest first'], ['date', 1, 'Oldest first'], ['cost', -1, 'Highest cost'], ['cost', 1, 'Lowest cost'], ['vendor', 1, 'Vendor A to Z'], ['vehicle', 1, 'Vehicle A to Z']];
  function sortPicker(root) {
    var now = sorts.length === 1 ? SORT_CHOICES.findIndex(function (s) { return s[0] === sorts[0].key && s[1] === sorts[0].dir; }) : -1;
    var picker = make('select', { 'aria-label': 'Sort', class: 'vr-sort', onchange: function (e) {
      var s = SORT_CHOICES[e.target.value]; if (!s) { return; }
      sorts = [{ key: s[0], dir: s[1] }]; page = 0; drawResults(root); root.bar.querySelector('.vr-sort').focus();
    } }, (now < 0 ? [make('option', { value: '', text: 'Sorted by column' })] : []).concat(SORT_CHOICES.map(function (s, i) { return make('option', { value: String(i), text: s[2] }); })));
    picker.value = now < 0 ? '' : String(now);
    return picker;
  }
  function layoutPicker(root) {
    return make('span', { class: 'vr-switch', role: 'group', 'aria-label': 'Layout' }, [['split', 'Split view'], ['table', 'Table']].map(function (o) {
      return make('button', { type: 'button', 'data-layout': o[0], 'aria-pressed': String(layout === o[0]), text: o[1], onclick: function () {
        layout = o[0]; drawResults(root); root.bar.querySelector('[data-layout="' + o[0] + '"]').focus();
      } });
    }));
  }

  // Tick a column to show it. Drag it, or use the arrows, to change the order.
  function columnPicker(results) {
    var list = make('ul', { class: 'vr-columns' });
    function move(key, to) {
      var from = columns.indexOf(key);
      if (from < 0 || to < 0 || to >= columns.length) { return; }
      columns.splice(to, 0, columns.splice(from, 1)[0]); draw(); drawResults(results);
    }
    function draw() {
      list.textContent = '';
      var keys = columns.concat(RECORD_COLUMNS.map(function (c) { return c.key; }).filter(function (k) { return columns.indexOf(k) < 0; }));
      keys.forEach(function (key) {
        var c = RECORD_COLUMNS.find(function (x) { return x.key === key; });
        var on = columns.indexOf(key) >= 0;
        var box = make('input', { type: 'checkbox', checked: on, onchange: function () {
          if (on && columns.length === 1) { box.checked = true; say('Keep at least one column.'); return; }
          if (on) { columns.splice(columns.indexOf(key), 1); } else { columns.push(key); }
          draw(); drawResults(results);
        } });
        list.appendChild(make('li', {
          draggable: on ? 'true' : null,
          ondragstart: function (e) { e.dataTransfer.setData('text/plain', key); },
          ondragover: function (e) { if (on) { e.preventDefault(); } },
          ondrop: function (e) { e.preventDefault(); move(e.dataTransfer.getData('text/plain'), columns.indexOf(key)); }
        }, [
          make('label', {}, [box, make('span', { text: ' ' + c.label })]),
          on ? make('button', { type: 'button', text: '\u2190', 'aria-label': 'Move ' + c.label + ' left', onclick: function () { move(key, columns.indexOf(key) - 1); } }) : null,
          on ? make('button', { type: 'button', text: '\u2192', 'aria-label': 'Move ' + c.label + ' right', onclick: function () { move(key, columns.indexOf(key) + 1); } }) : null
        ]));
      });
    }
    draw();
    return list;
  }

  function drawResults(root) {
    var rows = currentRecords();
    var withFile = rows.filter(function (r) { return r.file; });
    var cols = columns.map(function (key) { return RECORD_COLUMNS.find(function (c) { return c.key === key; }); });
    var pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    var pageRows = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    var split = layout === 'split';
    root.bar.textContent = ''; root.table.textContent = ''; root.foot.textContent = '';
    root.panes.root.hidden = !split || !rows.length;
    root.panes.draw(split ? pageRows : []);
    if (!rows.length) {
      root.foot.appendChild(make('p', { class: 'vr-empty', text: 'No records match. Try a wider date range or clear the filters.' }));
      say('No records'); return;
    }
    if (!split) {
      root.table.appendChild(table(pageRows, cols, sorts, function (key, shift) {
        sorts = nextSorts(sorts, key, shift); page = 0; drawResults(root); focusSort(root.table, key);
      }, openRecord, function (r) { return 'Open ' + r.category + ', ' + vehicleById[r.vehicleId].name + ', ' + showDate(r.date); }));
    }

    var zipButton = button('Download ' + plural(withFile.length, 'invoice') + ' (ZIP)', function () { downloadZip(withFile, zipButton); });
    zipButton.disabled = !withFile.length;
    var prev = button('Previous', function () { page--; drawResults(root); }), next = button('Next', function () { page++; drawResults(root); });
    prev.disabled = page === 0; next.disabled = page >= pages - 1;
    [
      make('span', {}, [make('strong', { text: plural(rows.length, 'record') })]),
      make('span', {}, [make('span', { text: 'Total ' }), make('strong', { text: money(sum(rows)) })]),
      make('span', { class: 'vr-spacer' }),
      sortPicker(root), layoutPicker(root),
      button('Excel', function () { deliver(files.xlsx(sheet(rows, cols)), 'vehicle_records.xlsx'); say('Excel file made.'); }),
      button('CSV', function () { deliver(files.csv(sheet(rows, cols)), 'vehicle_records.csv'); say('CSV file made.'); }),
      zipButton
    ].forEach(function (part) { root.bar.appendChild(part); });
    if (pages > 1) { root.foot.appendChild(make('div', { class: 'vr-pages' }, [prev, make('span', { text: 'Page ' + (page + 1) + ' of ' + pages }), next])); }
    root.foot.appendChild(make('details', {}, [make('summary', { text: 'Totals by category and vehicle' }), summary(rows)]));
    say('');
  }

  // One row per vehicle and category, highest cost first.
  function summary(rows) {
    var groups = {};
    rows.forEach(function (r) {
      var key = r.vehicleId + '|' + r.category;
      groups[key] = groups[key] || { vehicle: vehicleById[r.vehicleId].name, category: r.category, count: 0, cost: 0 };
      groups[key].count++; groups[key].cost += r.cost || 0;
    });
    var list = Object.keys(groups).map(function (k) { return groups[k]; }).sort(function (a, b) { return b.cost - a.cost; });
    return make('div', { class: 'vr-scroll' }, [make('table', { class: 'vr-table', style: 'margin-top:10px' }, [
      make('thead', {}, [make('tr', {}, ['Vehicle', 'Category', 'Records', 'Cost'].map(function (t, i) { return make('th', { scope: 'col', class: i > 1 ? 'vr-num' : null, style: 'padding:9px 12px', text: t }); }))]),
      make('tbody', {}, list.map(function (g) {
        return make('tr', { style: 'cursor:default' }, [make('td', { text: g.vehicle }), make('td', { text: g.category }), make('td', { class: 'vr-num', text: g.count }), make('td', { class: 'vr-num', text: money(g.cost) })]);
      }))
    ])]);
  }

  // ---------- Downloads ----------
  // Phones and tablets can't show a PDF inside the page, and often ignore a download that starts by itself.
  function onPhone() {
    return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || Boolean(window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);
  }
  // Buttons for one finished file on a phone. Each works from the person's own tap, which phones require.
  function phoneButtons(blob, name, url, canOpen) {
    var message = make('p', { class: 'vr-muted', role: 'status' });
    var shared = null;
    try {
      var file = new File([blob], name, { type: blob.type });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { shared = file; }
    } catch (e) { /* this phone can't share files: the other buttons remain */ }
    function link(text, className, props) {
      return make('a', Object.assign({ href: url, class: className, text: text, style: 'display:inline-flex;align-items:center;min-height:44px;text-decoration:none' }, props));
    }
    return make('div', {}, [
      make('div', { style: 'display:flex;flex-wrap:wrap;gap:10px' }, [
        canOpen ? link('Open', 'vr-btn vr-primary', { target: '_blank', rel: 'opener' }) : null,
        shared ? make('button', { type: 'button', class: 'vr-btn', style: 'min-height:44px', text: 'Save or share', onclick: function () {
          message.textContent = '';
          navigator.share({ files: [shared] }).catch(function (error) {
            if (error.name !== 'AbortError') { message.textContent = 'This phone could not share the file. Try Download.'; } // AbortError: the person closed the share menu.
          });
        } }) : null,
        link('Download', 'vr-btn', { download: name })
      ]), message
    ]);
  }
  // Hands over a finished file: a normal download on a computer, a window with buttons on a phone.
  function deliver(blob, name) {
    if (!onPhone()) { files.save(blob, name); return; }
    var url = URL.createObjectURL(blob);
    var box = make('dialog', { class: 'vr-dialog', 'aria-label': 'Your file is ready' }, [
      make('h2', { class: 'vr-h2', text: 'Your file is ready' }), make('p', { text: name }),
      phoneButtons(blob, name, url, false),
      make('div', { class: 'vr-dialog-close' }, [button('Close', function () { box.close(); })])
    ]);
    box.addEventListener('close', function () {
      box.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000); // A download may still be running.
    });
    id('vehicleRecords').appendChild(box);
    box.showModal();
  }
  function sheet(rows, cols) {
    return [cols.map(function (c) { return c.label; })].concat(rows.map(function (r) {
      return cols.map(function (c) { return c.key === 'date' ? r.day : (c.key === 'severity' ? c.show(r) : c.get(r)); });
    }));
  }
  // Works out the kind of file from its first bytes, because a name can be missing or wrong.
  function fileKind(bytes) {
    var start = String.fromCharCode.apply(null, bytes.slice(0, 12));
    if (start.slice(0, 4) === '%PDF') { return ['pdf', 'application/pdf']; }
    if (start.slice(1, 4) === 'PNG') { return ['png', 'image/png']; }
    if (bytes[0] === 255 && bytes[1] === 216) { return ['jpg', 'image/jpeg']; }
    if (start.slice(0, 3) === 'GIF') { return ['gif', 'image/gif']; }
    if (start.slice(8, 12) === 'WEBP') { return ['webp', 'image/webp']; }
    if (start.slice(4, 8) === 'ftyp') { return ['mp4', 'video/mp4']; }
    return ['bin', 'application/octet-stream'];
  }
  function fileName(r, bytes) {
    return [vehicleById[r.vehicleId].name, r.day, r.category, r.vendor].map(function (part) {
      return String(part || 'unknown').replace(/[^A-Za-z0-9-]+/g, '-');
    }).join('_') + '.' + fileKind(bytes)[0];
  }
  // Gives back one attached file as bytes: from MyGeotab, or a made-up invoice in the demo.
  function loadInvoice(r, file) {
    if (data.loadFile) { return data.loadFile(file); }
    var v = vehicleById[r.vehicleId];
    return Promise.resolve(files.pdf([
      { text: r.vendor, size: 22, y: 710, bold: true }, { text: 'SAMPLE INVOICE - NOT REAL', size: 11, y: 688 },
      { text: 'Invoice: ' + r.reference, size: 13, y: 640 }, { text: 'Date: ' + showDate(r.date), size: 13, y: 618 },
      { text: 'Vehicle: ' + v.name + ' (' + v.plate + ')', size: 13, y: 596 }, { text: 'Odometer: ' + r.odometer.toLocaleString() + ' mi', size: 13, y: 574 },
      { text: r.category, size: 14, y: 520, bold: true }, { text: r.notes, size: 13, y: 498 },
      { text: 'Total: ' + money(r.cost, r.currency), size: 18, y: 440, bold: true }
    ]));
  }
  function downloadZip(rows, zipButton) {
    var out = [], used = {}, list = [], failed = 0;
    var tasks = rows.reduce(function (all, r) { return all.concat(r.files.map(function (file) { return { r: r, file: file }; })); }, []);
    zipButton.disabled = true;
    // One at a time, with a short pause every 10, so the page stays responsive.
    tasks.reduce(function (chain, task, i) {
      var r = task.r;
      return chain.then(function () {
        if (!data.loadFile && i % 10) { return; }
        say('Collecting invoices: ' + i + ' of ' + tasks.length);
        // Geotab allows 240 files a minute, so real files are spaced out.
        return new Promise(function (done) { setTimeout(done, data.loadFile ? 260 : 0); });
      }).then(function () { return loadInvoice(r, task.file); }).then(function (bytes) {
        var name = fileName(r, bytes), dot = name.lastIndexOf('.'), base = name.slice(0, dot), end = name.slice(dot), n = 2;
        while (used[name]) { name = base + '_' + n++ + end; }
        used[name] = true;
        out.push({ name: name, data: bytes });
        list.push([name, vehicleById[r.vehicleId].name, r.day, r.category, r.vendor, r.cost, r.reference]);
      }).catch(function () {
        failed++;
        list.push(['COULD NOT BE DOWNLOADED', vehicleById[r.vehicleId].name, r.day, r.category, r.vendor, r.cost, r.reference]);
      });
    }, Promise.resolve()).then(function () {
      if (failed === tasks.length) { throw new Error('none'); }
      return files.xlsx([['File', 'Vehicle', 'Date', 'Category', 'Vendor', 'Cost', 'Reference']].concat(list)).arrayBuffer();
    }).then(function (excel) {
      out.push({ name: 'invoice_list.xlsx', data: new Uint8Array(excel) });
      deliver(files.zip(out), 'invoices.zip');
      say('ZIP made with ' + plural(tasks.length - failed, 'file') + ' and an Excel list.' + (failed ? ' ' + failed + ' could not be downloaded; the list shows which.' : ''));
    }).catch(function () { say('None of the invoices could be downloaded, so no ZIP was made.'); }).then(function () { zipButton.disabled = false; });
  }

  // ---------- One record, with its invoice ----------
  // In a window: used by the table, and by the split view on narrow screens.
  function openRecord(r) {
    var dialog = id('vr-dialog');
    dialog.textContent = '';
    dialog.appendChild(make('div', { class: 'vr-dialog-close' }, [button('Close', function () { dialog.close(); })]));
    drawRecord(r, dialog, 'vr-dialog-title');
    dialog.showModal();
  }
  // The record's details as a list. Used by both looks.
  function factList(r) {
    function fact(label, value) { return value ? make('div', {}, [make('dt', { text: label }), make('dd', {}, [typeof value === 'string' ? document.createTextNode(value) : value])]) : null; }
    var map = r.lat === null ? null : make('a', { href: 'https://www.google.com/maps?q=' + r.lat + ',' + r.lng, target: '_blank', rel: 'noopener noreferrer', text: r.place + ' (open map)' });
    return make('dl', { class: 'vr-facts' }, [
      fact('Vendor', r.vendor || 'Not entered'), fact('Date', showDate(r.date)), fact('Status', r.status), fact('Driver', r.driver),
      fact('Odometer', distance(r.odometer)), fact('Reference', r.reference), fact('Time', new Date(r.date).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: data.timeZone })),
      fact('Severity', ['', 'Possible', 'Minor', 'Major'][r.severity || 0]), fact('Place', map), fact('Details', r.notes)
    ]);
  }
  // Frees the files that were being shown.
  function clearViewer() {
    if (viewerUrls) { viewerUrls.forEach(function (u) { URL.revokeObjectURL(u); }); }
    viewerUrls = [];
  }
  // Draws the record into the right side of the split view, or into the window.
  function drawRecord(r, root, titleId) {
    var v = vehicleById[r.vehicleId];
    var viewer = make('div', {});
    [
      make('div', { class: 'vr-record-head' }, [
        make('div', {}, [
          make('div', { class: 'vr-muted', text: 'Vehicle' }),
          make('h2', { class: 'vr-record-title', id: titleId, text: v.name }),
          make('div', {}, [make('span', { class: 'vr-tag vr-tag-' + r.type, text: r.category })])
        ]),
        make('div', { class: 'vr-record-cost', text: money(r.cost, r.currency) })
      ]),
      factList(r), viewer
    ].forEach(function (part) { root.appendChild(part); });
    clearViewer();
    if (r.file) {
      r.files.forEach(function (file) { showFile(r, file, viewer); });
    } else {
      viewer.appendChild(make('div', { class: 'vr-nofile vr-muted', text: r.type === 'Accident' ? 'No photos or documents are attached.' : 'No invoice is attached to this record.' }));
    }
  }
  // Opens one file and shows it, with a download button.
  function showFile(r, file, root) {
    var box = make('div', {}, [make('p', { class: 'vr-nofile vr-muted', text: 'Opening the file\u2026' })]);
    root.appendChild(box);
    loadInvoice(r, file).then(function (bytes) {
      if (!box.isConnected) { return; } // Something else was chosen while this file was loading.
      var kind = fileKind(bytes), blob = new Blob([bytes], { type: kind[1] }), url = URL.createObjectURL(blob);
      viewerUrls.push(url);
      box.textContent = '';
      if (onPhone()) {
        box.appendChild(phoneButtons(blob, fileName(r, bytes), url, kind[0] !== 'bin'));
        if (kind[0] === 'pdf') { return; }
      } else { box.appendChild(make('p', {}, [button(kind[0] === 'pdf' ? 'Download invoice' : 'Download file', function () { files.save(blob, fileName(r, bytes)); }, 'vr-btn vr-primary')])); }
      if (kind[0] === 'pdf') { box.appendChild(make('iframe', { class: 'vr-viewer', src: url, title: 'Invoice ' + r.reference })); }
      else if (kind[1].slice(0, 5) === 'image') { box.appendChild(make('img', { src: url, alt: 'Attached photo: ' + file.name, style: 'max-width:100%' })); }
      else if (kind[0] === 'mp4') { box.appendChild(make('video', { src: url, controls: true, style: 'max-width:100%' })); }
      else { box.appendChild(make('p', { class: 'vr-nofile', text: 'This kind of file can only be downloaded.' })); }
    }).catch(function (error) {
      box.textContent = '';
      box.appendChild(make('p', { class: 'vr-nofile', text: 'This file could not be opened here. You can still open it from the work order in MyGeotab. Message for Claude: ' + error.message }));
    });
  }

  // ---------- Old model and new model ----------
  // The new model lives in newLook.js and newLook.css, which are fetched the first time it is used.
  var look = 'old', newLookFiles = null;
  try { look = localStorage.getItem(LOOK_KEY) === 'new' ? 'new' : 'old'; } catch (e) { /* not remembered in this browser */ }
  function loadNewLook() {
    function add(tag, props) {
      return new Promise(function (resolve, reject) {
        document.head.appendChild(make(tag, Object.assign({ onload: resolve, onerror: function () { reject(new Error('newLook')); } }, props)));
      });
    }
    if (!newLookFiles) {
      var fresh = '?t=' + Date.now();
      add('link', { rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Funnel+Display:wght@400;500&family=Funnel+Sans:wght@400;500&display=swap' }).catch(function () { /* a normal font is used instead */ });
      newLookFiles = Promise.all([add('link', { rel: 'stylesheet', href: FOLDER + 'newLook.css' + fresh }), add('script', { src: FOLDER + 'newLook.js' + fresh })]);
    }
    return newLookFiles;
  }
  // Shows the chosen look: colors at once, and the records too if they are already loaded.
  function showLook() {
    var root = id('vehicleRecords');
    if (!root) { return; }
    function apply() {
      root.classList.toggle('vr-new', look === 'new');
      root.querySelectorAll('[data-look]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-look') === look)); });
      if (filters) { go(view); }
    }
    if (look === 'old') { apply(); return; }
    loadNewLook().then(apply, function () {
      newLookFiles = null; look = 'old'; apply();
      if (id('vr-status')) { say('The new model could not be loaded, so the old model is shown. Check that newLook.js and newLook.css were uploaded.'); }
    });
  }
  function chooseLook(name) {
    look = name;
    try { localStorage.setItem(LOOK_KEY, name); } catch (e) { /* not remembered in this browser */ }
    showLook();
  }
  function lookSwitch() {
    return make('span', { class: 'vr-switch', role: 'group', 'aria-label': 'Model', style: 'margin-bottom:10px' }, [['old', 'Old model'], ['new', 'New model']].map(function (o) {
      return make('button', { type: 'button', 'data-look': o[0], 'aria-pressed': String(look === o[0]), text: o[1], onclick: function () { chooseLook(o[0]); } });
    }));
  }
  // What newLook.js may use from this file.
  function tools() {
    return {
      data: data, vehicleById: vehicleById, make: make, button: button, say: say, money: money, showDate: showDate, distance: distance, modelName: modelName,
      sum: sum, unique: unique, plural: plural, quickDates: quickDates, factList: factList, showFile: showFile, clearViewer: clearViewer, downloadZip: downloadZip,
      find: function (chosen, order) {
        var f = Object.assign(emptyFilters(), chosen);
        return sortRows(data.records.filter(function (r) { return matches(r, f); }), order, RECORD_COLUMNS);
      },
      excel: function (rows) {
        deliver(files.xlsx(sheet(rows, columns.map(function (key) { return RECORD_COLUMNS.find(function (c) { return c.key === key; }); }))), 'vehicle_records.xlsx');
        say('Excel file made.');
      }
    };
  }

  // ---------- Starting up ----------
  function go(name) {
    view = name;
    document.querySelectorAll('#vehicleRecords .vr-tab[data-view]').forEach(function (b) {
      if (b.getAttribute('data-view') === view) { b.setAttribute('aria-current', 'page'); } else { b.removeAttribute('aria-current'); }
    });
    if (look === 'new' && window.vrNewLook) { window.vrNewLook(id('vr-main'), tools()); }
    else if (view === 'vehicles') { renderVehicles(); } else { renderRecords(); }
  }
  // Puts loaded data on the page and works out the per-vehicle numbers.
  function use(loaded) {
    data = loaded;
    data.distanceUnit = data.distanceUnit || 'mi';
    vehicleById = {};
    var toDay;
    try { toDay = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: data.timeZone }); }
    catch (e) { data.timeZone = undefined; toDay = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }); }
    var year = String(new Date().getFullYear());
    data.vehicles.forEach(function (v) { vehicleById[v.id] = v; v.groups = v.groups || [v.group]; v.last = ''; v.accidents = 0; v.costThisYear = 0; });
    data.records.forEach(function (r) {
      var v = vehicleById[r.vehicleId];
      r.day = toDay.format(new Date(r.date));
      r.files = r.files || (r.file ? [r.file] : []);
      if ((r.type === 'Service' || r.type === 'Inspection') && r.date > v.last) { v.last = r.date; }
      if (r.type === 'Accident') { v.accidents++; }
      if (r.day.slice(0, 4) === year) { v.costThisYear += r.cost || 0; }
    });
    filters = filters || emptyFilters();
    go(view);
  }
  function note(text) { id('vr-demo').textContent = text; id('vr-demo').hidden = !text; }
  // Shows when this version was made, or which files are still from another version.
  function showVersion() {
    var old = [];
    if (!window.vrStart) { old.push('vehicleRecords.html'); }
    if (window.vrDataVersion !== VERSION) { old.push('myGeotabData.js'); }
    id('vr-version').textContent = old.length ? 'Update not complete: ' + old.join(' and ') + (old.length > 1 ? ' do' : ' does') + ' not match vehicleRecords.js' : 'Last updated ' + VERSION;
  }
  // The page's frame is made here, not in vehicleRecords.html, so that file never needs to change.
  function buildFrame() {
    var root = id('vehicleRecords');
    root.textContent = '';
    [
      make('header', { class: 'vr-header' }, [
        make('h1', { class: 'vr-title', text: 'Vehicle Records' }),
        make('nav', { class: 'vr-nav', 'aria-label': 'Views' }, [
          make('button', { type: 'button', class: 'vr-tab', 'data-view': 'vehicles', text: 'Vehicles' }),
          make('button', { type: 'button', class: 'vr-tab', 'data-view': 'records', text: 'All records' })
        ]),
        make('span', { id: 'vr-version', class: 'vr-muted', style: 'margin-left:auto' }),
        lookSwitch(),
        window.vrSignIn ? button('Sign out', function () { window.location.reload(); }) : null // The session is only in memory, so a reload ends it.
      ]),
      make('p', { id: 'vr-demo', class: 'vr-demo', hidden: true }),
      make('main', { id: 'vr-main', class: 'vr-main' }),
      make('p', { id: 'vr-status', class: 'vr-status', role: 'status', 'aria-live': 'polite' }),
      make('dialog', { id: 'vr-dialog', class: 'vr-dialog', 'aria-labelledby': 'vr-dialog-title' })
    ].forEach(function (part) { root.appendChild(part); });
  }
  function wire() {
    if (started) { return; }
    started = true;
    buildFrame();
    showVersion();
    showLook();
    document.querySelectorAll('#vehicleRecords .vr-tab[data-view]').forEach(function (b) {
      b.addEventListener('click', function () { if (filters) { go(b.getAttribute('data-view')); } });
    });
  }
  function startDemo() {
    if (started || !id('vehicleRecords')) { return; }
    wire();
    use(window.vrDemoData());
    note('Demo: every vehicle, person, shop and cost here is made up.');
  }

  // Loads the real records. Runs again only when the group picker at the top of MyGeotab changes.
  var loadedFor = null, loadNumber = 0;
  function startReal(api, state) {
    wire();
    var groups = [];
    try { groups = state.getGroupFilter() || []; } catch (e) { /* no group picker: show everything allowed */ }
    var key = JSON.stringify(groups.map(function (g) { return g.id || g; }).sort());
    if (key === loadedFor) { return; }
    loadedFor = key;
    var mine = ++loadNumber;
    var waiting = make('p', { class: 'vr-card vr-empty', role: 'status', text: 'Loading your records\u2026' });
    id('vr-main').textContent = '';
    id('vr-main').appendChild(waiting);
    note(''); say('');
    Promise.resolve().then(function () { return window.vrMyUserId(api); }).then(function (who) {
      if (ALLOWED_USERS.indexOf(who) < 0) { return null; } // Nothing is loaded for anyone else.
      return window.vrLoadMyGeotab(api, groups, function (text) { waiting.textContent = text; });
    }).then(function (loaded) {
      if (mine !== loadNumber) { return; } // A newer load has started.
      if (!loaded) { filters = null; data = { vehicles: [], records: [] }; waiting.textContent = 'You don\u2019t have access to Vehicle Records.'; return; }
      use(loaded);
      note(loaded.warnings.join(' '));
    }).catch(function (error) {
      if (mine !== loadNumber) { return; }
      loadedFor = null;
      waiting.textContent = 'Your vehicles could not be loaded. Message for Claude: ' + ((error && error.message) || error);
      waiting.appendChild(make('p', {}, [button('Try again', function () { startReal(api, state); })]));
    });
  }

  // MyGeotab looks for this exact name.
  var insideMyGeotab = window.vrStart ? window.vrStart.insideMyGeotab : typeof window.geotab !== 'undefined';
  window.geotab = window.geotab || {};
  window.geotab.addin = window.geotab.addin || {};
  window.geotab.addin.vehicleRecords = function () {
    return {
      initialize: function (api, state, callback) { startReal(api, state); callback(); },
      focus: function (api, state) { startReal(api, state); },
      blur: function () { var d = id('vr-dialog'); if (d && d.open) { d.close(); } }
    };
  };
  if (window.vrSignIn) {
    showLook(); // So the sign-in form has the chosen colors too.
    window.vrSignIn(id('vehicleRecords'), function (api) { startReal(api, {}); });
  } else if (!insideMyGeotab || /[?&]demo=1(&|$)/.test(window.location.search)) {
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', startDemo); } else { startDemo(); }
  }
}());

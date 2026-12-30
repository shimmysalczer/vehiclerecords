/*
 * The "New model" look: a search line, a Filters button that opens a panel on the side, and records divided by vehicle.
 * vehicleRecords.js loads this file and hands it the records and its own tools, so both looks share the same data and downloads.
 */
(function () {
  'use strict';
  var PAGE_SIZE = 50;
  var FEW = 12; // With this many records or fewer, every section starts open.
  var LONG_LIST = 8; // Filter lists longer than this get their own search line.
  // value, name in the panel, words after the number of records
  var RANGES = [['month', 'This month', 'this month'], ['lastMonth', 'Last month', 'last month'], ['year', 'This year', 'this year'], ['lastYear', 'Last year', 'last year'],
    ['12months', 'Last 12 months', 'in the last 12 months'], ['any', 'Any time', 'of all time']];
  var SORTS = [['date', -1, 'Newest first'], ['date', 1, 'Oldest first'], ['cost', -1, 'Highest cost first'], ['cost', 1, 'Lowest cost first']];
  var SPLITS = [['vehicle', 'Vehicle'], ['type', 'Type'], ['vendor', 'Vendor'], ['month', 'Month'], ['none', 'Not divided']];
  function nothingChosen() {
    return { kind: [], vehicle: [], group: [], vendor: [], driver: [], status: [], invoice: [], range: '12months', from: '', to: '', text: '', sort: '0', split: 'vehicle' };
  }
  // Kept while the page is open, so switching looks doesn't lose what was chosen.
  var chosen = nothingChosen();
  var openSections = {}; // Which sections the person opened or closed by hand.

  // '2026-12-30' as 'Dec 30, 2026', without the time zone moving it to another day.
  function dayName(day) { return new Date(day.slice(0, 4), day.slice(5, 7) - 1, day.slice(8, 10)).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }); }
  // Splits the time shown into days, months or years, whichever fits, with the cost of each.
  function costOverTime(rows, range) {
    var days = rows.map(function (r) { return r.day; }).sort();
    var from = range[0] || days[0], to = range[1] || days[days.length - 1];
    if (!from || !to) { return []; }
    var months = (to.slice(0, 4) - from.slice(0, 4)) * 12 + (to.slice(5, 7) - from.slice(5, 7));
    var size = months === 0 ? 10 : (months <= 24 ? 7 : 4); // How much of 2026-12-30 names one bar.
    var at = new Date(Number(from.slice(0, 4)), size === 4 ? 0 : from.slice(5, 7) - 1, size === 10 ? Number(from.slice(8, 10)) : 1);
    var bars = [], byKey = {};
    while (bars.length < 120) {
      var key = [at.getFullYear(), String(at.getMonth() + 1).padStart(2, '0'), String(at.getDate()).padStart(2, '0')].join('-').slice(0, size);
      if (key > to.slice(0, size)) { break; }
      byKey[key] = { cost: 0, label: at.toLocaleDateString('en-US', size === 10 ? { month: 'short', day: 'numeric' } : (size === 7 ? { month: 'short', year: 'numeric' } : { year: 'numeric' })) };
      bars.push(byKey[key]);
      if (size === 10) { at.setDate(at.getDate() + 1); } else if (size === 7) { at.setMonth(at.getMonth() + 1); } else { at.setFullYear(at.getFullYear() + 1); }
    }
    rows.forEach(function (r) { var bar = byKey[r.day.slice(0, size)]; if (bar) { bar.cost += r.cost || 0; } });
    return bars;
  }

  // Draws the whole look into main. t: the tools from vehicleRecords.js.
  window.vrNewLook = function (main, t) {
    var make = t.make, records = t.data.records, current = [];
    var total = make('div', { class: 'vrn-total' }), count = make('div', { class: 'vr-muted' });
    var chart = make('div', {}), chips = make('div', { class: 'vrn-chips' }), about = make('div', {}), actions = make('div', { class: 'vrn-actions' }), list = make('div', {});

    // ---------- What can be filtered ----------
    // options: [value, name, small extra text]. has: whether a record fits one value. Several values can be picked in each.
    function names(get) { return t.unique(records.map(get)).map(function (n) { return [n, n]; }); }
    function vehicleOf(r) { return t.vehicleById[r.vehicleId]; }
    var FILTERS = [
      { key: 'kind', label: 'Type', all: 'Everything', has: function (r, x) { return r.type === x || r.category === x; },
        options: [['Service', 'All services'], ['Inspection', 'All inspections'], ['Fuel', 'All fuel'], ['Accident', 'All accidents']]
          .concat(t.unique(records.filter(function (r) { return r.type !== 'Fuel'; }).map(function (r) { return r.category; })).filter(function (c) { return c !== 'Service' && c !== 'Inspection'; }).map(function (c) { return [c, c]; })) },
      { key: 'vehicle', label: 'Vehicle', all: 'Every vehicle', has: function (r, x) { return r.vehicleId === x; },
        options: t.data.vehicles.map(function (v) { return [v.id, v.name, [t.modelName(v), v.plate].filter(Boolean).join(', ')]; }).sort(function (a, b) { return a[1].localeCompare(b[1], undefined, { numeric: true }); }) },
      { key: 'group', label: 'Group', all: 'Every group', has: function (r, x) { return vehicleOf(r).groups.indexOf(x) >= 0; },
        options: t.unique(t.data.vehicles.reduce(function (all, v) { return all.concat(v.groups); }, [])).map(function (g) { return [g, g]; }) },
      { key: 'vendor', label: 'Vendor', all: 'Any vendor', has: function (r, x) { return r.vendor === x; }, options: names(function (r) { return r.vendor; }) },
      { key: 'driver', label: 'Driver', all: 'Any driver', has: function (r, x) { return r.driver === x; }, options: names(function (r) { return r.driver; }) },
      { key: 'status', label: 'Status', all: 'Any status', has: function (r, x) { return r.status === x; }, options: names(function (r) { return r.status; }) },
      { key: 'invoice', label: 'Invoice', all: 'With or without', has: function (r, x) { return Boolean(r.file) === (x === 'yes'); }, options: [['yes', 'Has an invoice'], ['no', 'No invoice']] }
    ];
    function optionName(filter, value) { var o = filter.options.find(function (x) { return x[0] === value; }); return o ? o[1] : value; }
    // A choice whose option is gone (another group was picked in MyGeotab) is dropped.
    FILTERS.forEach(function (f) { chosen[f.key] = chosen[f.key].filter(function (value) { return f.options.some(function (o) { return o[0] === value; }); }); });

    function dates() { return chosen.range === 'custom' ? [chosen.from, chosen.to] : t.quickDates(chosen.range); }
    function datesText() {
      if (chosen.range !== 'custom') { return RANGES.find(function (r) { return r[0] === chosen.range; }); }
      var text = [chosen.from && 'from ' + dayName(chosen.from), chosen.to && 'to ' + dayName(chosen.to)].filter(Boolean).join(' ') || 'of all time';
      return ['custom', text.charAt(0).toUpperCase() + text.slice(1), text];
    }
    function findRecords() {
      var range = dates(), sort = SORTS[chosen.sort];
      return t.find({ text: chosen.text, from: range[0], to: range[1] }, [{ key: sort[0], dir: sort[1] }]).filter(function (r) {
        return FILTERS.every(function (f) { return !chosen[f.key].length || chosen[f.key].some(function (value) { return f.has(r, value); }); });
      });
    }
    function filterCount() { return FILTERS.reduce(function (n, f) { return n + chosen[f.key].length; }, chosen.range === '12months' ? 0 : 1); }

    // ---------- The top of the page ----------
    var search = make('input', { type: 'search', class: 'vrn-search', value: chosen.text, 'aria-label': 'Search', placeholder: 'Search', title: 'Plate, VIN, invoice number, driver, vendor, or anything else', oninput: function (e) { chosen.text = e.target.value; update(); } });
    var filterButton = t.button('', openPanel, 'vr-btn vrn-filter');

    // ---------- The filter panel ----------
    var panel = make('dialog', { class: 'vrn-panel', 'aria-label': 'Filters', onclick: function (e) { if (e.target === panel) { panel.close(); } } }); // A click beside the panel closes it.
    var openFilter = '', showButton = null;
    function openPanel() { openFilter = ''; drawPanel(); panel.showModal(); }

    function pickList(options, isOn, pick) {
      var box = make('div', { class: 'vrn-options' });
      var buttons = options.map(function (o) {
        var b = make('button', { type: 'button', class: 'vrn-option', 'aria-pressed': String(isOn(o[0])), onclick: function () {
          pick(o[0]);
          buttons.forEach(function (x, i) { x.setAttribute('aria-pressed', String(isOn(options[i][0]))); });
          update();
        } }, [make('span', {}, [make('span', { text: o[1] }), o[2] ? make('small', { class: 'vr-muted', text: o[2] }) : null])]);
        return b;
      });
      if (options.length > LONG_LIST) {
        box.appendChild(make('input', { type: 'search', class: 'vrn-search', placeholder: 'Find in this list', 'aria-label': 'Find in this list', oninput: function (e) {
          var text = e.target.value.toLowerCase();
          buttons.forEach(function (b, i) { b.hidden = (options[i][1] + ' ' + (options[i][2] || '')).toLowerCase().indexOf(text) < 0; });
        } }));
      }
      buttons.forEach(function (b) { box.appendChild(b); });
      if (!options.length) { box.appendChild(make('p', { class: 'vr-muted', text: 'Nothing to choose here.' })); }
      return box;
    }
    function dateList() {
      var box = pickList(RANGES, function (x) { return chosen.range === x; }, function (x) { chosen.range = x; from.value = to.value = chosen.from = chosen.to = ''; });
      function day(label, key) {
        return make('input', { type: 'date', 'aria-label': label, value: chosen[key], onchange: function (e) {
          chosen.range = 'custom'; chosen[key] = e.target.value;
          box.querySelectorAll('.vrn-option').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
          update();
        } });
      }
      var from = day('From', 'from'), to = day('To', 'to');
      box.appendChild(make('div', { class: 'vrn-days' }, [make('label', {}, [make('span', { text: 'From' }), from]), make('label', {}, [make('span', { text: 'To' }), to])]));
      return box;
    }
    // Each line: its name, what is chosen now, and the list that opens under it.
    var LINES = [{ key: 'range', label: 'Dates', now: function () { return datesText()[1]; }, draw: dateList }].concat(FILTERS.map(function (f) {
      return { key: f.key, label: f.label, now: function () { return chosen[f.key].map(function (x) { return optionName(f, x); }).join(', ') || f.all; }, draw: function () {
        return pickList(f.options, function (x) { return chosen[f.key].indexOf(x) >= 0; }, function (x) {
          var at = chosen[f.key].indexOf(x);
          if (at < 0) { chosen[f.key].push(x); } else { chosen[f.key].splice(at, 1); }
        });
      } };
    }), [
      { key: 'split', label: 'Divide by', now: function () { return SPLITS.find(function (s) { return s[0] === chosen.split; })[1]; }, draw: function () {
        return pickList(SPLITS, function (x) { return chosen.split === x; }, function (x) { chosen.split = x; openSections = {}; });
      } },
      { key: 'sort', label: 'Order', now: function () { return SORTS[chosen.sort][2]; }, draw: function () {
        return pickList(SORTS.map(function (s, i) { return [String(i), s[2]]; }), function (x) { return chosen.sort === x; }, function (x) { chosen.sort = x; });
      } }
    ]);
    function drawPanel() {
      panel.textContent = '';
      showButton = t.button('', function () { panel.close(); }, 'vr-btn vr-primary');
      panel.appendChild(make('div', { class: 'vrn-panel-in' }, [
        make('div', { class: 'vrn-panel-top' }, [make('h2', { text: 'Filters' }), t.button('Clear all', function () {
          var text = chosen.text; chosen = nothingChosen(); chosen.text = text; openSections = {}; openFilter = ''; drawPanel(); update();
          panel.querySelector('.vrn-line').focus();
        })]),
        make('div', { class: 'vrn-lines' }, LINES.map(function (line) {
          var open = openFilter === line.key;
          return make('div', { class: line.key === 'split' ? 'vrn-apart' : null }, [
            make('button', { type: 'button', class: 'vrn-line', 'data-line': line.key, 'aria-expanded': String(open), onclick: function () {
              openFilter = open ? '' : line.key; drawPanel();
              panel.querySelector('[data-line="' + line.key + '"]').focus();
            } }, [make('span', { text: line.label }), make('span', { class: 'vrn-now', text: line.now() }), make('span', { class: 'vrn-plus', 'aria-hidden': 'true', text: '+' })]),
            open ? line.draw() : null
          ]);
        })),
        make('div', { class: 'vrn-panel-end' }, [showButton])
      ]));
      labelPanel();
    }
    // Keeps the words in the open panel right while options are being picked.
    function labelPanel() {
      if (!showButton) { return; }
      showButton.textContent = 'Show ' + t.plural(current.length, 'record');
      LINES.forEach(function (line) {
        var button = panel.querySelector('[data-line="' + line.key + '"] .vrn-now');
        if (button) { button.textContent = line.now(); }
      });
    }

    // ---------- The records ----------
    function row(r) {
      var fold = make('div', { class: 'vrn-fold', hidden: true });
      var head = make('button', { type: 'button', class: 'vrn-row', 'aria-expanded': 'false', onclick: function () {
        var open = head.getAttribute('aria-expanded') === 'true';
        // Only one record is open at a time.
        list.querySelectorAll('.vrn-row[aria-expanded="true"]').forEach(function (other) {
          other.setAttribute('aria-expanded', 'false'); other.nextSibling.hidden = true; other.nextSibling.textContent = '';
        });
        t.clearViewer();
        if (open) { return; }
        head.setAttribute('aria-expanded', 'true');
        fold.hidden = false;
        var viewer = make('div', {});
        fold.appendChild(t.factList(r)); fold.appendChild(viewer);
        if (r.file) { r.files.forEach(function (file) { t.showFile(r, file, viewer); }); }
        else { viewer.appendChild(make('div', { class: 'vr-nofile vr-muted', text: r.type === 'Accident' ? 'No photos or documents are attached.' : 'No invoice is attached to this record.' })); }
      } }, [
        make('span', { class: 'vrn-what' }, [
          make('span', { class: 'vrn-name', text: r.category }),
          make('span', { class: 'vr-muted', text: [chosen.split === 'vehicle' ? '' : vehicleOf(r).name, chosen.split === 'vendor' ? '' : r.vendor, t.showDate(r.date)].filter(Boolean).join(', ') })
        ]),
        make('span', { class: 'vrn-cost' }, [make('span', { text: t.money(r.cost, r.currency) }), r.file ? make('span', { class: 'vrn-has', text: 'Invoice' }) : null]),
        make('span', { class: 'vrn-plus', 'aria-hidden': 'true', text: '+' })
      ]);
      return [head, fold];
    }
    // Puts records into a box, 50 at a time.
    function fill(box, rows, start) {
      rows.slice(start, start + PAGE_SIZE).forEach(function (r) { row(r).forEach(function (part) { box.appendChild(part); }); });
      var left = rows.length - start - PAGE_SIZE;
      if (left > 0) {
        var more = make('p', { class: 'vrn-more' }, [t.button('Show more (' + left.toLocaleString() + ' left)', function () {
          more.remove(); fill(box, rows, start + PAGE_SIZE);
          box.querySelectorAll('.vrn-row')[start + PAGE_SIZE].focus();
        })]);
        box.appendChild(more);
      }
    }
    // The section a record belongs to: [key, name, small extra text].
    function sectionOf(r) {
      var v = vehicleOf(r);
      if (chosen.split === 'vehicle') { return [v.id, v.name, [t.modelName(v), v.plate].filter(Boolean).join(', ')]; }
      if (chosen.split === 'vendor') { return [r.vendor, r.vendor || 'No vendor', '']; }
      if (chosen.split === 'month') { return [r.day.slice(0, 7), new Date(r.day.slice(0, 4), r.day.slice(5, 7) - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }), '']; }
      return [r.category, r.category, ''];
    }
    function drawList(rows) {
      t.clearViewer();
      list.textContent = '';
      if (!rows.length) { list.appendChild(make('p', { class: 'vr-empty vr-muted', text: 'Nothing matches. Change the filters or clear the search.' })); return; }
      if (chosen.split === 'none') { fill(list, rows, 0); return; }
      var sections = [], byKey = {};
      rows.forEach(function (r) {
        var s = sectionOf(r), key = 'k' + s[0];
        if (!byKey[key]) { byKey[key] = { key: key, name: s[1], more: s[2], rows: [] }; sections.push(byKey[key]); }
        byKey[key].rows.push(r);
      });
      // Months run in the chosen order of dates. Everything else runs by name.
      if (chosen.split === 'month') { var way = chosen.sort === '1' ? 1 : -1; sections.sort(function (a, b) { return a.key < b.key ? -way : way; }); }
      else { sections.sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); }); }
      sections.forEach(function (s) {
        var box = make('div', { class: 'vrn-rows' });
        var head = make('button', { type: 'button', class: 'vrn-section', onclick: function () { openSections[s.key] = box.hidden; show(box.hidden); } }, [
          make('span', { class: 'vrn-what' }, [make('span', { class: 'vrn-section-name', text: s.name }), make('span', { class: 'vr-muted', text: [s.more, t.plural(s.rows.length, 'record')].filter(Boolean).join('  \u00B7  ') })]),
          make('span', { class: 'vrn-cost', text: t.money(t.sum(s.rows)) }),
          make('span', { class: 'vrn-plus', 'aria-hidden': 'true', text: '+' })
        ]);
        function show(open) {
          if (box.querySelector('.vrn-row[aria-expanded="true"]')) { t.clearViewer(); } // The open record goes away with its section.
          head.setAttribute('aria-expanded', String(open));
          box.hidden = !open; box.textContent = '';
          if (open) { fill(box, s.rows, 0); }
        }
        list.appendChild(make('section', { class: 'vrn-block' }, [head, box]));
        show(s.key in openSections ? openSections[s.key] : sections.length === 1 || rows.length <= FEW);
      });
    }

    function drawChart(rows, range) {
      var bars = costOverTime(rows, range);
      var most = bars.reduce(function (m, b) { return Math.max(m, b.cost); }, 0) || 1;
      chart.textContent = '';
      if (bars.length < 2) { return; }
      chart.appendChild(make('div', { class: 'vrn-bars', role: 'img', 'aria-label': 'Cost from ' + bars[0].label + ' to ' + bars[bars.length - 1].label }, bars.map(function (b) {
        return make('i', { class: b.cost ? 'vrn-on' : null, title: b.label + ': ' + t.money(b.cost), style: 'height:' + (b.cost ? Math.max(8, b.cost / most * 100) : 4) + '%' });
      })));
      chart.appendChild(make('div', { class: 'vrn-ends vr-muted' }, [make('span', { text: bars[0].label }), make('span', { text: bars[bars.length - 1].label })]));
    }
    // What is chosen now, each with an x to take it off.
    function drawChips() {
      function chip(text, takeOff) {
        return make('button', { type: 'button', class: 'vrn-chip', 'aria-label': 'Remove filter ' + text, text: text + '  \u00D7', onclick: function () { takeOff(); update(); filterButton.focus(); } });
      }
      chips.textContent = '';
      if (chosen.range !== '12months') { chips.appendChild(chip(datesText()[1], function () { chosen.range = '12months'; chosen.from = chosen.to = ''; })); }
      FILTERS.forEach(function (f) {
        chosen[f.key].forEach(function (value) { chips.appendChild(chip(optionName(f, value), function () { chosen[f.key].splice(chosen[f.key].indexOf(value), 1); })); });
      });
    }

    function update() {
      var rows = current = findRecords(), n = filterCount();
      var withFile = rows.filter(function (r) { return r.file; }), v = chosen.vehicle.length === 1 ? t.vehicleById[chosen.vehicle[0]] : null;
      total.textContent = t.money(t.sum(rows));
      count.textContent = t.plural(rows.length, 'record') + ' ' + datesText()[2];
      filterButton.textContent = n ? 'Filters (' + n + ')' : 'Filters';
      drawChart(rows, dates());
      drawChips();
      about.textContent = '';
      if (v) {
        about.appendChild(make('p', { class: 'vrn-about vr-muted', text: [t.modelName(v), v.plate && 'Plate ' + v.plate, v.vin && 'VIN ' + v.vin, v.odometer && t.distance(v.odometer), v.group, t.plural(v.accidents, 'accident')].filter(Boolean).join('  \u00B7  ') }));
      }
      actions.textContent = '';
      var zip = t.button('Download ' + t.plural(withFile.length, 'invoice'), function () { t.downloadZip(withFile, zip); });
      if (withFile.length) { actions.appendChild(zip); }
      if (rows.length) { actions.appendChild(t.button('Excel list', function () { t.excel(rows); })); }
      drawList(rows);
      labelPanel();
      t.say('');
    }

    main.textContent = '';
    main.appendChild(make('div', { class: 'vrn-page' }, [
      make('div', { class: 'vrn-tools' }, [search, filterButton]),
      make('div', { class: 'vrn-top' }, [make('div', { role: 'status' }, [total, count]), chart]),
      chips, about, actions, list, panel
    ]));
    update();
  };
}());

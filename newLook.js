/*
 * The "New model" look: one sentence chooses the records, and each record opens in place.
 * vehicleRecords.js loads this file and hands it the records and its own tools, so both looks share the same data and downloads.
 */
(function () {
  'use strict';
  var PAGE_SIZE = 50;
  var RANGES = [['month', 'this month'], ['lastMonth', 'last month'], ['year', 'this year'], ['lastYear', 'last year'], ['12months', 'the last 12 months'], ['any', 'any time']];
  var SORTS = [['date', -1, 'Newest first'], ['date', 1, 'Oldest first'], ['cost', -1, 'Highest cost first'], ['cost', 1, 'Lowest cost first']];
  // Kept while the page is open, so switching looks doesn't lose what was chosen.
  var chosen = { kind: '', vehicle: '', vendor: '', range: '12months', text: '', sort: '0' };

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
    var make = t.make, records = t.data.records, shown = PAGE_SIZE;
    var total = make('div', { class: 'vrn-total' }), count = make('div', { class: 'vr-muted' });
    var chart = make('div', {}), about = make('div', {}), actions = make('div', { class: 'vrn-actions' }), list = make('div', {});

    // One word in the sentence. It is a normal drop-down list underneath.
    function word(label, key, options) {
      var input = make('select', { 'aria-label': label, onchange: function (e) { chosen[key] = e.target.value; shown = PAGE_SIZE; update(); } }, options.map(function (o) {
        return make('option', { value: o[0], text: o[1] });
      }));
      input.value = chosen[key];
      if (input.selectedIndex < 0) { chosen[key] = options[0][0]; input.value = options[0][0]; } // The choice is no longer in the list.
      return input;
    }
    function same(names) { return names.map(function (n) { return [n, n]; }); }
    function words(text) { return make('span', { text: text }); }

    var kinds = [['', 'everything'], ['Service', 'all services'], ['Inspection', 'all inspections'], ['Fuel', 'all fuel'], ['Accident', 'all accidents']]
      .concat(same(t.unique(records.filter(function (r) { return r.type !== 'Fuel'; }).map(function (r) { return r.category; })).filter(function (c) { return c !== 'Inspection' && c !== 'Service'; })));
    var sentence = make('div', { class: 'vrn-sentence' }, [
      words('Show me '), word('Type', 'kind', kinds),
      words(' for '), word('Vehicle', 'vehicle', [['', 'every vehicle']].concat(t.data.vehicles.map(function (v) { return [v.id, v.name]; }))),
      words(' from '), word('Vendor', 'vendor', [['', 'any vendor']].concat(same(t.unique(records.map(function (r) { return r.vendor; }))))),
      words(' during '), word('Dates', 'range', RANGES)
    ]);
    var search = make('input', { type: 'search', class: 'vrn-search', value: chosen.text, 'aria-label': 'Search', placeholder: 'Or type a plate, VIN, invoice number, driver\u2026', oninput: function (e) { chosen.text = e.target.value; shown = PAGE_SIZE; update(); } });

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
          make('span', { class: 'vr-muted', text: [t.vehicleById[r.vehicleId].name, r.vendor, t.showDate(r.date)].filter(Boolean).join(', ') })
        ]),
        make('span', { class: 'vrn-cost' }, [make('span', { text: t.money(r.cost, r.currency) }), r.file ? make('span', { class: 'vrn-has', text: 'Invoice' }) : null]),
        make('span', { class: 'vrn-plus', 'aria-hidden': 'true', text: '+' })
      ]);
      return [head, fold];
    }

    function drawList(rows) {
      t.clearViewer();
      list.textContent = '';
      if (!rows.length) { list.appendChild(make('p', { class: 'vr-empty vr-muted', text: 'Nothing matches. Change a word in the sentence, or clear the search.' })); return; }
      rows.slice(0, shown).forEach(function (r) { row(r).forEach(function (part) { list.appendChild(part); }); });
      if (rows.length > shown) {
        list.appendChild(make('p', { class: 'vrn-more' }, [t.button('Show more (' + (rows.length - shown).toLocaleString() + ' left)', function () {
          var next = shown; shown += PAGE_SIZE; drawList(rows);
          list.querySelectorAll('.vrn-row')[next].focus();
        })]));
      }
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

    function update() {
      var range = t.quickDates(chosen.range), sort = SORTS[chosen.sort];
      var rows = t.find({ kind: chosen.kind, vehicle: chosen.vehicle, vendor: chosen.vendor, text: chosen.text, from: range[0], to: range[1] }, [{ key: sort[0], dir: sort[1] }]);
      var withFile = rows.filter(function (r) { return r.file; }), v = t.vehicleById[chosen.vehicle];
      total.textContent = t.money(t.sum(rows));
      count.textContent = t.plural(rows.length, 'record');
      drawChart(rows, range);
      about.textContent = '';
      if (v) {
        about.appendChild(make('p', { class: 'vrn-about vr-muted', text: [t.modelName(v), v.plate && 'Plate ' + v.plate, v.vin && 'VIN ' + v.vin, v.odometer && t.distance(v.odometer), v.group, t.plural(v.accidents, 'accident')].filter(Boolean).join('  \u00B7  ') }));
      }
      actions.textContent = '';
      var zip = t.button('Download ' + t.plural(withFile.length, 'invoice'), function () { t.downloadZip(withFile, zip); }, 'vr-btn vr-primary');
      var sorter = word('Sort', 'sort', SORTS.map(function (s, i) { return [String(i), s[2]]; }));
      if (withFile.length) { actions.appendChild(zip); }
      if (rows.length) { actions.appendChild(t.button('Excel list', function () { t.excel(rows); })); }
      actions.appendChild(make('span', { class: 'vr-spacer' }));
      actions.appendChild(sorter);
      drawList(rows);
      t.say('');
    }

    main.textContent = '';
    [make('div', { class: 'vrn-page' }, [
      sentence, search,
      make('div', { class: 'vrn-top' }, [make('div', { role: 'status' }, [total, count]), chart]),
      about, actions, list
    ])].forEach(function (part) { main.appendChild(part); });
    update();
  };
}());

/*
 * Reads the real records from MyGeotab and turns them into the shape the page uses.
 * READ ONLY: the only methods used are Get, GetAddresses and DownloadMediaFile.
 * It uses the login of whoever is signed in, so people only see what their account may see.
 *
 * Geotab types read: Device, Group, User, Zone, MediaFile, MaintenanceWorkOrder, MaintenanceWorkOrderJob,
 * FillUp, DVIRLog, Rule, ExceptionEvent, LogRecord.
 * The two Maintenance types are NOT in Geotab's public reference, so Geotab may change them.
 */
(function () {
  'use strict';
  window.vrDataVersion = 'Dec 30, 2026, 1:37 AM'; // Must match VERSION in vehicleRecords.js.
  var LIMIT = 50000;
  var TIMEOUT = 90000;
  // Geotab's own collision rules, as found by the data check. The number is how serious it is.
  var RULES = {
    RuleEnhancedMajorCollisionId: ['Accident', 'Major collision', 3],
    RuleEnhancedMinorCollisionId: ['Accident', 'Minor collision', 2],
    RuleAccidentId: ['Accident', 'Possible collision', 1],
    RuleNearCollisionWarningId: ['Warning', 'Near collision warning', 0]
  };

  function idOf(value) { return value && typeof value === 'object' ? value.id : value; }
  function byId(list) { var map = {}; list.forEach(function (x) { map[x.id] = x; }); return map; }
  function unique(list) { return Array.from(new Set(list.filter(Boolean))); }

  function call(api, method, params) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error('MyGeotab did not answer in time')); }, TIMEOUT);
      api.call(method, params, function (result) { clearTimeout(timer); resolve(result); }, function (message, error) {
        clearTimeout(timer); reject(error || new Error(String(message)));
      });
    });
  }
  function getSession(api) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error('MyGeotab did not answer in time')); }, 20000);
      function done(result) { clearTimeout(timer); resolve(result.credentials || result); }
      var promise = api.getSession(done);
      if (promise && promise.then) { promise.then(function (r) { if (r) { done(r); } }, reject); }
    });
  }

  // The MyGeotab id of whoever is signed in. Fails if it can't be found, so the page stays closed.
  window.vrMyUserId = async function (api) {
    var name = (await getSession(api)).userName;
    function isMe(u) { return String(u.name).toLowerCase() === String(name).toLowerCase(); }
    // The search may be strict about capital letters, so the whole list is the second try.
    var found = (await call(api, 'Get', { typeName: 'User', search: { name: name } }) || []).find(isMe) ||
      (await call(api, 'Get', { typeName: 'User', resultsLimit: LIMIT }) || []).find(isMe);
    if (!found) { throw new Error('MyGeotab did not say who is signed in'); }
    return found.id;
  };

  // MyGeotab's AI reader keeps the document but does not link it to the work order it makes (creationMethod 2).
  // Such a file is matched only when its name holds the work order's reference, and nothing else fits.
  function matchLooseFiles(orders, jobs, media) {
    var used = {}, claims = {}, found = {};
    orders.concat(jobs).forEach(function (x) { (x.mediaFiles || []).forEach(function (m) { used[idOf(m)] = true; }); });
    function clean(text) { return ' ' + String(text || '').toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '').replace(/[^a-z0-9]+/g, ' ').trim() + ' '; }
    var loose = Object.keys(media).filter(function (key) { return !used[key]; }).map(function (key) {
      var m = media[key], name = m.name || (m.metaData && m.metaData.name) || '';
      return { id: key, words: clean(name), same: name + '|' + (m.metaData && m.metaData.size), date: String(m.fromDate || '') };
    });
    orders.forEach(function (o) {
      // The dot is there so that clean() can't take the end of a reference for a file ending.
      var reference = clean(String(o.reference || '') + '.pdf');
      if (reference.trim().length < 3 || !/\d/.test(reference)) { return; }
      claims[reference] = (claims[reference] || 0) + 1;
      if (Number(o.creationMethod) !== 2 || (o.mediaFiles || []).length || jobs.some(function (j) { return idOf(j.workOrder) === o.id && (j.mediaFiles || []).length; })) { return; }
      var fits = loose.filter(function (f) { return f.words.indexOf(reference) >= 0; });
      // The same document uploaded twice counts as one: the newest copy is used.
      if (!fits.length || fits.some(function (f) { return f.same !== fits[0].same; })) { return; }
      fits.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
      found[o.id] = { reference: reference, fileId: fits[0].id };
    });
    // Two work orders with the same reference: it is not clear whose file it is, so neither gets it.
    Object.keys(found).forEach(function (key) { if (claims[found[key].reference] > 1) { delete found[key]; } });
    return found;
  }

  // Loads everything. progress(text) is called along the way.
  window.vrLoadMyGeotab = async function (api, groupFilter, progress) {
    var warnings = [];
    var since = new Date(new Date().getFullYear() - 1, 0, 1).toISOString();
    var until = new Date().toISOString();

    // A part that fails becomes a plain message, and everything else still loads.
    async function get(label, typeName, search) {
      try {
        progress('Loading ' + label + '\u2026');
        var params = { typeName: typeName, resultsLimit: LIMIT };
        if (search) { params.search = search; }
        var rows = await call(api, 'Get', params) || [];
        if (rows.length >= LIMIT) { warnings.push('There are more ' + label + ' than can be loaded at once, so some are missing.'); }
        return rows;
      } catch (error) {
        var text = String((error && (error.name + ' ' + error.message)) || error);
        warnings.push(/permission|access|clearance|unauthori/i.test(text)
          ? 'Your account can\u2019t see ' + label + '. Ask your MyGeotab admin for access.'
          : 'MyGeotab could not load ' + label + '. Try again later.');
        return [];
      }
    }

    progress('Loading vehicles\u2026');
    var groupIds = (groupFilter || []).map(function (g) { return { id: idOf(g) }; });
    var deviceParams = { typeName: 'Device', resultsLimit: LIMIT };
    if (groupIds.length) { deviceParams.search = { groups: groupIds }; }
    var devices = await call(api, 'Get', deviceParams); // Without vehicles there is no page, so a failure stops here.
    var groups = byId(await get('groups', 'Group'));
    var userList = await get('drivers', 'User');
    var users = byId(userList);
    var zones = byId(await get('places', 'Zone'));
    var media = byId(await get('the list of files', 'MediaFile'));
    var orders = await get('work orders', 'MaintenanceWorkOrder');
    var jobs = await get('work order jobs', 'MaintenanceWorkOrderJob');
    var fills = await get('fuel fill-ups', 'FillUp', { fromDate: since, toDate: until });
    var dvirs = await get('driver inspection reports', 'DVIRLog', { fromDate: since, toDate: until });

    // The signed-in person's own settings decide miles or km, and the time zone.
    var me = null;
    try {
      var session = await getSession(api);
      me = userList.find(function (u) { return String(u.name).toLowerCase() === String(session.userName).toLowerCase(); });
    } catch (e) { /* the defaults below are used */ }
    var metric = Boolean(me && me.isMetric);
    // Geotab stores distances in meters and fuel in liters.
    function distance(meters) { return meters > 0 ? Math.round(meters / (metric ? 1000 : 1609.344)) : null; }
    function fuel(liters) { return liters > 0 ? (metric ? liters : liters / 3.785411784).toFixed(1) + (metric ? ' liters' : ' gallons') : ''; }

    function personName(value) {
      var u = users[idOf(value)];
      return u ? ((u.firstName || '') + ' ' + (u.lastName || '')).trim() || u.name : '';
    }
    function fileList(items) {
      return unique(items.map(idOf)).map(function (fileId) { return { id: fileId, name: (media[fileId] && media[fileId].name) || 'file' }; });
    }

    var vehicles = devices.map(function (d) {
      var names = unique((d.groups || []).map(function (g) { return groups[idOf(g)] && groups[idOf(g)].name; }));
      return {
        id: d.id, name: d.name || 'Unnamed vehicle', plate: d.licensePlate || '', vin: d.vehicleIdentificationNumber || d.engineVehicleIdentificationNumber || '',
        groups: names, group: names.join(', '), year: d.vinInfoYear || '', make: d.vinInfoMake || '', model: d.vinInfoModel || '', odometer: null
      };
    });
    var known = byId(vehicles);
    var records = [];
    function add(prefix, source, device, extra) {
      var vehicleId = idOf(device);
      if (!known[vehicleId]) { return null; } // Outside the group filter, or not visible to this account.
      var record = {
        id: prefix + source.id, vehicleId: vehicleId, type: 'Service', category: 'Other', date: until, driver: '', vendor: '', cost: null, currency: 'USD',
        odometer: null, status: '', notes: '', reference: '', severity: 0, place: '', lat: null, lng: null, files: [], file: null
      };
      Object.keys(extra).forEach(function (k) { record[k] = extra[k]; });
      record.file = record.files[0] || null;
      records.push(record);
      return record;
    }

    // Work orders, each joined with its jobs.
    var jobsByOrder = {};
    jobs.forEach(function (j) { var key = idOf(j.workOrder); (jobsByOrder[key] = jobsByOrder[key] || []).push(j); });
    var matched = matchLooseFiles(orders, jobs, media);
    var linked = {};
    orders.concat(jobs).forEach(function (x) { (x.mediaFiles || []).forEach(function (m) { linked[idOf(m)] = true; }); });
    Object.keys(matched).forEach(function (key) { linked[matched[key].fileId] = true; });
    var looseFiles = Object.keys(media).filter(function (key) { return !linked[key]; }).map(function (key) {
      return { id: key, name: media[key].name || 'file', date: media[key].fromDate };
    });
    orders.forEach(function (o) {
      var mine = jobsByOrder[o.id] || [];
      var what = unique(mine.map(function (j) { return (j.maintenanceType && j.maintenanceType.name) || j.description; })).join(', ') || 'Work order';
      var cost = o.totalCost || mine.reduce(function (t, j) { return t + (j.totalCosts || 0); }, 0);
      // The work order's zone is taken to be its "Repair site", which the page shows as the vendor.
      var zone = zones[idOf(o.zone)] || o.zone;
      var site = (zone && zone.name) || '';
      var files = fileList((o.mediaFiles || []).concat.apply(o.mediaFiles || [], mine.map(function (j) { return j.mediaFiles || []; })));
      add('w', o, o.device, {
        type: /inspect/i.test(what) ? 'Inspection' : 'Service', category: what, date: o.completedDateTime || o.dateTime,
        cost: cost, currency: String(o.costCurrency || 'USD').toUpperCase(), odometer: distance(o.odometerReading),
        status: o.completedDateTime ? 'Completed' : 'Open', reference: o.reference || '', vendor: site, place: site,
        notes: unique([o.notes].concat(mine.map(function (j) { return j.description; }), mine.map(function (j) { return j.notes; }))).join('. '),
        driver: '', files: matched[o.id] ? fileList([matched[o.id].fileId]) : files, matched: matched[o.id] ? 'name' : '',
        // For a work order made by the AI reader with no file: the page may suggest a loose one.
        mayMissFile: Number(o.creationMethod) === 2 && !files.length && !matched[o.id],
        moments: [o.dateTime, o.updatedDate].concat(mine.map(function (j) { return j.triggeredDate; })).filter(Boolean)
      });
    });

    fills.forEach(function (f) {
      add('f', f, f.device, {
        type: 'Fuel', category: 'Fuel fill-up', date: f.dateTime, cost: f.cost > 0 ? f.cost : null,
        currency: /^[A-Za-z]{3}$/.test(f.currencyCode || '') ? f.currencyCode.toUpperCase() : 'USD',
        odometer: distance(f.odometer), driver: personName(f.driver), notes: fuel(f.volume || f.derivedVolume), status: 'Completed',
        lat: f.location ? f.location.y : null, lng: f.location ? f.location.x : null, place: f.location ? 'Fill-up location' : ''
      });
    });

    dvirs.forEach(function (d) {
      add('d', d, d.device, {
        type: 'Inspection', category: 'Driver inspection report', date: d.dateTime, driver: personName(d.driver),
        status: d.isSafeToOperate === false ? 'Not safe to drive' : 'Completed', notes: d.driverRemark || '', odometer: distance(d.odometer)
      });
    });

    // Collisions: one read per rule, then where each one happened.
    var collisions = [];
    var ruleIds = Object.keys(RULES);
    for (var i = 0; i < ruleIds.length; i++) {
      var rule = RULES[ruleIds[i]];
      var events = await get(rule[1].toLowerCase() + ' events', 'ExceptionEvent', { ruleSearch: { id: ruleIds[i] }, fromDate: since, toDate: until });
      events.forEach(function (e) {
        var record = add('e', e, e.device, {
          type: rule[0], category: rule[1], severity: rule[2], date: e.activeFrom, driver: personName(e.driver), status: 'Detected', notes: 'Detected by Geotab'
        });
        if (record && rule[0] === 'Accident') { collisions.push(record); }
      });
    }
    collisions.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    for (var n = 0; n < Math.min(collisions.length, 100); n++) {
      progress('Finding accident locations: ' + (n + 1) + ' of ' + Math.min(collisions.length, 100));
      await locate(api, collisions[n]);
    }
    if (collisions.length > 100) { warnings.push('Only the newest 100 accidents show a location.'); }

    // The newest reading on any record is shown as the vehicle's odometer.
    records.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; }).forEach(function (r) { if (r.odometer) { known[r.vehicleId].odometer = r.odometer; } });

    return {
      vehicles: vehicles, records: records, warnings: warnings, distanceUnit: metric ? 'km' : 'mi',
      timeZone: (me && me.timeZoneId) || undefined, since: since, loadFile: function (file) { return download(api, file); },
      looseFiles: looseFiles, checkFiles: function (orderId) { return checkFiles(api, orderId); }
    };
  };

  // Uses the GPS point closest to the event. If there is none, the accident simply shows no place.
  async function locate(api, record) {
    try {
      var time = new Date(record.date).getTime();
      var points = await call(api, 'Get', { typeName: 'LogRecord', resultsLimit: 1000, search: {
        deviceSearch: { id: record.vehicleId }, fromDate: new Date(time - 120000).toISOString(), toDate: new Date(time + 120000).toISOString()
      } });
      points = points.filter(function (p) { return p.latitude || p.longitude; });
      if (!points.length) { return; }
      points.sort(function (a, b) { return Math.abs(new Date(a.dateTime) - time) - Math.abs(new Date(b.dateTime) - time); });
      record.lat = points[0].latitude; record.lng = points[0].longitude; record.place = 'Accident location';
      var found = await call(api, 'GetAddresses', { coordinates: [{ x: record.lng, y: record.lat }] });
      if (found && found[0] && found[0].formattedAddress) { record.place = found[0].formattedAddress; }
    } catch (e) { /* no location available */ }
  }

  // ---------- File check: finds out where a work order's documents are stored ----------
  // Read only. The report has field names, ids and kinds of values. Names, notes, costs and file names are left out.
  var SAFE_FIELDS = /^(id|mediaType|fileType|contentType|extension|type|status|state|source|solutionId|origin|version|creationMethod)$/i;
  function describe(key, value) {
    if (value === null || value === undefined || value === '') { return 'empty'; }
    if (typeof value === 'boolean') { return String(value); }
    var text = String(value);
    if (SAFE_FIELDS.test(key) && /^[\w.\/-]{1,60}$/.test(text)) { return text; }
    if (typeof value === 'number') { return 'number'; }
    if (/^([a-z][0-9A-F]{1,16}|a[\w-]{22}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(text)) { return 'id ' + text; }
    if (/^\d{4}-\d\d-\d\dT/.test(text)) { return 'date'; }
    if (/^https?:/i.test(text)) { return 'web address'; }
    var ending = text.match(/\.(pdf|jpe?g|png|gif|webp|heic|tiff?|docx?|xlsx?)$/i);
    return ending ? 'file name ending in ' + ending[0] : 'text, ' + text.length + ' characters';
  }
  function outline(lines, path, key, value) {
    if (lines.length >= 60) { return; }
    // Some fields hold a whole object written as text.
    if (typeof value === 'string' && /^\s*[{[]/.test(value)) {
      try { value = JSON.parse(value); path += ' (written as text)'; } catch (e) { /* ordinary text */ }
    }
    if (Array.isArray(value)) {
      lines.push(path + ': list of ' + value.length);
      value.slice(0, 3).forEach(function (item, i) { outline(lines, path + '[' + i + ']', key, item); });
    } else if (value && typeof value === 'object') {
      Object.keys(value).forEach(function (k) { outline(lines, path + '.' + k, k, value[k]); });
    } else { lines.push(path + ': ' + describe(key, value)); }
  }
  // Long ids are a GUID in short form. A link may use the long form, so every way of writing it is searched for.
  function idForms(short) {
    var forms = [short];
    try {
      var raw = atob(short.slice(1).replace(/-/g, '+').replace(/_/g, '/') + '==');
      if (/^a/.test(short) && raw.length === 16) {
        [[3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]].forEach(function (order) {
          var hex = order.map(function (i) { return ('0' + raw.charCodeAt(i).toString(16)).slice(-2); }).join('');
          forms.push(hex, hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'));
        });
      }
    } catch (e) { /* a short id: only one form */ }
    return forms.map(function (f) { return f.toLowerCase(); });
  }
  function mentions(thing, ids) {
    var text = JSON.stringify(thing).toLowerCase();
    return ids.some(function (one) { return idForms(one).some(function (form) { return text.indexOf(form) >= 0; }); });
  }
  function errorText(error) {
    return String((error && ((error.name || '') + ' ' + (error.message || ''))) || error).replace(/\S+@\S+/g, '[hidden]').trim().slice(0, 140);
  }
  // How far apart two moments are, without saying when they were.
  function gap(a, b) {
    var minutes = Math.round((new Date(a) - new Date(b)) / 60000);
    if (isNaN(minutes) || Math.abs(minutes) > 5256000) { return 'unknown'; }
    var size = Math.abs(minutes);
    return (size < 120 ? size + ' minutes' : (size < 2880 ? Math.round(size / 60) + ' hours' : Math.round(size / 1440) + ' days')) + (minutes < 0 ? ' before' : ' after');
  }
  async function checkFiles(api, orderId) {
    var report = ['FILE CHECK 2 for work order ' + orderId];
    function show(title, thing) { var lines = []; outline(lines, title, '', thing); report.push.apply(report, lines); }
    async function read(typeName, search) {
      var params = { typeName: typeName, resultsLimit: LIMIT };
      if (search) { params.search = search; }
      try { return { rows: await call(api, 'Get', params) || [] }; } catch (error) { return { rows: [], error: errorText(error) }; }
    }
    function filesOf(x) { return (x.mediaFiles || []).map(idOf); }
    var orders = (await read('MaintenanceWorkOrder')).rows;
    var order = orders.find(function (o) { return o.id === orderId; });
    if (!order) { return report.concat('The work order was not found.').join('\n'); }
    var allJobs = (await read('MaintenanceWorkOrderJob')).rows;
    var jobs = allJobs.filter(function (j) { return idOf(j.workOrder) === orderId; });
    var ids = [orderId].concat(jobs.map(function (j) { return j.id; }));

    report.push('', '--- This work order');
    report.push('creationMethod: ' + order.creationMethod + ', files on the order: ' + filesOf(order).length + ', files on its jobs: ' + jobs.reduce(function (n, j) { return n + filesOf(j).length; }, 0));
    // Asking for one work order by its id can give more than the full list does.
    var alone = await read('MaintenanceWorkOrder', { id: orderId });
    var single = alone.rows.find(function (o) { return o.id === orderId; });
    report.push('Asked for alone: ' + (single ? 'files ' + filesOf(single).length + ', extra fields: ' + (Object.keys(single).filter(function (k) { return !(k in order); }).join(', ') || 'none') : 'nothing came back ' + (alone.error || '')));

    report.push('', '--- All work orders, by how they were made');
    var ways = {};
    orders.forEach(function (o) {
      var way = ways[o.creationMethod] = ways[o.creationMethod] || { all: 0, withFile: 0 };
      way.all++;
      if (filesOf(o).length) { way.withFile++; }
    });
    Object.keys(ways).forEach(function (k) { report.push('creationMethod ' + k + ': ' + ways[k].all + ' work orders, ' + ways[k].withFile + ' with a file'); });

    var media = await read('MediaFile');
    var used = unique(orders.concat(allJobs).reduce(function (all, x) { return all.concat(filesOf(x)); }, []));
    var loose = media.rows.filter(function (m) { return used.indexOf(m.id) < 0; });
    report.push('', '--- Files: ' + media.rows.length + ' in total, ' + (media.rows.length - loose.length) + ' on a work order or job, ' + loose.length + ' not on any' + (media.error ? ', error: ' + media.error : ''));
    report.push('On a work order but missing from the list of files: ' + used.filter(function (one) { return !media.rows.some(function (m) { return m.id === one; }); }).length);
    var normal = media.rows.find(function (m) { return used.indexOf(m.id) >= 0; });
    if (normal) { report.push('', '--- A normal file, to compare'); show('normal', normal); }

    // Closest in time first, because the document was uploaded around when the work order was made.
    var moments = [order.dateTime, order.updatedDate, order.completedDateTime].concat(jobs.map(function (j) { return j.triggeredDate; }), jobs.map(function (j) { return j.updateDate; })).filter(Boolean);
    function distanceTo(m) {
      return Math.min.apply(null, moments.map(function (t) { var d = Math.abs(new Date(m.fromDate) - new Date(t)); return isNaN(d) ? Infinity : d; }));
    }
    loose.sort(function (a, b) {
      var linkA = mentions(a, ids), linkB = mentions(b, ids);
      if (linkA !== linkB) { return linkA ? -1 : 1; }
      var x = distanceTo(a), y = distanceTo(b);
      return x === y ? 0 : x - y;
    });
    report.push('', '--- Files not on any work order, most likely first');
    for (var i = 0; i < Math.min(loose.length, 8); i++) {
      var m = loose[i];
      report.push('', 'FILE ' + (i + 1) + ' mentions this work order: ' + (mentions(m, ids) ? 'YES' : 'no') + ', same vehicle: ' + (idOf(m.device) === idOf(order.device) ? 'YES' : 'no'));
      report.push('file date is ' + gap(m.fromDate, order.dateTime) + ' the work order date, ' + gap(m.fromDate, order.updatedDate) + ' its last change');
      show('file' + (i + 1), m);
      try { report.push('opens: yes, ' + (await download(api, { id: m.id })).length + ' bytes'); }
      catch (error) { report.push('opens: no, ' + errorText(error)); }
    }
    return report.join('\n');
  }
  // Gets one attached file as bytes. The session only ever goes back to the MyGeotab site the page is already on.
  // Geotab does not publish the exact request for this method; this follows its general JSON-RPC format.
  async function download(api, file) {
    var credentials = await getSession(api);
    var response = await fetch(window.location.origin + '/apiv1', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'DownloadMediaFile', params: { mediaFile: { id: file.id }, credentials: {
        database: credentials.database, userName: credentials.userName, sessionId: credentials.sessionId
      } } })
    });
    var type = response.headers.get('Content-Type') || '';
    if (!response.ok) { throw new Error('MyGeotab answered with code ' + response.status); }
    if (/json/i.test(type)) {
      var answer = await response.json();
      throw new Error((answer.error && (answer.error.data && answer.error.data.type || answer.error.name)) || 'MyGeotab sent an answer without a file');
    }
    var bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length) { throw new Error('The file is empty'); }
    return bytes;
  }
}());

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
  window.vrDataVersion = 'Dec 30, 2026, 1:13 AM'; // Must match VERSION in vehicleRecords.js.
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
        driver: '', files: files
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
      checkFiles: function (orderId) { return checkFiles(api, orderId); }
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
  // These type names are guesses: Geotab does not publish them. One that doesn't exist only gives an error.
  var MAYBE_FILES = ['Document', 'DocumentFile', 'Attachment', 'File', 'Invoice', 'WorkOrderDocument', 'MaintenanceDocument', 'MaintenanceAttachment', 'MaintenanceFile',
    'MaintenanceInvoice', 'MaintenanceReceipt', 'MaintenanceRecord', 'MaintenanceRequest', 'MaintenanceWorkRequest', 'MaintenanceWorkOrderDocument',
    'MaintenanceWorkOrderAttachment', 'MaintenanceWorkOrderFile', 'MaintenanceWorkOrderInvoice'];
  var SAFE_FIELDS = /^(id|mediaType|fileType|contentType|extension|type|status|state|source|solutionId|origin|version)$/i;
  function describe(key, value) {
    if (value === null || value === undefined || value === '') { return 'empty'; }
    if (typeof value === 'boolean') { return String(value); }
    if (typeof value === 'number') { return 'number'; }
    var text = String(value);
    if (SAFE_FIELDS.test(key) && /^[\w.\/-]{1,60}$/.test(text)) { return text; }
    if (/^([a-z][0-9A-F]{1,16}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(text)) { return 'id ' + text; }
    if (/^\d{4}-\d\d-\d\dT/.test(text)) { return 'date'; }
    if (/^https?:/i.test(text)) { return 'web address'; }
    var ending = text.match(/\.(pdf|jpe?g|png|gif|webp|heic|tiff?|docx?|xlsx?)$/i);
    return ending ? 'file name ending in ' + ending[0] : 'text, ' + text.length + ' characters';
  }
  function outline(lines, path, key, value) {
    if (lines.length >= 120) { return; }
    if (Array.isArray(value)) {
      lines.push(path + ': list of ' + value.length);
      value.slice(0, 3).forEach(function (item, i) { outline(lines, path + '[' + i + ']', key, item); });
    } else if (value && typeof value === 'object') {
      Object.keys(value).forEach(function (k) { outline(lines, path + '.' + k, k, value[k]); });
    } else { lines.push(path + ': ' + describe(key, value)); }
  }
  function mentions(thing, ids) {
    var text = JSON.stringify(thing);
    return ids.some(function (one) { return text.indexOf('"' + one + '"') >= 0; });
  }
  function errorText(error) {
    return String((error && ((error.name || '') + ' ' + (error.message || ''))) || error).replace(/\S+@\S+/g, '[hidden]').trim().slice(0, 140);
  }
  async function checkFiles(api, orderId) {
    var report = ['FILE CHECK for work order ' + orderId];
    function show(title, thing) { var lines = []; outline(lines, title, '', thing); report.push.apply(report, lines); }
    async function read(typeName) {
      try { return { rows: await call(api, 'Get', { typeName: typeName, resultsLimit: LIMIT }) || [] }; }
      catch (error) { return { rows: [], error: errorText(error) }; }
    }
    var orders = await read('MaintenanceWorkOrder');
    var order = orders.rows.find(function (o) { return o.id === orderId; });
    if (!order) { return report.concat('The work order was not found. ' + (orders.error || '')).join('\n'); }
    var jobs = (await read('MaintenanceWorkOrderJob')).rows.filter(function (j) { return idOf(j.workOrder) === orderId; });
    report.push('', '--- Work order');
    show('order', order);
    report.push('', '--- Jobs: ' + jobs.length);
    jobs.slice(0, 3).forEach(function (j, i) { show('job' + (i + 1), j); });

    var ids = [orderId].concat(jobs.map(function (j) { return j.id; }));
    var listed = unique([order].concat(jobs).reduce(function (all, x) { return all.concat((x.mediaFiles || []).map(idOf)); }, []));
    var media = await read('MediaFile');
    var linked = media.rows.filter(function (m) { return listed.indexOf(m.id) >= 0 || mentions([order, jobs], [m.id]) || mentions(m, ids); });
    var sameVehicle = media.rows.filter(function (m) { return linked.indexOf(m) < 0 && mentions(m, [idOf(order.device)]); });
    report.push('', '--- Files (MediaFile): ' + media.rows.length + ' in total' + (media.error ? ', error: ' + media.error : ''));
    report.push('In the file lists the page reads now: ' + (listed.join(', ') || 'none'));
    report.push('Connected to this work order: ' + linked.length + '. Only connected to the same vehicle: ' + sameVehicle.length);
    linked.slice(0, 4).forEach(function (m, i) { show('file' + (i + 1), m); });
    sameVehicle.slice(-2).forEach(function (m, i) { show('vehicleFile' + (i + 1), m); });

    report.push('', '--- Opening each file');
    var tryIds = unique(listed.concat(linked.map(function (m) { return m.id; }))).slice(0, 6);
    for (var i = 0; i < tryIds.length; i++) {
      try { report.push(tryIds[i] + ': opened, ' + (await download(api, { id: tryIds[i] })).length + ' bytes'); }
      catch (error) { report.push(tryIds[i] + ': did not open, ' + errorText(error)); }
    }
    if (!tryIds.length) { report.push('No files to try'); }

    report.push('', '--- Other places');
    for (var n = 0; n < MAYBE_FILES.length; n++) {
      var other = await read(MAYBE_FILES[n]);
      if (other.error) { report.push(MAYBE_FILES[n] + ': ' + other.error); continue; }
      var hits = other.rows.filter(function (row) { return mentions(row, ids); });
      report.push(MAYBE_FILES[n] + ': ' + other.rows.length + ' found, ' + hits.length + ' for this work order');
      if (hits.length) { show(MAYBE_FILES[n], hits[0]); }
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

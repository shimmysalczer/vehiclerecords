/*
 * Made-up data for demo mode. Nothing here is real.
 * The real MyGeotab loader must return this same shape: { vehicles: [...], records: [...] }.
 */
(function () {
  'use strict';

  // A repeatable "random" number, so the demo looks the same each time.
  var seed = 42;
  function rnd() { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }
  function pick(list) { return list[Math.floor(rnd() * list.length)]; }
  function between(a, b) { return a + rnd() * (b - a); }
  function money(a, b) { return Math.round(between(a, b) * 100) / 100; }

  var MODELS = [['Ford', 'Transit'], ['Toyota', 'Sienna'], ['Chevrolet', 'Express'], ['Honda', 'Odyssey'], ['Ram', 'ProMaster']];
  var GROUPS = ['North', 'South', 'Central'];
  var DRIVERS = ['Driver A', 'Driver B', 'Driver C', 'Driver D', 'Driver E', 'Driver F', 'Driver G'];
  // category, shops, lowest cost, highest cost, what was done
  var SERVICES = [
    ['Car wash', ['Sample Car Wash', 'Demo Shine'], 15, 45, 'Exterior wash and interior vacuum'],
    ['Oil change', ['Example Auto Care', 'Demo Quick Lube'], 60, 120, 'Oil and filter changed, fluids topped up'],
    ['Tires', ['Sample Tire Shop'], 180, 920, 'Tires replaced and balanced'],
    ['Repair', ['Example Auto Care', 'Test Garage'], 150, 1800, 'Brake pads and rotors replaced'],
    ['Inspection', ['Test Garage', 'Example Auto Care'], 37, 90, 'Annual state inspection, passed'],
    ['Registration', ['Demo Motor Office'], 80, 210, 'Registration renewed'],
    ['Tolls', ['Sample Toll Service'], 12, 160, 'Monthly toll statement']
  ];
  var ACCIDENTS = [['Major collision', 3], ['Minor collision', 2], ['Possible collision', 1]];
  var PLACES = [['Main St and 1st Ave, Sampletown', 40.71, -74.0], ['Route 9 at Exit 4, Demoville', 41.05, -73.9], ['Depot parking lot, Exampleton', 40.92, -73.8]];

  window.vrDemoData = function () {
    seed = 42;
    var now = Date.now();
    var DAY = 86400000;
    var vehicles = [];
    var records = [];
    var i;

    for (i = 1; i <= 14; i++) {
      var model = pick(MODELS);
      vehicles.push({
        id: 'v' + i, name: 'Van ' + (100 + i), plate: 'DEMO' + (100 + i), vin: 'DEMOVIN00000000' + (10 + i),
        group: pick(GROUPS), year: 2017 + Math.floor(rnd() * 8), make: model[0], model: model[1],
        odometer: Math.round(between(22000, 118000))
      });
    }

    function add(v, type, category, daysAgo, extra) {
      var record = {
        id: 'r' + (records.length + 1), type: type, category: category, vehicleId: v.id,
        date: new Date(now - daysAgo * DAY).toISOString(),
        driver: pick(DRIVERS), vendor: '', cost: null, currency: 'USD',
        odometer: Math.max(100, Math.round(v.odometer - daysAgo * 30)),
        status: 'Completed', notes: '', reference: '', severity: 0, place: '', lat: null, lng: null, file: null
      };
      Object.keys(extra).forEach(function (k) { record[k] = extra[k]; });
      records.push(record);
    }

    vehicles.forEach(function (v) {
      SERVICES.forEach(function (s) {
        var count = s[0] === 'Car wash' ? 9 : (s[0] === 'Tolls' ? 6 : 2);
        for (var n = 0; n < count; n++) {
          var number = 'INV-' + Math.floor(between(10000, 99999));
          var hasFile = rnd() > 0.2;
          add(v, s[0] === 'Inspection' ? 'Inspection' : 'Service', s[0], between(1, 720), {
            vendor: pick(s[1]), cost: money(s[2], s[3]), notes: s[4], reference: number,
            status: rnd() > 0.93 ? 'Open' : 'Completed', file: hasFile ? { name: number + '.pdf' } : null
          });
        }
      });
      for (var f = 0; f < 18; f++) {
        var gallons = Math.round(between(8, 24) * 10) / 10;
        add(v, 'Fuel', 'Fuel fill-up', between(1, 720), { vendor: 'Sample Fuel', cost: Math.round(gallons * between(3, 3.9) * 100) / 100, notes: gallons + ' gallons' });
      }
      if (rnd() > 0.45) {
        var a = pick(ACCIDENTS), p = pick(PLACES);
        add(v, 'Accident', a[0], between(5, 600), {
          severity: a[1], place: p[0], lat: p[1], lng: p[2], status: 'Needs review',
          notes: 'Detected automatically from a sudden change in speed'
        });
      }
    });
    return { vehicles: vehicles, records: records };
  };
}());
